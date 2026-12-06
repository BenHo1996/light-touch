import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fixture, socket } from './helpers.js';

test('配对需要本机确认，配对码单次有效，凭据仅交付一次', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const ticket = await f.api('/api/admin/ticket', {});
  assert.match(ticket.body.code, /^[A-F0-9]{12}$/); assert.match(ticket.body.qr, /^data:image\/png;base64,/);
  const request = await f.api('/api/pair/request', { code: ticket.body.code, name: '平板' }); assert.equal(request.status, 200);
  const duplicate = await f.api('/api/pair/request', { code: ticket.body.code, name: '另一个' }); assert.equal(duplicate.status, 400);
  let poll = await f.api('/api/pair/poll', { id: request.body.id, pollToken: request.body.pollToken }); assert.equal(poll.body.status, 'pending'); assert.equal(poll.body.token, undefined);
  const bad = await f.api('/api/pair/poll', { id: request.body.id, pollToken: 'bad' }); assert.equal(bad.status, 403);
  const decision = await f.api('/api/admin/decision', { id: request.body.id, approve: true }); assert.equal(decision.status, 200);
  poll = await f.api('/api/pair/poll', { id: request.body.id, pollToken: request.body.pollToken }); assert.equal(poll.body.status, 'approved'); assert.ok(poll.body.token);
  poll = await f.api('/api/pair/poll', { id: request.body.id, pollToken: request.body.pollToken }); assert.equal(poll.body.status, 'delivered'); assert.equal(poll.body.token, undefined);
});

test('拒绝、过期、刷新、错误配对码与跨来源轮询受到检查', async t => {
  let time = Date.now(); const f = await fixture({ now: () => time }); t.after(() => f.service.close());
  assert.equal((await f.pair(f.base, false)).status, 'rejected');
  const old = (await f.api('/api/admin/ticket', {})).body;
  const latest = (await f.api('/api/admin/ticket', {})).body;
  assert.equal((await f.api('/api/pair/request', { code: old.code, name: '手机' })).status, 400);
  const request = (await f.api('/api/pair/request', { code: latest.code, name: '手机' })).body;
  assert.equal((await f.api('/api/pair/poll', { id: request.id, pollToken: request.pollToken }, { origin: 'http://192.168.1.90:8765' })).status, 403);
  time += 121000;
  assert.equal((await f.api('/api/admin/decision', { id: request.id, approve: true })).status, 409);
  assert.equal((await f.api('/api/pair/poll', { id: request.id, pollToken: request.pollToken })).body.status, 'expired');
  const expired = (await f.api('/api/admin/ticket', {})).body; time += 121000;
  assert.equal((await f.api('/api/pair/request', { code: expired.code, name: '手机' })).status, 400);
});

test('管理、Host、来源、内容类型和消息大小限制', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  assert.equal((await f.api('/api/admin/status', undefined, { admin: false })).status, 403);
  assert.equal((await f.api('/api/admin/status', undefined, { origin: 'http://192.168.1.2:8765' })).status, 403);
  assert.equal((await f.api('/api/info', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await f.api('/api/info', undefined, { origin: 'null' })).status, 403);
  const hostStatus = await new Promise((resolve, reject) => { const request = http.get(`${f.base}/api/info`, { headers: { Host: 'evil.example:8765' } }, response => { response.resume(); resolve(response.statusCode); }); request.on('error', reject); });
  assert.equal(hostStatus, 403);
  assert.equal((await f.api('/api/pair/request', {}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await f.api('/api/pair/request', { name: 'a'.repeat(30000) })).status, 413);
  const cors = await fetch(`${f.base}/api/pair/request`, { method: 'OPTIONS', headers: { Origin: 'http://192.168.1.2:8765', 'Access-Control-Request-Private-Network': 'true' } });
  assert.equal(cors.status, 204); assert.equal(cors.headers.get('Access-Control-Allow-Origin'), 'http://192.168.1.2:8765'); assert.equal(cors.headers.get('Access-Control-Allow-Private-Network'), 'true');
  for (const route of ['/', '/admin', '/app.js', '/vendor/jsqr.js', '/style.css']) { const response = await fetch(`${f.base}${route}`); assert.equal(response.status, 200); assert.match(response.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/); }
  assert.equal((await fetch(`${f.base}/data/identity.dat`)).status, 404);
});

test('未授权、错误来源、非法 JSON 和未知指令不能输入', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const unauth = await socket(f.base); unauth.send({ type: 'input', command: { op: 'click', button: 'left' }, seq: 1, epoch: 1 }); assert.equal(await unauth.closed, 4001);
  const credentials = await f.pair();
  const wrong = await socket(f.base, 'http://192.168.1.2:8765'); wrong.send({ type: 'auth', clientId: credentials.clientId, token: credentials.token }); assert.equal(await wrong.closed, 4001);
  const s = await socket(f.base); await s.auth(credentials);
  const invalid = await s.input({ op: 'exec', command: 'test' }, 1); assert.equal(invalid.type, 'error');
  s.ws.send('{bad'); assert.equal(await s.closed, 4002);
  assert.equal(f.bridge.events.filter(e => e.op !== 'releaseAll').length, 0);
});

