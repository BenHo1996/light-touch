import test from 'node:test';
import assert from 'node:assert/strict';
import { DeviceConnection, ConnectionHub, normalizeAddress } from '../public/connection.js';
class FakeSocket {
  static sockets = [];
  constructor() { this.readyState = 0; this.bufferedAmount = 0; this.sent = []; FakeSocket.sockets.push(this); }
  send(value) { this.sent.push(JSON.parse(value)); }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
  close(code = 1000) { this.readyState = 3; this.onclose?.({ code }); }
}
const device = id => ({ id, address: 'http://127.0.0.1:8765', name: id, clientId: `client-${id}`, token: `test-${id}` });
const environment = { WebSocket: FakeSocket, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} };
function ready(connection) {
  const ws = connection.ws; ws.open(); ws.receive({ type: 'ready', id: connection.device.id, name: connection.device.name, allowed: true });
  if (connection.wanted) ws.receive({ type: 'selected', epoch: connection.epoch, active: true, allowed: true });
  return ws;
}
test('地址检查与 HTTPS 来源要求', () => {
  assert.equal(normalizeAddress('192.168.1.2:8765'), 'http://192.168.1.2:8765');
  for (const address of ['https://example.com', 'http://192.168.1.2/path', 'javascript:alert(1)', 'http://user:pass@192.168.1.2']) assert.throws(() => normalizeAddress(address));
});
test('主机循环按侧栏顺序跳过不可控状态，单台可控时保持选择', () => {
  const hub = new ConnectionHub([], environment);
  for (const id of ['a', 'offline', 'paused', 'invalid', 'manual', 'suspended', 'b', 'c']) hub.connections.set(id, { device: device(id), status: 'online', allowed: true, manual: false, suspended: false });
  hub.connections.get('offline').status = 'offline'; hub.connections.get('paused').allowed = false;
  hub.connections.get('invalid').status = 'invalid'; hub.connections.get('manual').manual = true; hub.connections.get('suspended').suspended = true;
  hub.selectedId = 'a'; assert.equal(hub.nextControllable(), 'b');
  hub.selectedId = 'b'; assert.equal(hub.nextControllable(), 'c');
  hub.selectedId = 'c'; assert.equal(hub.nextControllable(), 'a');
  hub.connections.get('b').status = 'connecting'; hub.connections.get('c').allowed = false;
  hub.selectedId = 'a'; assert.equal(hub.nextControllable(), null);
  hub.selectedId = null; assert.equal(hub.nextControllable(), 'a');
});
test('移动合并，离散操作保持顺序，过期移动被丢弃', () => {
  const c = new DeviceConnection(device('a'), environment); c.connect(); c.wanted = true; const ws = ready(c);
  c.command({ op: 'move', x: 2, y: 3 }); c.command({ op: 'move', x: 4, y: 1 }); c.command({ op: 'click', button: 'left' });
  assert.deepEqual(ws.sent.filter(m => m.type === 'input').map(m => m.command), [{ op: 'move', x: 6, y: 4 }, { op: 'click', button: 'left' }]);
  c.command({ op: 'move', x: 7, y: 7 }); c.motion.at -= 200; c.flush(); assert.equal(ws.sent.filter(m => m.type === 'input').length, 2); c.disconnect();
});
test('多设备切换清理移动，释放旧设备，旧连接继续保持', () => {
  const hub = new ConnectionHub([device('a'), device('b')], environment); hub.select('a');
  const a = hub.connections.get('a'), b = hub.connections.get('b'), wa = ready(a), wb = ready(b);
  a.command({ op: 'move', x: 100, y: 100 }); hub.select('b'); wb.receive({ type: 'selected', epoch: b.epoch, active: true, allowed: true });
  assert.equal(a.motion, null); assert.equal(wa.readyState, 1); assert.ok(wa.sent.some(m => m.type === 'release'));
  a.command({ op: 'click', button: 'left' }); b.command({ op: 'click', button: 'right' });
  assert.equal(wa.sent.filter(m => m.type === 'input').length, 0); assert.equal(wb.sent.filter(m => m.type === 'input').length, 1); hub.close();
});
test('断线清理输入，重连不重放，失效授权停止自动重连', async () => {
  const c = new DeviceConnection(device('a'), environment); c.connect(); c.wanted = true; const ws = ready(c);
  c.command({ op: 'move', x: 8, y: 8 }); const waiting = c.command({ op: 'text', text: '测试' }, true);
  ws.close(1006); await assert.rejects(waiting, /连接中断/); assert.equal(c.motion, null); assert.equal(c.pending.size, 0);
  clearTimeout(c.retryTimer); c.connect(); const second = ready(c); assert.equal(second.sent.filter(m => m.type === 'input').length, 0);
  second.close(4001); assert.equal(c.status, 'invalid'); c.disconnect();
});

