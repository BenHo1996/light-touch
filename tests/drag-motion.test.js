import test from 'node:test';
import assert from 'node:assert/strict';
import { GestureMachine } from '../public/gestures.js';

function setup(settings = {}, bounds = { left: 0, top: 0, width: 3000, height: 3000 }) {
  let now = 0, nextId = 0;
  const timers = new Map(), events = [];
  const gesture = new GestureMachine(command => events.push({ ...command, at: now }), { edgeMove: true, ...settings }, {
    now: () => now,
    setTimeout: (run, delay) => { const id = ++nextId; timers.set(id, { run, due: now + delay }); return id; },
    clearTimeout: id => timers.delete(id)
  });
  function tick(duration) {
    const target = now + duration;
    for (;;) {
      const next = [...timers].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]); now = next[1].due; next[1].run();
    }
    now = target;
  }
  gesture.setBounds(bounds);
  gesture.down(1, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
  tick(480);
  assert.equal(gesture.mode, 'drag');
  return {
    gesture, events, tick, now: () => now, pending: () => timers.size,
    jump(duration) { now += duration; },
    runNext() {
      const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
      if (next) { timers.delete(next[0]); next[1].run(); }
    }
  };
}

const moves = f => f.events.filter(event => event.op === 'move' && (event.x || event.y));
const buttons = f => f.events.filter(event => event.op === 'button').map(event => event.down);
const edgePoint = side => ({ x: side === 'left' ? 15 : side === 'right' ? 2985 : 1500, y: side === 'top' ? 15 : side === 'bottom' ? 2985 : 1500 });
function activate(side = 'right', settings = {}) {
  const f = setup(settings), point = edgePoint(side);
  f.gesture.move(1, point.x, point.y);
  assert.equal(f.gesture.edgeState, 'waiting');
  f.tick(150);
  assert.equal(f.gesture.edgeState, 'active');
  f.tick(512);
  f.events.splice(1);
  return { ...f, point, tangent: side === 'top' || side === 'bottom' ? 'x' : 'y' };
}

test('拖拽按滑动速度平滑加速，关闭后保持固定灵敏度和斜向比例', () => {
  function swipe(interval, pointerAcceleration) {
    const f = setup({ edgeMove: false, sensitivity: 1.4, pointerAcceleration });
    for (let index = 1; index <= 12; index++) {
      f.tick(interval); f.gesture.move(1, 1500 + index * 10, 1500 + index * 5);
    }
    f.gesture.up(1, 1620, 1560);
    assert.deepEqual(buttons(f), [true, false]);
    assert.ok(f.events.every(event => ['button', 'move'].includes(event.op)));
    return moves(f);
  }
  const slow = swipe(100, true), fast = swipe(8, true), fixed = swipe(8, false);
  assert.ok(slow.every(event => event.x === 14 && event.y === 7));
  assert.deepEqual(slow.map(({ x, y }) => ({ x, y })), fixed.map(({ x, y }) => ({ x, y })));
  assert.ok(fast.some(event => event.x > 14));
  assert.ok(fast.every(event => event.x <= 35 && event.y === event.x / 2));
});

test('拖拽慢移、暂停和反向恢复基础灵敏度，抬手后清理加速状态', () => {
  const f = setup({ edgeMove: false, sensitivity: 1 });
  f.tick(8); f.gesture.move(1, 1520, 1500);
  f.tick(8); f.gesture.move(1, 1540, 1500); assert.ok(moves(f).at(-1).x > 20);
  f.tick(16); f.gesture.move(1, 1541, 1500); assert.equal(moves(f).at(-1).x, 1);
  f.tick(8); f.gesture.move(1, 1561, 1500);
  f.tick(120); f.gesture.move(1, 1581, 1500); assert.equal(moves(f).at(-1).x, 20);
  f.tick(8); f.gesture.move(1, 1601, 1500); assert.ok(moves(f).at(-1).x > 20);
  f.tick(8); f.gesture.move(1, 1581, 1500); assert.equal(moves(f).at(-1).x, -20);
  f.gesture.up(1, 1581, 1500); assert.equal(f.gesture.pointerMotion.gain, 1);
  assert.deepEqual(buttons(f), [true, false]);
});