test('暂停、选择、消息顺序、切换清理和 Unicode 输入', async t => {
  const f = await fixture(); t.after(() => f.service.close()); const credentials = await f.pair(); const s = await socket(f.base); await s.auth(credentials);
  assert.equal((await s.select()).active, false);
  assert.equal((await s.input({ op: 'move', x: 5, y: 4 }, 1)).ok, false);
  await f.api('/api/admin/allow', { allowed: true }); await s.select(2);
  assert.equal((await s.input({ op: 'button', button: 'left', down: true }, 2, 2)).ok, true);
  assert.equal((await s.input({ op: 'modifier', key: 'Control', down: true }, 3, 2)).ok, true);
  s.send({ type: 'release', epoch: 3 }); await s.next(m => m.type === 'selected' && m.epoch === 3);
  assert.ok(f.bridge.events.some(e => e.op === 'button' && !e.down)); assert.ok(f.bridge.events.some(e => e.op === 'key' && e.code === 17 && !e.down));
  assert.equal((await s.input({ op: 'click', button: 'left' }, 4, 2)).ok, false);
  await s.select(4); const text = '中文 English 🧪\n第二行！';
  assert.equal((await s.input({ op: 'text', text }, 5, 4)).ok, true); assert.deepEqual(f.bridge.events.at(-1), { op: 'text', text });
  assert.equal((await s.input({ op: 'move', x: 1, y: 1 }, 5, 4)).type, 'error');
  await f.api('/api/admin/allow', { allowed: false }); assert.equal((await s.input({ op: 'click', button: 'left' }, 6, 4)).ok, false);
});

test('媒体指令通过授权连接转发，并限制为每秒十二次', async t => {
  const f = await fixture(); t.after(() => f.service.close()); const credentials = await f.pair();
  await f.api('/api/admin/allow', { allowed: true }); const s = await socket(f.base); await s.auth(credentials); await s.select();
  const first = await s.input({ op: 'media', action: 'playPause' }, 1);
  assert.equal(first.ok, true); assert.deepEqual(f.bridge.events.at(-1), { op: 'media', code: 0xB3 });
  for (let seq = 2; seq <= 12; seq++) assert.equal((await s.input({ op: 'media', action: 'volumeUp' }, seq)).ok, true);
  const limited = await s.input({ op: 'media', action: 'next' }, 13);
  assert.equal(limited.ok, false); assert.match(limited.error, /过于频繁/);
  assert.equal(f.bridge.events.filter(event => event.op === 'media').length, 12);
});

test('撤销立即终止连接，断开释放按键，旧凭据不可恢复', async t => {
  const f = await fixture(); t.after(() => f.service.close()); const credentials = await f.pair();
  await f.api('/api/admin/allow', { allowed: true }); const s = await socket(f.base); await s.auth(credentials); await s.select();
  await s.input({ op: 'modifier', key: 'Shift', down: true }, 1);
  const revoke = await f.api('/api/admin/revoke', { id: credentials.clientId }); assert.equal(revoke.status, 200); assert.equal(await s.closed, 4001);
  assert.ok(f.bridge.events.some(e => e.op === 'key' && e.code === 16 && !e.down));
  const again = await socket(f.base); again.send({ type: 'auth', clientId: credentials.clientId, token: credentials.token }); assert.equal(await again.closed, 4001);
  assert.equal((await f.api('/api/admin/status')).body.clients.length, 0);
});

test('独立实例同时连接，输入按选择对象隔离，重启保留配对与允许状态', async t => {
  const a = await fixture(), b = await fixture(); let restarted;
  t.after(async () => { await a.service.close(); await b.service.close(); await restarted?.service.close(); });
  const ca = await a.pair(), cb = await b.pair(a.base);
  await a.api('/api/admin/allow', { allowed: true }); await b.api('/api/admin/allow', { allowed: true });
  const sa = await socket(a.base), sb = await socket(b.base, a.base); await sa.auth(ca); await sb.auth(cb);
  await sa.select(1); await sb.select(1);
  await sa.input({ op: 'move', x: 14, y: 3 }, 1); assert.equal(b.bridge.events.length, 0);
  await sa.input({ op: 'button', button: 'left', down: true }, 2);
  sa.send({ type: 'release', epoch: 2 }); await sa.next(m => m.type === 'selected' && m.epoch === 2);
  await sb.input({ op: 'text', text: '第二台电脑' }, 1);
  assert.ok(a.bridge.events.some(e => e.op === 'button' && !e.down)); assert.deepEqual(b.bridge.events.at(-1), { op: 'text', text: '第二台电脑' });
  assert.equal((await sa.input({ op: 'move', x: 5, y: 5 }, 3, 1)).ok, false);
  await b.service.close(); await sb.closed;
  restarted = await fixture({ dataDir: b.dataDir, port: b.info.port });
  const restored = await socket(restarted.base, a.base); const ready = await restored.auth(cb); assert.equal(ready.allowed, true); assert.equal(ready.id, b.info.id);
  await restored.select(); assert.equal((await restored.input({ op: 'click', button: 'left' }, 1)).ok, true);
});