test('长时间连接后重连使用新的序号并保留凭据', () => {
  const c = new DeviceConnection(device('a'), environment); c.connect(); c.wanted = true; ready(c); c.seq = 25000;
  const credentials = c.device; c.connect(); const ws = ready(c); c.command({ op: 'click', button: 'left' });
  assert.equal(ws.sent.find(m => m.type === 'input').seq, 1); assert.equal(c.device, credentials); c.disconnect();
});

test('后台暂停和前台恢复不需要配对，不重放操作且只恢复选中的电脑', () => {
  const hub = new ConnectionHub([device('a'), device('b')], environment); hub.select('b');
  const a = hub.connections.get('a'), b = hub.connections.get('b'); ready(a); ready(b);
  b.command({ op: 'move', x: 90, y: 40 }); hub.suspend();
  assert.equal(b.motion, null); assert.equal(a.ws, null); assert.equal(b.ws, null); assert.equal(b.wanted, true);
  const count = FakeSocket.sockets.length; b.connect(); assert.equal(FakeSocket.sockets.length, count);
  hub.resume(); const wa = ready(a), wb = ready(b);
  assert.equal(wa.sent[0].token, device('a').token); assert.equal(wb.sent[0].token, device('b').token);
  assert.equal(a.active, false); assert.equal(b.active, true); assert.equal(wb.sent.filter(m => m.type === 'input').length, 0);
  hub.close();
});

test('手动断开不被前台恢复覆盖，当前设备的手动重连恢复选择', () => {
  const hub = new ConnectionHub([device('a')], environment); hub.select('a'); const c = hub.current; ready(c);
  c.disconnect(); hub.suspend(); hub.resume(); assert.equal(c.ws, null);
  hub.reconnect('a'); ready(c); assert.equal(c.active, true); hub.close();
});

test('电脑身份变化后保留授权失效状态，停止自动重连', () => {
  const c = new DeviceConnection(device('a'), environment); c.connect(); const ws = c.ws; ws.open();
  ws.receive({ type: 'ready', id: 'other', name: '其他电脑', allowed: true });
  assert.equal(c.status, 'invalid'); assert.equal(c.manual, true); c.disconnect();
});

test('媒体控制需要被控端能力声明，并按确认协议发送操作', async () => {
  const unsupported = new DeviceConnection(device('unsupported'), environment); unsupported.connect(); unsupported.wanted = true;
  const unsupportedSocket = unsupported.ws; unsupportedSocket.open(); unsupportedSocket.receive({ type: 'ready', id: unsupported.device.id, name: unsupported.device.name, allowed: true });
  await assert.rejects(unsupported.command({ op: 'media', action: 'playPause' }, true), /更新此电脑/);
  assert.equal(unsupportedSocket.sent.filter(message => message.type === 'input').length, 0); unsupported.disconnect();

  const c = new DeviceConnection(device('media'), environment); c.connect(); c.wanted = true;
  const ws = c.ws; ws.open(); ws.receive({ type: 'ready', id: c.device.id, name: c.device.name, allowed: true, media: true });
  ws.receive({ type: 'selected', epoch: c.epoch, active: true, allowed: true });
  const pending = c.command({ op: 'media', action: 'volumeUp' }, true);
  const input = ws.sent.find(message => message.type === 'input');
  assert.deepEqual(input.command, { op: 'media', action: 'volumeUp' });
  ws.receive({ type: 'ack', seq: input.seq, ok: true }); await pending;
  c.disconnect();
});

test('媒体能力在重连后重新读取，未声明能力时不发送输入', async () => {
  const c = new DeviceConnection(device('media-reconnect'), environment); c.connect(); c.wanted = true;
  let ws = c.ws; ws.open(); ws.receive({ type: 'ready', id: c.device.id, name: c.device.name, allowed: true, media: true });
  ws.receive({ type: 'selected', epoch: c.epoch, active: true, allowed: true });
  assert.equal(c.mediaSupported, true);
  c.connect(); assert.equal(c.mediaSupported, false); ws = ready(c);
  await assert.rejects(c.command({ op: 'media', action: 'playPause' }, true), /更新此电脑/);
  assert.equal(ws.sent.filter(message => message.type === 'input').length, 0); c.disconnect();
});

