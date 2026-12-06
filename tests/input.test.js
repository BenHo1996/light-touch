import test from 'node:test';
import assert from 'node:assert/strict';
import { InputController, MEDIA_KEYS, validateCommand } from '../server/input.js';
import { SimulatedBridge } from '../server/native.js';

test('JSON Schema 严格限制类型、范围、字段和 Unicode 文本', () => {
  for (const command of [{ op: 'move', x: 2000, y: -2000 }, { op: 'scroll', x: 120, y: 0 }, { op: 'text', text: '中文😀\n\tTest' }, { op: 'shortcut', name: 'copy' }, { op: 'key', key: 'Enter' }]) assert.equal(validateCommand(command), true);
  for (const command of [null, [], { op: 'move', x: 2001, y: 0 }, { op: 'move', x: 1.5, y: 0 }, { op: 'move', x: '1', y: 0 }, { op: 'move', x: 1, y: 0, script: true }, { op: 'key', key: 'Windows' }, { op: 'text', text: '\ud800' }, { op: 'text', text: 'a'.repeat(4097) }, { op: 'text', text: '\u0000' }]) assert.equal(validateCommand(command), false);
});
test('媒体指令只接受已定义操作，并转发对应的 Windows 媒体键', async () => {
  const actions = Object.keys(MEDIA_KEYS);
  for (const action of actions) assert.equal(validateCommand({ op: 'media', action }), true);
  for (const command of [{ op: 'media' }, { op: 'media', action: 'seekForward' }, { op: 'media', action: 'playPause', extra: true }, { op: 'media', action: 0 }]) assert.equal(validateCommand(command), false);
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'media', held: new Set() };
  for (const action of actions) await controller.execute(session, { op: 'media', action }, () => true);
  assert.deepEqual(bridge.events.filter(event => event.op === 'media'), actions.filter(action => action !== 'mute').map(action => ({ op: 'media', code: MEDIA_KEYS[action] })));
  assert.deepEqual(bridge.events.filter(event => event.op === 'audioMute'), [{ op: 'audioMute', muted: true, revision: 1 }]);
});
test('共享修饰键在最后一个持有客户端释放时才抬起', async () => {
  const bridge = new SimulatedBridge(), controller = new InputController(bridge);
  const a = { id: 'a', held: new Set() }, b = { id: 'b', held: new Set() };
  await controller.execute(a, { op: 'modifier', key: 'Control', down: true }, () => true);
  await controller.execute(b, { op: 'modifier', key: 'Control', down: true }, () => true);
  await controller.release(a); assert.equal(bridge.events.length, 1);
  await controller.release(b); assert.deepEqual(bridge.events, [{ op: 'key', code: 17, down: true }, { op: 'key', code: 17, down: false }]);
});
test('快捷键顺序正确，不释放已有修饰键；取消后队列停止输入', async () => {
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'a', held: new Set() };
  await controller.execute(session, { op: 'modifier', key: 'Control', down: true }, () => true);
  await controller.execute(session, { op: 'shortcut', name: 'copy' }, () => true);
  assert.deepEqual(bridge.events.map(e => [e.code, e.down]), [[17, true], [67, true], [67, false]]);
  await assert.rejects(controller.execute(session, { op: 'text', text: 'test' }, () => true), /释放/);
  await controller.release(session);
  await assert.rejects(controller.execute(session, { op: 'move', x: 1, y: 1 }, () => false), /权限/);
});

test('缩放输入范围和 Ctrl 按下释放顺序，不影响已有修饰键', async () => {
  assert.equal(validateCommand({ op: 'zoom', steps: 2 }), true);
  for (const steps of [0,7,-7,1.2,'1']) assert.equal(validateCommand({ op: 'zoom', steps }), false);
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'a', held: new Set() };
  await controller.execute(session, { op: 'zoom', steps: 1 }, () => true);
  assert.deepEqual(bridge.events, [{ op: 'key', code: 17, down: true }, { op: 'scroll', x: 0, y: 120 }, { op: 'key', code: 17, down: false }]);
  await controller.execute(session, { op: 'modifier', key: 'Control', down: true }, () => true);
  await controller.execute(session, { op: 'zoom', steps: -2 }, () => true); assert.equal(session.held.has('key:Control'), true);
  await controller.release(session); assert.equal(controller.owners.size, 0);
});

test('缩放失败也释放本次临时按下的 Ctrl', async () => {
  const bridge = new SimulatedBridge(), controller = new InputController(bridge), session = { id: 'a', held: new Set() };
  const send = bridge.send.bind(bridge); bridge.send = command => { if (command.op === 'scroll') throw new Error('测试输入失败'); return send(command); };
  await assert.rejects(controller.execute(session, { op: 'zoom', steps: 1 }, () => true));
  assert.equal(controller.owners.size, 0); assert.equal(session.held.size, 0);
});
