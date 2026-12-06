import test from 'node:test';
import assert from 'node:assert/strict';
import { InputController, MEDIA_KEYS, validateCommand } from '../server/input.js';
import { SimulatedBridge } from '../server/native.js';
import { fixture, socket } from './helpers.js';

test('媒体操作的 Windows 虚拟键映射完整且固定', () => {
  assert.deepEqual(MEDIA_KEYS, { playPause: 179, previous: 177, next: 176, stop: 178, mute: 173, volumeDown: 174, volumeUp: 175 });
});

test('视频快捷操作只发送预定义按键并成对释放', async () => {
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'video-keys', held: new Set() };
  for (const key of ['ArrowLeft', 'Space', 'ArrowRight', 'f']) {
    assert.equal(validateCommand({ op: 'key', key }), true);
    await controller.execute(session, { op: 'key', key }, () => true);
  }
  assert.deepEqual(bridge.events.map(event => [event.code, event.down]), [[37, true], [37, false], [32, true], [32, false], [39, true], [39, false], [70, true], [70, false]]);
  assert.equal(session.held.size, 0); assert.equal(controller.owners.size, 0);
});

test('排队超过二百五十毫秒的媒体操作和失效权限不执行', async t => {
  let time = 0, unblock;
  t.mock.method(Date, 'now', () => time);
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'media-expiration', held: new Set() };
  const blocked = controller.serial(() => new Promise(resolve => { unblock = resolve; }));
  await Promise.resolve();
  const expired = assert.rejects(controller.execute(session, { op: 'media', action: 'playPause' }, () => true), /过期/);
  time = 251; unblock(); await blocked; await expired;
  await assert.rejects(controller.execute(session, { op: 'media', action: 'volumeUp' }, () => false), /权限/);
  assert.deepEqual(bridge.events, []);
});

test('媒体输入要求认证、允许状态与当前选择，撤销后立即失效', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  assert.equal((await f.api('/api/info')).body.media, true);
  assert.equal((await f.api('/api/info')).body.videoFullscreen, true);
  const unauthenticated = await socket(f.base);
  unauthenticated.send({ type: 'input', command: { op: 'media', action: 'playPause' }, seq: 1, epoch: 1 });
  assert.equal(await unauthenticated.closed, 4001);
  const credentials = await f.pair(), connection = await socket(f.base);
  assert.equal((await connection.auth(credentials)).media, true);
  assert.equal((await connection.select(1)).active, false);
  assert.equal((await connection.input({ op: 'media', action: 'volumeUp' }, 1, 1)).ok, false);
  await f.api('/api/admin/allow', { allowed: true }); await connection.select(2);
  assert.equal((await connection.input({ op: 'media', action: 'next' }, 2, 1)).ok, false);
  assert.deepEqual(f.bridge.events.filter(event => event.op === 'media'), []);
  assert.equal((await connection.input({ op: 'media', action: 'playPause' }, 3, 2)).ok, true);
  await f.api('/api/admin/revoke', { id: credentials.clientId });
  assert.equal(await connection.closed, 4001);
  const revoked = await socket(f.base);
  revoked.send({ type: 'auth', clientId: credentials.clientId, token: credentials.token });
  assert.equal(await revoked.closed, 4001);
  assert.deepEqual(f.bridge.events.filter(event => event.op === 'media'), [{ op: 'media', code: 179 }]);
});