test('视频全屏要求独立能力声明，重连后清除旧能力', async () => {
  const c = new DeviceConnection(device('fullscreen'), environment); c.connect(); c.wanted = true;
  let ws = ready(c);
  await assert.rejects(c.command({ op: 'key', key: 'f' }, true), /v1\.4\.1/);
  assert.equal(ws.sent.filter(message => message.type === 'input').length, 0);
  c.connect(); ws = c.ws; ws.open();
  ws.receive({ type: 'ready', id: c.device.id, name: c.device.name, allowed: true, media: true, videoFullscreen: true });
  ws.receive({ type: 'selected', epoch: c.epoch, active: true, allowed: true });
  const pending = c.command({ op: 'key', key: 'f' }, true);
  const input = ws.sent.find(message => message.type === 'input');
  assert.deepEqual(input.command, { op: 'key', key: 'f' });
  ws.receive({ type: 'ack', seq: input.seq, ok: true }); await pending;
  c.connect(); assert.equal(c.videoFullscreenSupported, false); ready(c);
  await assert.rejects(c.command({ op: 'key', key: 'f' }, true), /v1\.4\.1/); c.disconnect();
});

test('电脑暂停或操作失败后同步选择序号，后续释放使用较新序号', () => {
  const c = new DeviceConnection(device('media-status'), environment); c.connect(); c.wanted = true;
  const ws = ready(c), oldEpoch = c.epoch;
  ws.receive({ type: 'status', allowed: false, epoch: oldEpoch + 1 });
  assert.equal(ws.sent.at(-1).type, 'release'); assert.equal(ws.sent.at(-1).epoch, oldEpoch + 2);
  ws.receive({ type: 'status', allowed: true, epoch: c.epoch });
  assert.equal(ws.sent.at(-1).type, 'select');
  ws.receive({ type: 'error', error: '测试操作失败', epoch: c.epoch + 2 });
  assert.equal(ws.sent.at(-1).type, 'release'); assert.equal(ws.sent.at(-1).epoch, c.epoch);
  assert.ok(c.epoch > oldEpoch + 3); c.disconnect();
});

test('取消拖拽后旧输入的失败回应保留当前选择，当前错误仍释放输入', t => {
  const c = new DeviceConnection(device('drag-cancel'), environment);
  t.after(() => c.disconnect());
  c.connect(); c.wanted = true; const ws = ready(c), oldEpoch = c.epoch;
  c.release(); c.activate();
  ws.receive({ type: 'selected', epoch: c.epoch, active: true, allowed: true });
  const epoch = c.epoch, sent = ws.sent.length;
  ws.receive({ type: 'ack', seq: 1, epoch: oldEpoch, ok: false, error: '操作已取消。' });
  ws.receive({ type: 'error', epoch: oldEpoch, error: '操作已取消。' });
  assert.equal(c.active, true); assert.equal(c.epoch, epoch); assert.equal(ws.sent.length, sent);
  ws.receive({ type: 'ack', seq: 2, epoch, ok: false, error: '输入失败。' });
  assert.equal(c.active, false); assert.equal(c.epoch, epoch + 1);
  assert.equal(ws.sent.at(-1).type, 'release');
});

test('高刷新率设备合并移动频率，点击前仍保持发送顺序', () => {
  let time = 0; const frames = [];
  const c = new DeviceConnection(device('a'), { ...environment, now: () => time, requestAnimationFrame: fn => { frames.push(fn); return 1; } });
  c.connect(); c.wanted = true; const ws = ready(c);
  c.command({ op: 'move', x: 1, y: 0 }); frames.shift()();
  time = 4; c.command({ op: 'move', x: 2, y: 0 }); frames.shift()(); assert.equal(ws.sent.filter(m => m.type === 'input').length, 1);
  time = 8; c.command({ op: 'move', x: 3, y: 0 }); frames.shift()();
  c.command({ op: 'move', x: 4, y: 0 }); c.command({ op: 'click', button: 'left' });
  assert.deepEqual(ws.sent.filter(m => m.type === 'input').map(m => m.command), [{ op: 'move', x: 1, y: 0 }, { op: 'move', x: 5, y: 0 }, { op: 'move', x: 4, y: 0 }, { op: 'click', button: 'left' }]); c.disconnect();
});