test('安卓来源配对、撤销后新的配对请求与旧授权隔离', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const origin = 'https://appassets.androidplatform.net';
  assert.equal((await f.api('/api/admin/status', undefined, { origin })).status, 403);
  const old = await f.pair(origin); await f.api('/api/admin/allow', { allowed: true });
  const first = await socket(f.base, origin); await first.auth(old); await first.select();
  await f.api('/api/admin/revoke', { id: old.clientId }); assert.equal(await first.closed, 4001);
  assert.equal((await f.api('/api/admin/status')).body.ticket, null);
  const ticket = (await f.api('/api/admin/ticket', {})).body;
  const request = (await f.api('/api/pair/request', { code: ticket.code, name: '重新配对手机' }, { origin })).body;
  const status = (await f.api('/api/admin/status')).body;
  assert.equal(status.requests.length, 1); assert.equal(status.requests[0].id, request.id); assert.equal(status.ticket.used, true);
  await f.api('/api/admin/decision', { id: request.id, approve: true });
  const credentials = (await f.api('/api/pair/poll', { id: request.id, pollToken: request.pollToken }, { origin })).body;
  const second = await socket(f.base, origin); await second.auth(credentials); await second.select();
  assert.equal((await second.input({ op: 'text', text: '重新配对测试' }, 1)).ok, true);
  const rejected = await socket(f.base, origin); rejected.send({ type: 'auth', clientId: old.clientId, token: old.token }); assert.equal(await rejected.closed, 4001);
});

test('管理端口验证、端口持久保存和手动暂停保存', async t => {
  const f = await fixture(), spare = await fixture(); let restored;
  t.after(async () => { await f.service.close(); await spare.service.close(); await restored?.service.close(); });
  const target = spare.info.port;
  for (const port of [0, 80, 65536, '8765', 8000.5]) assert.equal((await f.api('/api/admin/port', { port })).status, 400);
  assert.equal((await f.api('/api/admin/port', { port: target }, { admin: false })).status, 403);
  assert.equal((await f.api('/api/admin/port', { port: target })).body.restartRequired, true);
  assert.equal((await f.api('/api/admin/status')).body.configuredPort, target);
  await f.api('/api/admin/allow', { allowed: true }); await f.api('/api/admin/allow', { allowed: false });
  await f.service.close(); await spare.service.close();
  restored = await fixture({ dataDir: f.dataDir, port: undefined });
  assert.equal(restored.info.port, target); assert.equal(restored.info.allowed, false);
  const ticket = (await restored.api('/api/admin/ticket', {})).body;
  assert.equal(new URL(ticket.address).port, String(target)); assert.equal(restored.info.id, f.info.id);
});

test('异常大消息与发送频率限制会关闭连接', async t => {
  const f = await fixture(); t.after(() => f.service.close()); const credentials = await f.pair();
  const s = await socket(f.base); await s.auth(credentials); s.ws.on('error', () => {}); s.ws.send('a'.repeat(30000)); assert.equal(await s.closed, 1009);
  const fast = await socket(f.base); await fast.auth(credentials);
  for (let i = 0; i < 245; i++) fast.send({ type: 'heartbeat' });
  assert.equal(await fast.closed, 4008);
});

test('主动断开、客户端失联和服务退出会释放输入状态', async t => {
  let time = Date.now(); const f = await fixture({ now: () => time }); t.after(() => f.service.close());
  const credentials = await f.pair(); await f.api('/api/admin/allow', { allowed: true });
  const first = await socket(f.base); await first.auth(credentials); await first.select(); await first.input({ op: 'modifier', key: 'Alt', down: true }, 1);
  await f.api('/api/admin/disconnect', { id: credentials.clientId }); assert.equal(await first.closed, 4003); assert.ok(f.bridge.events.some(e => e.op === 'key' && e.code === 18 && !e.down));
  const second = await socket(f.base); await second.auth(credentials); await second.select(); await second.input({ op: 'button', button: 'left', down: true }, 1);
  time += 6000; assert.equal(await second.closed, 4000); assert.equal(f.service.input.owners.size, 0);
  const third = await socket(f.base); await third.auth(credentials); await third.select(); await third.input({ op: 'modifier', key: 'Shift', down: true }, 1);
  await f.service.close(); assert.equal(f.service.input.owners.size, 0); assert.deepEqual(f.bridge.events.at(-1), { op: 'releaseAll' });
});
