import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, socket } from './helpers.js';
import { SimulatedBridge } from '../server/native.js';

async function waitFor(condition) {
  for (let index = 0; index < 100; index++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('等待输入状态超时。');
}

for (const fails of [false, true]) {
  test(`取消拖拽后延迟${fails ? '失败' : '成功'}的旧输入不影响新选择`, async t => {
    const bridge = new SimulatedBridge(), originalSend = bridge.send.bind(bridge);
    let unblock, markStarted, blockMove = true;
    const blocked = new Promise(resolve => { unblock = resolve; });
    const started = new Promise(resolve => { markStarted = resolve; });
    bridge.send = async command => {
      if (command.op === 'move' && blockMove) {
        blockMove = false; markStarted(); await blocked;
        if (fails) throw new Error('模拟输入失败。');
      }
      return originalSend(command);
    };
    const f = await fixture({ bridge });
    let client;
    t.after(async () => { unblock(); client?.ws.terminate(); await f.service.close(); });
    const credentials = await f.pair();
    await f.api('/api/admin/allow', { allowed: true });
    client = await socket(f.base); await client.auth(credentials); await client.select(1);
    assert.equal((await client.input({ op: 'button', button: 'left', down: true }, 1, 1)).ok, true);
    client.send({ type: 'input', command: { op: 'move', x: 5, y: 0 }, seq: 2, epoch: 1 });
    await started;
    client.send({ type: 'input', command: { op: 'button', button: 'left', down: false }, seq: 3, epoch: 1 });
    client.send({ type: 'release', epoch: 2 });
    client.send({ type: 'select', epoch: 3 });
    const session = [...f.service.sessions][0];
    await waitFor(() => session.epoch === 3);
    unblock();
    const moveReply = await client.next(message => message.seq === 2);
    assert.equal(moveReply.epoch, 1); assert.equal(moveReply.ok, !fails);
    const releaseReply = await client.next(message => message.seq === 3);
    assert.equal(releaseReply.epoch, 1); assert.equal(releaseReply.ok, false);
    const selected = await client.next(message => message.type === 'selected' && message.epoch === 3);
    assert.equal(selected.active, true); assert.equal(session.active, true);
    assert.equal(session.epoch, 3); assert.equal(session.held.size, 0);
    assert.deepEqual(bridge.events.filter(event => event.op === 'button').map(event => event.down), [true, false]);

    const before = bridge.events.length;
    assert.equal((await client.input({ op: 'button', button: 'left', down: true }, 4, 3)).ok, true);
    assert.equal((await client.input({ op: 'move', x: 9, y: 4 }, 5, 3)).ok, true);
    assert.equal((await client.input({ op: 'button', button: 'left', down: false }, 6, 3)).ok, true);
    assert.deepEqual(bridge.events.slice(before), [
      { op: 'button', button: 'left', down: true },
      { op: 'move', x: 9, y: 4 },
      { op: 'button', button: 'left', down: false }
    ]);
    const count = bridge.events.length;
    const stale = await client.input({ op: 'move', x: 99, y: 99 }, 7, 1);
    assert.equal(stale.ok, false); assert.equal(stale.epoch, 1);
    assert.equal(bridge.events.length, count);
    assert.equal(session.active, true); assert.equal(session.epoch, 3); assert.equal(session.held.size, 0);
  });
}