test('合并移动保留小数位，切换操作类型和过期残留时分别清理', t => {
  const c = new DeviceConnection(device('fractional'), environment); c.connect(); c.wanted = true; const ws = ready(c);
  t.after(() => c.disconnect());
  c.command({ op: 'move', x: 0.4, y: -0.4 }); c.flush();
  assert.equal(ws.sent.filter(message => message.type === 'input').length, 0);
  assert.deepEqual(c.motionRemainder, { op: 'move', x: 0.4, y: -0.4, at: c.motionRemainder.at });

  c.command({ op: 'move', x: 0.4, y: -0.4 }); c.flush();
  assert.deepEqual(ws.sent.filter(message => message.type === 'input').map(message => message.command), [{ op: 'move', x: 1, y: -1 }]);
  assert.ok(Math.abs(c.motionRemainder.x + 0.2) < 1e-9);
  assert.ok(Math.abs(c.motionRemainder.y - 0.2) < 1e-9);

  c.command({ op: 'scroll', x: 0.4, y: 0 }); c.flush();
  assert.deepEqual(ws.sent.filter(message => message.type === 'input').map(message => message.command), [{ op: 'move', x: 1, y: -1 }]);
  c.command({ op: 'scroll', x: 0.2, y: 0 }); c.flush();
  assert.deepEqual(ws.sent.filter(message => message.type === 'input').map(message => message.command), [{ op: 'move', x: 1, y: -1 }, { op: 'scroll', x: 1, y: 0 }]);

  c.motionRemainder = { op: 'scroll', x: 0.4, y: 0, at: Date.now() - 181 };
  c.command({ op: 'scroll', x: 0.4, y: 0 }); c.flush();
  assert.equal(ws.sent.filter(message => message.type === 'input').length, 2);
});

test('细微移动与滚动跨帧累计，在两轴均保持累计位移', t => {
  for (const [op, step, frames, total] of [['move', 0.28, 100, 28], ['move', 1.4, 10, 14], ['scroll', 0.28, 100, 28]]) {
    const c = new DeviceConnection(device(op), environment); c.connect(); c.wanted = true; const ws = ready(c);
    t.after(() => c.disconnect());
    for (let index = 0; index < frames; index++) { c.command({ op, x: step, y: -step }); c.flush(); }
    const moves = ws.sent.filter(message => message.type === 'input').map(message => message.command);
    assert.ok(moves.every(command => command.op === op && Number.isInteger(command.x) && Number.isInteger(command.y)));
    assert.equal(moves.reduce((sum, command) => sum + command.x, 0), total);
    assert.equal(moves.reduce((sum, command) => sum + command.y, 0), -total);
  }
});

test('取整余量不会自行产生位移，清理和切换电脑后不保留余量', t => {
  const hub = new ConnectionHub([device('a'), device('b')], environment);
  t.after(() => hub.close());
  hub.select('a'); const a = hub.current, wa = ready(a), b = hub.connections.get('b'), wb = ready(b);
  a.command({ op: 'move', x: 0.5, y: 0 }); a.flush();
  a.command({ op: 'move', x: 0, y: 1 }); a.flush();
  assert.deepEqual(wa.sent.filter(message => message.type === 'input').map(message => message.command), [{ op: 'move', x: 1, y: 0 }, { op: 'move', x: 0, y: 1 }]);
  a.clearMotion();
  a.command({ op: 'move', x: 0.4, y: 0 }); a.flush();
  assert.equal(wa.sent.filter(message => message.type === 'input').length, 2);
  hub.select('b'); wb.receive({ type: 'selected', epoch: b.epoch, active: true, allowed: true });
  b.command({ op: 'move', x: 0.4, y: 0 }); b.flush();
  assert.ok(wb.sent.every(message => message.type !== 'input'));
  hub.select('a'); wa.receive({ type: 'selected', epoch: a.epoch, active: true, allowed: true });
  a.command({ op: 'move', x: 0.4, y: 0 }); a.flush();
  assert.equal(wa.sent.filter(message => message.type === 'input').length, 2);
});

test('超过单次上限的位移截断，后续帧不补发', t => {
  const c = new DeviceConnection(device('limit'), environment); c.connect(); c.wanted = true; const ws = ready(c);
  t.after(() => c.disconnect());
  for (const [op, limit] of [['move', 2000], ['scroll', 2400]]) {
    c.command({ op, x: limit + 40.4, y: -limit - 40.4 }); c.flush();
    c.command({ op, x: 0.4, y: -0.4 }); c.flush();
  }
  assert.deepEqual(ws.sent.filter(message => message.type === 'input').map(message => message.command), [
    { op: 'move', x: 2000, y: -2000 }, { op: 'scroll', x: 2400, y: -2400 }
  ]);
});
