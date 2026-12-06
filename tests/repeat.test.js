import test from 'node:test';
import assert from 'node:assert/strict';
import { PressRepeat } from '../public/repeat.js';

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function clock() {
  let time = 0, sequence = 0; const timers = new Map();
  return { schedule(fn, delay) { const id = ++sequence; timers.set(id, { fn, at: time + delay }); return id; }, cancel(id) { timers.delete(id); }, async advance(ms) { const target = time + ms; while (true) { const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0]; if (!next || next[1].at > target) break; time = next[1].at; timers.delete(next[0]); next[1].fn(); await flush(); } time = target; } };
}
for (const interval of [2000, 1000, 500]) test(`按下立即发送并每 ${interval} 毫秒重复，松手不追加操作`, async () => {
  const time = clock(), sent = [], repeat = new PressRepeat(value => sent.push(value), { ...time, interval: () => interval });
  repeat.start('left'); assert.deepEqual(sent, ['left']); await flush();
  await time.advance(interval - 1); assert.equal(sent.length, 1);
  await time.advance(1); assert.equal(sent.length, 2);
  await time.advance(interval); assert.equal(sent.length, 3);
  repeat.finish(); await time.advance(5000); assert.equal(sent.length, 3);
  repeat.start('right'); assert.equal(sent.length, 4); await flush();
  await time.advance(80); repeat.finish(); await time.advance(5000); assert.equal(sent.length, 4);
});
test('响应慢时最多一个待确认操作，不补发积压动作', async () => {
  const time = clock(), sent = []; let finish;
  const repeat = new PressRepeat(value => { sent.push(value); return new Promise(resolve => { finish = resolve; }); }, time);
  repeat.start('right'); await flush(); await time.advance(2000); assert.equal(sent.length, 1);
  repeat.stop(); finish(); await flush(); await time.advance(1000); assert.equal(sent.length, 1);
});

test('旧操作延迟失败不取消新的按住操作', async () => {
  const time = clock(), sent = []; let rejectOld;
  const repeat = new PressRepeat(value => {
    sent.push(value);
    if (value === 'left') return new Promise((resolve, reject) => { rejectOld = reject; });
  }, time);
  repeat.start('left'); repeat.stop(); repeat.start('right');
  rejectOld(new Error('操作已取消。')); await flush();
  await time.advance(1000); assert.deepEqual(sent, ['left', 'right']);
  repeat.stop(); await time.advance(2000); assert.deepEqual(sent, ['left', 'right']);
});