test('拖拽四周边缘均持续移动，沿边双向转向保持左键且统一按帧输出', () => {
  for (const side of ['left', 'right', 'top', 'bottom']) for (const direction of [-1, 1]) {
    const f = activate(side), normal = f.tangent === 'x' ? 'y' : 'x';
    const outward = side === 'left' || side === 'top' ? -1 : 1;
    for (let index = 0; index < 24; index++) {
      f.tick(16); f.point[f.tangent] += direction * 2.88;
      const count = f.events.length;
      f.gesture.move(1, f.point.x, f.point.y);
      assert.equal(f.events.length, count);
    }
    const commands = moves(f).filter(event => event.at > f.now() - 128);
    const normalDistance = commands.reduce((sum, event) => sum + event[normal], 0);
    const tangentDistance = commands.reduce((sum, event) => sum + event[f.tangent], 0);
    const angle = Math.atan2(tangentDistance, Math.abs(normalDistance)) * 180 / Math.PI;
    assert.ok(normalDistance * outward > 0, side);
    assert.ok(Math.abs(angle - direction * 45) < 1, `${side}: ${angle}`);
    assert.deepEqual(buttons(f), [true]);
    assert.equal(f.gesture.mode, 'drag');
    f.tick(112); const beforeHold = f.events.length; f.tick(64);
    assert.ok(f.events.slice(beforeHold).every(event => event[normal] * outward > 0 && event[f.tangent] === 0));
    f.gesture.up(1, f.point.x, f.point.y);
    assert.deepEqual(buttons(f), [true, false]);
    assert.equal(f.pending(), 0);
  }
});

test('拖拽向内停止后继续手动拖动，返回内侧后可重新触发同一边缘', () => {
  for (const side of ['left', 'right', 'top', 'bottom']) {
    const f = activate(side), normal = f.tangent === 'x' ? 'y' : 'x';
    const outward = side === 'left' || side === 'top' ? -1 : 1;
    f.point[normal] -= outward * 60;
    f.gesture.move(1, f.point.x, f.point.y);
    assert.equal(f.gesture.edgeState, 'idle'); assert.equal(f.gesture.mode, 'drag');
    assert.deepEqual(buttons(f), [true]);
    const count = f.events.length; f.tick(300); assert.equal(f.events.length, count);
    f.gesture.move(1, 1500, 1500);
    assert.equal(f.gesture.edgeLatched, false);
    const point = edgePoint(side);
    f.gesture.move(1, point.x, point.y); f.tick(166);
    assert.equal(f.gesture.edgeState, 'active'); assert.deepEqual(buttons(f), [true]);
    f.gesture.up(1, point.x, point.y); assert.deepEqual(buttons(f), [true, false]);
  }
});

test('拖拽等待和持续移动期间抬手、取消、多指和布局变化均释放一次左键', () => {
  for (const active of [false, true]) for (const stop of [
    f => f.gesture.up(1, 2985, 1500),
    f => f.gesture.cancel(),
    f => f.gesture.down(2, 2900, 1500),
    f => f.gesture.setBounds({ left: 0, top: 0, width: 600, height: 300 })
  ]) {
    const f = setup(); f.gesture.move(1, 2985, 1500);
    if (active) f.tick(166);
    stop(f);
    const count = f.events.length; f.tick(500);
    assert.equal(f.events.length, count); assert.equal(f.gesture.edgeState, 'idle');
    assert.deepEqual(buttons(f), [true, false]);
    f.gesture.cancel(); assert.deepEqual(buttons(f), [true, false]); assert.equal(f.pending(), 0);
  }
});

test('关闭边缘移动时仅手动拖拽，活动期间关闭后停止自动移动并保留拖拽', () => {
  const disabled = setup({ edgeMove: false });
  disabled.gesture.move(1, 2985, 1500);
  const count = disabled.events.length; disabled.tick(700);
  assert.equal(disabled.events.length, count); assert.equal(disabled.gesture.edgeState, 'idle');
  disabled.gesture.up(1, 2985, 1500); assert.deepEqual(buttons(disabled), [true, false]);
  const f = activate(); f.gesture.settings.edgeMove = false;
  const before = f.events.length; f.tick(64);
  assert.equal(f.events.length, before); assert.equal(f.gesture.edgeState, 'idle');
  assert.equal(f.gesture.mode, 'drag'); assert.deepEqual(buttons(f), [true]);
  f.gesture.up(1, 2985, 1500); assert.deepEqual(buttons(f), [true, false]);
});

test('拖拽越出触控板停止自动移动，抬手才释放左键', () => {
  const f = activate(); f.gesture.move(1, 3001, 1500);
  assert.equal(f.gesture.edgeState, 'idle'); assert.equal(f.gesture.mode, 'drag');
  assert.deepEqual(buttons(f), [true]);
  const count = f.events.length; f.tick(300); assert.equal(f.events.length, count);
  f.gesture.up(1, 3001, 1500); assert.deepEqual(buttons(f), [true, false]);
});

test('拖拽边缘速度不受移动加速开关影响，延迟帧不补发自动位移', () => {
  const outputs = [false, true].map(pointerAcceleration => {
    const f = activate('right', { pointerAcceleration });
    f.tick(128);
    const result = moves(f).map(({ x, y }) => ({ x, y }));
    f.jump(300); f.runNext();
    assert.equal(f.gesture.edgeState, 'limited'); assert.equal(f.gesture.mode, 'drag');
    const before = f.events.length; f.tick(500); assert.equal(f.events.length, before);
    assert.deepEqual(buttons(f), [true]);
    f.gesture.cancel(); assert.deepEqual(buttons(f), [true, false]);
    return result;
  });
  assert.deepEqual(outputs[0], outputs[1]);
});
