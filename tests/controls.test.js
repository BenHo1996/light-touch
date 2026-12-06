import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { InputController, validateCommand } from '../server/input.js';
import { SimulatedBridge } from '../server/native.js';
import { fixture, socket } from './helpers.js';

test('桌面指令仅允许固定字段、合法状态与预定义视频键', () => {
  for (const command of [{ op: 'audioState' }, { op: 'audioMute', muted: true, revision: 1 }, { op: 'window', previous: false }, { op: 'videoConfirm', generation: 1, click: false }, { op: 'video', generation: 2, key: 'Space' }]) assert.equal(validateCommand(command), true);
  for (const command of [{ op: 'window', previous: false, process: 1 }, { op: 'audioMute', muted: 'true', revision: 1 }, { op: 'audioMute', muted: true, revision: -1 }, { op: 'video', generation: 0, key: 'Space' }, { op: 'video', generation: 1, key: 'a' }, { op: 'videoConfirm', generation: 1, click: true, window: '1' }]) assert.equal(validateCommand(command), false);
});
test('静音设置幂等，旧状态不会反复切换，日志仅包含音频诊断字段', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const credentials = await f.pair(), c = await socket(f.base); await c.auth(credentials);
  await f.api('/api/admin/allow', { allowed: true }); await c.select();
  const before = (await c.input({ op: 'audioState' }, 1)).result;
  const first = await c.input({ op: 'audioMute', muted: true, revision: before.revision }, 2);
  assert.equal(first.result.muted, true); assert.equal(first.result.applied, true);
  const repeated = await c.input({ op: 'audioMute', muted: true, revision: before.revision }, 3);
  assert.equal(repeated.result.muted, true); assert.equal(repeated.result.applied, false);
  await c.input({ op: 'text', text: '诊断不应记录的文字' }, 4);
  f.bridge.emit('audioObservation', { source: 'external', muted: false, device: 1 });
  const log = await f.api('/api/admin/diagnostics');
  assert.equal(log.status, 200); assert.ok(log.body.entries.some(entry => entry.event === 'muteRequest'));
  assert.ok(log.body.entries.some(entry => entry.event === 'audioObservation' && entry.source === 'external'));
  const text = JSON.stringify(log.body);
  for (const secret of [credentials.token, credentials.ticket.code, '诊断不应记录的文字']) assert.ok(!text.includes(secret));
  const denied = await f.api('/api/admin/diagnostics', undefined, { admin: false }); assert.equal(denied.status, 403);
  assert.equal((await f.api('/api/admin/diagnostics/clear', {})).status, 200);
  assert.deepEqual((await f.api('/api/admin/diagnostics')).body.entries, []);
});
test('静音、窗口与视频操作均验证身份、选择及撤销状态', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const unauthorized = await socket(f.base);
  unauthorized.send({ type: 'input', seq: 1, epoch: 1, command: { op: 'audioMute', muted: true, revision: 1 } });
  assert.equal(await unauthorized.closed, 4001);
  const credentials = await f.pair(), c = await socket(f.base); assert.equal((await c.auth(credentials)).desktopControls, true);
  await c.select(); assert.equal((await c.input({ op: 'window', previous: false }, 1)).ok, false);
  await f.api('/api/admin/allow', { allowed: true }); await c.select(2);
  assert.equal((await c.input({ op: 'videoConfirm', generation: 1, click: false }, 2, 2)).result.confirmed, true);
  assert.equal((await c.input({ op: 'video', generation: 1, key: 'Space' }, 3, 2)).ok, true);
  await f.api('/api/admin/revoke', { id: credentials.clientId }); assert.equal(await c.closed, 4001);
  assert.equal(f.bridge.events.filter(event => event.op === 'videoKey').length, 1);
});
test('视频操作绑定前台窗口，窗口变化后停止并可重新确认', async () => {
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'focus', held: new Set(), videoGeneration: 1 };
  await controller.execute(session, { op: 'videoConfirm', generation: 1, click: false }, () => true);
  await controller.execute(session, { op: 'video', generation: 1, key: 'Space' }, () => true);
  bridge.foreground = '2';
  const cancelled = await controller.execute(session, { op: 'video', generation: 1, key: 'ArrowRight' }, () => true);
  assert.equal(cancelled.cancelled, true); assert.match(cancelled.error, /焦点/); assert.equal(session.video, null);
  assert.deepEqual(await controller.execute(session, { op: 'video', generation: 1, key: 'ArrowRight' }, () => true), { cancelled: true });
  session.videoGeneration = 2;
  await controller.execute(session, { op: 'videoConfirm', generation: 2, click: false }, () => true);
  await controller.execute(session, { op: 'video', generation: 2, key: 'Space' }, () => true);
  assert.deepEqual(bridge.events.at(-1), { op: 'videoKey', code: 32, window: '2', process: 1 });
  await controller.release(session); assert.equal(session.video, null); assert.equal(session.held.size, 0);
});
test('视频捕获失败取消本次操作，恢复后可直接重新确认', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const credentials = await f.pair(), c = await socket(f.base); await c.auth(credentials);
  await f.api('/api/admin/allow', { allowed: true }); await c.select();
  const send = f.bridge.send.bind(f.bridge); let unavailable = true;
  f.bridge.send = command => {
    if (unavailable && command.op === 'videoCapture') return Promise.reject(new Error('当前没有可用的视频窗口。'));
    return send(command);
  };
  const first = await c.input({ op: 'videoConfirm', generation: 1, click: false }, 1);
  assert.equal(first.ok, true); assert.equal(first.result.cancelled, true);
  const skipped = await c.input({ op: 'video', generation: 1, key: 'Space' }, 2);
  assert.equal(skipped.ok, true); assert.equal(skipped.result.cancelled, true);
  assert.ok([...f.service.sessions].some(session => session.active));
  unavailable = false;
  await c.input({ op: 'videoConfirm', generation: 2, click: false }, 3);
  assert.equal((await c.input({ op: 'video', generation: 2, key: 'Space' }, 4)).ok, true);
  assert.equal(f.bridge.events.filter(event => event.op === 'videoKey').length, 1);
});
test('视频队列在松手取消和过期后停止，后续新操作仍可执行', async t => {
  let now = 0, unblock; t.mock.method(Date, 'now', () => now);
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'cancel', held: new Set(), videoGeneration: 1, video: { generation: 1, window: '1', process: 1 } };
  let blocked = controller.serial(() => new Promise(resolve => { unblock = resolve; })); await Promise.resolve();
  const pending = controller.execute(session, { op: 'video', generation: 1, key: 'ArrowLeft' }, () => true);
  session.videoGeneration = 2; session.video.generation = 2; unblock(); await blocked;
  assert.deepEqual(await pending, { cancelled: true });
  blocked = controller.serial(() => new Promise(resolve => { unblock = resolve; })); await Promise.resolve();
  const expired = controller.execute(session, { op: 'video', generation: 2, key: 'ArrowLeft' }, () => true);
  now = 251; unblock(); await blocked; assert.deepEqual(await expired, { cancelled: true });
  assert.deepEqual(bridge.events, []);
  await controller.execute(session, { op: 'video', generation: 2, key: 'ArrowRight' }, () => true);
  assert.equal(bridge.events.length, 1);
});
test('其他客户端保持修饰键时拒绝视频操作且不释放其按键', async () => {
  const bridge = new SimulatedBridge(), controller = new InputController(bridge);
  const a = { id: 'video', held: new Set(), videoGeneration: 1 }, b = { id: 'keyboard', held: new Set() };
  await controller.execute(a, { op: 'videoConfirm', generation: 1, click: false }, () => true);
  await controller.execute(b, { op: 'modifier', key: 'Alt', down: true }, () => true);
  await assert.rejects(controller.execute(a, { op: 'video', generation: 1, key: 'Space' }, () => true), /释放/);
  await assert.rejects(controller.execute(a, { op: 'videoConfirm', generation: 1, click: true }, () => true), /释放/);
  assert.equal(b.held.size, 1); assert.equal(bridge.events.filter(event => event.op === 'videoKey').length, 0);
  await controller.release(b); await controller.execute(a, { op: 'video', generation: 1, key: 'Space' }, () => true);
  assert.equal(bridge.events.filter(event => event.op === 'videoKey').length, 1);
});
test('窗口循环释放本客户端修饰键并保持稳定顺序', async () => {
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'cycle', held: new Set() };
  await controller.execute(session, { op: 'modifier', key: 'Alt', down: true }, () => true);
  const seen = [];
  for (let i = 0; i < 4; i++) { await controller.execute(session, { op: 'window', previous: false }, () => true); seen.push(bridge.foreground); }
  assert.deepEqual(seen, ['2', '3', '1', '2']); assert.equal(session.held.size, 0);
  assert.deepEqual(bridge.events.slice(0, 3), [{ op: 'key', code: 18, down: true }, { op: 'key', code: 18, down: false }, { op: 'windowCycle', previous: false }]);
});
test('音频诊断文件有容量和时间限制，未知日志事件不写入', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const folder = path.join(f.dataDir, 'diagnostics'); fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'audio.jsonl'), `${JSON.stringify({ event: 'audioState', at: 'test', volume: 1, source: 'x'.repeat(270000) })}\n`);
  f.bridge.emit('audioObservation', { source: 'external', muted: true, device: 1, token: 'sensitive' });
  assert.ok(fs.existsSync(path.join(folder, 'audio.1.jsonl')));
  const stat = new Date(Date.now() - 8 * 86400000); fs.utimesSync(path.join(folder, 'audio.1.jsonl'), stat, stat);
  f.bridge.emit('audioObservation', { source: 'external', muted: false, device: 1 });
  assert.equal(fs.existsSync(path.join(folder, 'audio.1.jsonl')), false);
  assert.ok(!fs.readFileSync(path.join(folder, 'audio.jsonl'), 'utf8').includes('sensitive'));
});
