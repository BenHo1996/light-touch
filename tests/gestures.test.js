import test from 'node:test';
import assert from 'node:assert/strict';
import { GestureMachine, normalizeGestureSettings, normalizeTapDelayMs, tapDelayOptions } from '../public/gestures.js';
function setup(settings) {
  let now = 0, nextTimer = 0; const timers = new Map(), events = [];
  const machine = new GestureMachine(event => events.push(event), settings, {
    now: () => now,
    setTimeout: (fn, delay) => { const id = ++nextTimer; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id)
  });
  function advance(ms) {
    const target = now + ms;
    while (true) {
      const due = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      const [id, timer] = due; timers.delete(id); now = timer.at; timer.fn();
    }
    now = target;
  }
  return { g: machine, events, tick: advance, advance };
}
test('doubleTap 和 both 模式会暂存第一次轻点，第二次轻点连续发送两次左键点击', () => {
  for (const verticalScroll of ['doubleTap', 'both']) {
    const { g, events, advance } = setup({ sensitivity: 2, verticalScroll });
    g.down(1, 10, 10); g.up(1, 11, 10);
    assert.deepEqual(events, []);
    advance(100);
    g.down(2, 11, 10);
    assert.deepEqual(events, []);
    g.up(2, 11, 10);
    assert.deepEqual(events, [{ op: 'click', button: 'left' }, { op: 'click', button: 'left' }]);
  }

  const machine = setup({ sensitivity: 2 });
  machine.g.down(2, 10, 10); machine.g.move(2, 20, 12); machine.g.up(2, 20, 12);
  assert.equal(machine.events.length, 2);
  assert.equal(machine.events[0].op, 'move');
  assert.equal(machine.events[0].x, 20);
  assert.ok(machine.events.every(e => e.op !== 'click'));
});

test('第一次轻点在 250ms 内没有第二次按下时只发送一次点击', () => {
  const { g, events, advance } = setup({ verticalScroll: 'both' });
  g.down(1, 10, 10); g.up(1, 10, 10);
  assert.deepEqual(events, []);
  advance(249);
  assert.deepEqual(events, []);
  advance(1);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }]);
  advance(1000);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }]);
});

test('点击等待时间只接受五个数值档位，旧配置和非法值默认使用 250ms', () => {
  assert.deepEqual(tapDelayOptions, [150, 200, 250, 300, 350]);
  for (const value of tapDelayOptions) assert.equal(normalizeTapDelayMs(value), value);
  for (const value of [undefined, null, '150', '250', NaN, Infinity, -Infinity, true, {}, [], 0, 149, 151, 200.5]) {
    assert.equal(normalizeTapDelayMs(value), 250);
    assert.equal(normalizeGestureSettings({ tapDelayMs: value }).tapDelayMs, 250);
  }
  for (const source of [{}, null, undefined]) assert.equal(normalizeGestureSettings(source).tapDelayMs, 250);
  for (const value of tapDelayOptions) assert.equal(normalizeGestureSettings({ tapDelayMs: value }).tapDelayMs, value);
});

for (const intervalMs of tapDelayOptions) {
  test(`${intervalMs}ms 点击等待时间按时发送单击并识别边界双击`, () => {
    const waiting = setup({ tapDelayMs: intervalMs });
    waiting.g.down(1, 10, 10); waiting.g.up(1, 10, 10);
    waiting.advance(intervalMs - 1);
    assert.deepEqual(waiting.events, []);
    waiting.advance(1);
    assert.deepEqual(waiting.events, [{ op: 'click', button: 'left' }]);
    waiting.advance(intervalMs);
    assert.deepEqual(waiting.events, [{ op: 'click', button: 'left' }]);

    const doubleTap = setup({ tapDelayMs: intervalMs });
    doubleTap.g.down(1, 10, 10); doubleTap.g.up(1, 10, 10);
    doubleTap.advance(intervalMs - 1);
    doubleTap.g.down(2, 10, 10); doubleTap.g.up(2, 10, 10);
    assert.deepEqual(doubleTap.events, [
      { op: 'click', button: 'left' }, { op: 'click', button: 'left' }
    ]);

    for (const delay of [intervalMs, intervalMs + 1]) {
      const separateTaps = setup({ tapDelayMs: intervalMs });
      separateTaps.g.down(1, 10, 10); separateTaps.g.up(1, 10, 10);
      separateTaps.advance(delay);
      assert.deepEqual(separateTaps.events, [{ op: 'click', button: 'left' }]);
      separateTaps.g.down(2, 10, 10); separateTaps.g.up(2, 10, 10);
      assert.deepEqual(separateTaps.events, [{ op: 'click', button: 'left' }]);
      separateTaps.advance(intervalMs - 1);
      assert.deepEqual(separateTaps.events, [{ op: 'click', button: 'left' }]);
      separateTaps.advance(1);
      assert.deepEqual(separateTaps.events, [
        { op: 'click', button: 'left' }, { op: 'click', button: 'left' }
      ]);
    }
  });

  test(`${intervalMs}ms 双击识别中长按或滚动不会补发单击`, () => {
    const held = setup({ tapDelayMs: intervalMs });
    held.g.down(1, 100, 100); held.g.up(1, 100, 100);
    held.advance(intervalMs - 1);
    held.g.down(2, 100, 100);
    held.advance(1);
    assert.deepEqual(held.events, []);
    held.advance(320);
    held.g.up(2, 100, 100);
    held.advance(intervalMs);
    assert.deepEqual(held.events, []);

    const scrolled = setup({ tapDelayMs: intervalMs, verticalScroll: 'both' });
    scrolled.g.down(1, 100, 100); scrolled.g.up(1, 100, 100);
    scrolled.advance(intervalMs - 1);
    scrolled.g.down(2, 100, 100);
    scrolled.g.move(2, 101, 78); scrolled.g.move(2, 102, 68); scrolled.g.move(2, 105, 50);
    scrolled.g.up(2, 105, 50);
    scrolled.advance(intervalMs * 2);
    assert.ok(scrolled.events.some(event => event.op === 'scroll'));
    assert.equal(scrolled.events.filter(event => event.op === 'click').length, 0);
  });
}

test('取消暂存点击后清除旧计时器，后续手势使用更新后的等待时间', () => {
  const { g, events, advance } = setup({ tapDelayMs: 150 });
  g.down(1, 10, 10); g.up(1, 10, 10);
  g.cancel();
  g.settings.tapDelayMs = 350;
  advance(500);
  assert.deepEqual(events, []);

  g.down(2, 10, 10); g.up(2, 10, 10);
  advance(349);
  assert.deepEqual(events, []);
  advance(1);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }]);
});

test('暂存期间直接修改设置时，当前手势沿用第一次轻点的等待时间', () => {
  const { g, events, advance } = setup({ tapDelayMs: 250 });
  g.down(1, 10, 10); g.up(1, 10, 10);
  g.settings.tapDelayMs = 150;
  advance(200);
  g.down(2, 10, 10); g.up(2, 10, 10);
  assert.deepEqual(events, [
    { op: 'click', button: 'left' }, { op: 'click', button: 'left' }
  ]);
});

test('第二次按下会立即取消暂存点击，按住期间不会发送点击', () => {
  const { g, events, advance } = setup({ verticalScroll: 'doubleTap' });
  g.down(1, 100, 100); g.up(1, 100, 100); advance(100);
  g.down(2, 100, 100);
  assert.deepEqual(events, []);
  advance(1000);
  assert.deepEqual(events, []);
  g.up(2, 100, 100);
  assert.deepEqual(events, []);
});

test('第二次轻点在 320ms 内抬起时点击两次，320ms 或更久则取消点击', () => {
  for (const holdMs of [319, 320, 321]) {
    const { g, events, advance } = setup();
    g.down(1, 100, 100); g.up(1, 100, 100); advance(100);
    g.down(2, 100, 100); advance(holdMs); g.up(2, 100, 100);
    assert.deepEqual(events, holdMs < 320 ? [
      { op: 'click', button: 'left' }, { op: 'click', button: 'left' }
    ] : []);
    advance(1000);
    assert.deepEqual(events, holdMs < 320 ? [
      { op: 'click', button: 'left' }, { op: 'click', button: 'left' }
    ] : []);
  }
});

test('第二次轻点可有 4px 轻微移动，48px 距离边界仍识别为双击', () => {
  const { g, events, advance } = setup({ verticalScroll: 'both' });
  g.down(1, 100, 100); g.up(1, 100, 100); advance(249);
  g.down(2, 148, 100); g.move(2, 152, 100); g.up(2, 152, 100);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }, { op: 'click', button: 'left' }]);
});

test('249ms 内的第二次按下识别为双击，250ms 到期后成为新的第一次轻点', () => {
  const withinWindow = setup();
  withinWindow.g.down(1, 0, 0); withinWindow.g.up(1, 0, 0); withinWindow.advance(249);
  withinWindow.g.down(2, 0, 0); withinWindow.g.up(2, 0, 0);
  assert.deepEqual(withinWindow.events, [{ op: 'click', button: 'left' }, { op: 'click', button: 'left' }]);

  for (const delay of [250, 251]) {
    const afterWindow = setup();
    afterWindow.g.down(1, 0, 0); afterWindow.g.up(1, 0, 0); afterWindow.advance(delay);
    assert.deepEqual(afterWindow.events, [{ op: 'click', button: 'left' }]);
    afterWindow.g.down(2, 0, 0); afterWindow.g.up(2, 0, 0);
    assert.deepEqual(afterWindow.events, [{ op: 'click', button: 'left' }]);
    afterWindow.advance(249);
    assert.deepEqual(afterWindow.events, [{ op: 'click', button: 'left' }]);
    afterWindow.advance(1);
    assert.deepEqual(afterWindow.events, [{ op: 'click', button: 'left' }, { op: 'click', button: 'left' }]);
  }
});

test('超过 48px 的第二次按下立即发送前一次暂存点击，不误判双击', () => {
  const { g, events, advance } = setup();
  g.down(1, 0, 0); g.up(1, 0, 0); advance(100);
  g.down(2, 49, 0);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }]);
  g.up(2, 49, 0);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }]);
  advance(249);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }]);
  advance(1);
  assert.deepEqual(events, [{ op: 'click', button: 'left' }, { op: 'click', button: 'left' }]);
});

test('三次和四次轻点分组发送，不会串联重复点击', () => {
  for (const tapCount of [3, 4]) {
    const { g, events, advance } = setup();
    for (let index = 0; index < tapCount; index++) {
      if (index) advance(100);
      g.down(index + 1, 20, 20); g.up(index + 1, 20, 20);
    }
    const pairedClicks = Math.floor(tapCount / 2) * 2;
    assert.equal(events.filter(event => event.op === 'click').length, pairedClicks);
    advance(250);
    assert.equal(events.filter(event => event.op === 'click').length, tapCount);
    advance(1000);
    assert.equal(events.filter(event => event.op === 'click').length, tapCount);
  }
});

test('twoFinger 模式单指轻点立即点击，tap 关闭时不暂存点击', () => {
  const immediate = setup({ verticalScroll: 'twoFinger' });
  immediate.g.down(1, 0, 0); immediate.g.up(1, 0, 0);
  assert.deepEqual(immediate.events, [{ op: 'click', button: 'left' }]);

  const disabled = setup({ tap: false, verticalScroll: 'both' });
  disabled.g.down(1, 0, 0); disabled.g.up(1, 0, 0); disabled.advance(1000);
  assert.deepEqual(disabled.events, []);
});

test('cancel 和 setBounds 变化都会丢弃暂存点击', () => {
  const cancelled = setup();
  cancelled.g.down(1, 0, 0); cancelled.g.up(1, 0, 0);
  cancelled.g.cancel(); cancelled.advance(1000);
  assert.deepEqual(cancelled.events, []);

  const resized = setup();
  resized.g.down(1, 0, 0); resized.g.up(1, 0, 0);
  resized.g.setBounds({ left: 0, top: 0, width: 100, height: 100 }); resized.advance(1000);
  assert.deepEqual(resized.events, []);
});

test('双击识别期间加入多指会丢弃暂存点击且不补发第一次点击', () => {
  const { g, events, advance } = setup();
  g.down(1, 100, 100); g.up(1, 100, 100); advance(100);
  g.down(2, 100, 100); g.down(3, 130, 100);
  advance(1000); g.move(2, 100, 130); g.move(3, 130, 130); g.up(2, 100, 130); g.up(3, 130, 130);
  assert.deepEqual(events, []);
});

test('双击后第二次按住上下滑动滚动并且只触发一次震动反馈', () => {
  const { g, events, advance } = setup({ scrollSpeed: 2 }); const feedback = [];
  g.onScrollStart = axis => feedback.push(axis);
  g.down(1, 150, 200); g.up(1, 150, 200); advance(100);
  g.down(2, 150, 200);
  assert.ok(events.every(event => event.op !== 'click'));
  g.move(2, 151, 178); g.move(2, 152, 168); g.move(2, 155, 150);
  assert.ok(events.every(event => event.op !== 'click' && event.op !== 'button' && event.op !== 'move'));
  g.up(2, 155, 150);
  assert.equal(g.mode, 'idle'); assert.deepEqual(feedback, ['vertical']);
  assert.ok(events.every(event => event.op !== 'click' && event.op !== 'button' && event.op !== 'move'));
  assert.ok(events.some(event => event.op === 'scroll' && event.x === 0 && event.y < 0));
});

test('第二次斜向滑动达到 16px 后锁定滚动轴，全程没有点击和鼠标移动', () => {
  const { g, events } = setup({ verticalScroll: 'both' }); const feedback = [];
  g.onScrollStart = axis => feedback.push(axis);
  g.down(1, 100, 100); g.up(1, 100, 100);
  g.down(2, 100, 100);
  assert.deepEqual(events, []);
  g.move(2, 112, 110);
  assert.deepEqual(events, []);
  g.move(2, 113, 112);
  assert.ok(events.some(event => event.op === 'scroll'));
  assert.ok(events.every(event => event.op !== 'click' && event.op !== 'button' && event.op !== 'move'));
  g.move(2, 118, 117); g.up(2, 118, 117);
  assert.ok(events.every(event => event.op !== 'click' && event.op !== 'button' && event.op !== 'move'));
  assert.deepEqual(feedback, ['horizontal']);
});

test('双击后左右滑动滚动横向内容并服从自然滚动方向', () => {
  for (const [natural, sign] of [[true, -1], [false, 1]]) {
    const { g, events, advance } = setup({ natural }); const feedback = [];
    g.onScrollStart = axis => feedback.push(axis);
    g.down(1, 100, 100); g.up(1, 100, 100); advance(120); g.down(2, 100, 100);
    g.move(2, 122, 102); g.move(2, 146, 105); g.up(2, 146, 105);
    assert.deepEqual(feedback, ['horizontal']);
    assert.ok(events.some(event => event.op === 'scroll' && event.x * sign > 0 && event.y === 0));
    assert.ok(events.every(event => event.op !== 'shortcut' && event.op !== 'move'));
  }
});

for (const holdMs of [400, 1000, 5000]) {
  test(`${holdMs}ms后第二次按住再向四个方向滑动只滚动`, async t => {
    for (const [name, dx, dy, axis, sign] of [
      ['上', 0, -32, 'y', -1], ['下', 0, 32, 'y', 1], ['左', -32, 0, 'x', 1], ['右', 32, 0, 'x', -1]
    ]) await t.test(name, () => {
      const { g, events, advance } = setup(); const feedback = [];
      g.onScrollStart = value => feedback.push(value);
      g.down(1, 100, 100); g.up(1, 100, 100); advance(100); g.down(2, 100, 100);
      advance(holdMs);
      assert.ok(events.every(event => event.op !== 'button' && event.op !== 'move'), '按住期间不应按下鼠标或移动鼠标');
      assert.ok(events.every(event => event.op !== 'click'), '按住期间不应发送点击');
      g.move(2, 100 + dx, 100 + dy);
      assert.ok(events.some(event => event.op === 'scroll' && event[axis] * sign > 0), '滑动应产生对应方向的滚动');
      assert.ok(events.every(event => event.op !== 'button' && event.op !== 'move' && event.op !== 'click'), '滚动时不应按下鼠标、移动鼠标或发送点击');
      g.up(2, 100 + dx, 100 + dy);
      assert.deepEqual(feedback, [axis === 'y' ? 'vertical' : 'horizontal']);
      assert.equal(events.filter(event => event.op === 'click').length, 0);
    });
  });
}

test('第二次按住后不滑动抬手不会产生额外点击', () => {
  for (const holdMs of [400, 1000, 5000]) {
    const { g, events, advance } = setup();
    g.down(1, 100, 100); g.up(1, 100, 100); advance(100); g.down(2, 100, 100);
    advance(holdMs); g.up(2, 100, 100);
    assert.deepEqual(events.filter(event => event.op === 'click'), []);
    assert.ok(events.every(event => event.op !== 'button' && event.op !== 'move'));
  }
});

test('普通双击与单次长按拖动保持原有行为', () => {
  const tap = setup();
  tap.g.down(1, 10, 10); tap.g.up(1, 10, 10); tap.advance(100); tap.g.down(2, 10, 10); tap.g.up(2, 10, 10);
  assert.deepEqual(tap.events, [{ op: 'click', button: 'left' }, { op: 'click', button: 'left' }]);

  const drag = setup();
  drag.g.down(1, 10, 10); drag.advance(350);
  assert.deepEqual(drag.events, []);
  drag.advance(129); assert.deepEqual(drag.events, []);
  drag.advance(1); assert.deepEqual(drag.events, [{ op: 'button', button: 'left', down: true }]);
  drag.g.move(1, 20, 10); drag.g.up(1, 20, 10);
  assert.deepEqual(drag.events.filter(event => event.op === 'button').map(event => event.down), [true, false]);
  assert.ok(drag.events.some(event => event.op === 'move'));
  assert.ok(drag.events.every(event => event.op !== 'click'));
});

test('取消或加入多指后按住计时器不会残留', () => {
  const cancelled = setup();
  cancelled.g.down(1, 100, 100); cancelled.g.up(1, 100, 100); cancelled.advance(100); cancelled.g.down(2, 100, 100);
  cancelled.g.cancel(); cancelled.advance(5000);
  assert.equal(cancelled.g.mode, 'idle');
  assert.deepEqual(cancelled.events, []);

  const multi = setup();
  multi.g.down(1, 100, 100); multi.g.up(1, 100, 100); multi.advance(100); multi.g.down(2, 100, 100); multi.g.down(3, 130, 100);
  multi.advance(5000); multi.g.move(2, 100, 130); multi.g.move(3, 130, 130); multi.g.up(2, 100, 130); multi.g.up(3, 130, 130);
  assert.equal(multi.g.mode, 'idle');
  assert.deepEqual(multi.events, []);
});

test('滚动反向设置分别保存并兼容已有自然滚动设置', () => {
  for (const source of [{}, { natural: true }, null]) {
    const settings = normalizeGestureSettings(source);
    assert.equal(settings.reverseScrollX, false); assert.equal(settings.reverseScrollY, false);
    assert.equal('natural' in settings, false);
  }
  const legacy = normalizeGestureSettings({ natural: false, sensitivity: 2 });
  assert.equal(legacy.reverseScrollX, true); assert.equal(legacy.reverseScrollY, true); assert.equal(legacy.sensitivity, 2);
  const mixed = normalizeGestureSettings({ natural: false, reverseScrollX: false, reverseScrollY: true });
  assert.equal(mixed.reverseScrollX, false); assert.equal(mixed.reverseScrollY, true);
});

test('单指和双指滚动的水平与垂直反向互不影响', () => {
  for (const reverseScrollX of [false, true]) for (const reverseScrollY of [false, true]) {
    for (const axis of ['x', 'y']) for (const twoFinger of [false, true]) {
      const { g, events, advance } = setup({ reverseScrollX, reverseScrollY, verticalScroll: 'both', horizontal: 'scroll', scrollSpeed: 1 });
      if (twoFinger) {
        g.down(1, 80, 100); g.down(2, 140, 100);
        g.move(1, axis === 'x' ? 120 : 80, axis === 'y' ? 140 : 100);
        g.move(2, axis === 'x' ? 180 : 140, axis === 'y' ? 140 : 100);
      } else {
        g.down(1, 100, 100); g.up(1, 100, 100); advance(100); g.down(2, 100, 100);
        advance(1000); g.move(2, axis === 'x' ? 140 : 100, axis === 'y' ? 140 : 100);
        g.move(2, axis === 'x' ? 150 : 100, axis === 'y' ? 150 : 100);
      }
      const reverse = axis === 'x' ? reverseScrollX : reverseScrollY;
      const sign = (axis === 'x' ? -1 : 1) * (reverse ? -1 : 1);
      const scrolls = events.filter(event => event.op === 'scroll' && event[axis] !== 0);
      assert.ok(scrolls.length > 0);
      assert.ok(scrolls.every(event => event[axis] * sign > 0 && event[axis === 'x' ? 'y' : 'x'] === 0));
      assert.ok(events.every(event => !['move', 'button', 'zoom', 'shortcut'].includes(event.op)));
      g.cancel();
    }
  }
});

test('垂直滚动设为双指时，单指双击拖动保持鼠标移动，双指滚动仍可用', () => {
  const { g, events, advance } = setup({ verticalScroll: 'twoFinger' }); const feedback = [];
  g.onScrollStart = axis => feedback.push(axis);
  g.down(1, 100, 100); g.up(1, 100, 100); advance(100); g.down(2, 100, 100); g.move(2, 100, 80); g.up(2, 100, 80);
  assert.ok(events.some(event => event.op === 'move'));
  assert.ok(events.every(event => event.op !== 'scroll'));
  g.down(3, 40, 80); g.down(4, 80, 80); g.move(3, 40, 95); g.move(4, 80, 95); g.up(3, 40, 95); g.up(4, 80, 95);
  assert.ok(events.some(event => event.op === 'scroll' && event.y > 0));
  assert.deepEqual(feedback, ['vertical']);
});
test('长按拖动、取消和单指进入双指会释放鼠标', () => {
  const f = setup(); f.g.down(1, 0, 0); f.tick(500); f.g.move(1, 10, 0); f.g.up(1, 10, 0);
  assert.deepEqual(f.events.filter(e => e.op === 'button').map(e => e.down), [true, false]);
  f.events.length = 0; f.g.down(1, 0, 0); f.tick(500); f.g.down(2, 20, 0); assert.deepEqual(f.events.map(e => e.down), [true, false]); f.g.cancel();
  f.events.length = 0; f.g.down(1, 0, 0); f.tick(500); f.g.cancel(); assert.deepEqual(f.events.map(e => e.down), [true, false]);
});
test('双指轻点右键，剩余手指不能移动或点击', () => {
  const { g, events } = setup(); g.down(1, 10, 10); g.down(2, 30, 10); g.up(2, 30, 10); g.move(1, 100, 100); g.up(1, 100, 100);
  assert.deepEqual(events, [{ op: 'click', button: 'right' }]);
});
test('双指纵向滚动方向锁定，横向移动不会误发导航', () => {
  const { g, events } = setup({ verticalScroll: 'both' }); g.down(1, 0, 0); g.down(2, 30, 0); g.move(1, 0, 30); g.move(2, 30, 30); g.move(1, 100, 35); g.move(2, 130, 35); g.up(1, 100, 35); g.up(2, 130, 35);
  assert.ok(events.some(e => e.op === 'scroll' && e.y > 0)); assert.ok(events.every(e => e.op === 'scroll' && e.x === 0));
});
test('横向导航只在足够位移时触发一次，支持反向和水平滚动', () => {
  for (const [settings, expected] of [[{}, 'back'], [{ reverseNavigation: true }, 'forward']]) {
    const { g, events } = setup(settings); g.down(1, 180, 0); g.down(2, 210, 0); g.move(1, 90, 0); g.move(2, 120, 0); g.up(1, 90, 0); g.up(2, 120, 0); assert.deepEqual(events, [{ op: 'shortcut', name: expected }]);
  }
  const { g, events } = setup({ horizontal: 'scroll' }); g.down(1, 0, 0); g.down(2, 20, 0); g.move(1, 20, 0); g.move(2, 40, 0); g.up(1, 20, 0); g.up(2, 40, 0); assert.ok(events.some(e => e.op === 'scroll' && e.x !== 0)); assert.ok(events.every(e => e.op !== 'shortcut'));
});
test('点击与长按开关、三指中断以及双指转换不产生额外点击', () => {
  const { g, events } = setup({ tap: false, drag: false }); g.down(1, 0, 0); g.up(1, 0, 0); assert.equal(events.length, 0);
  g.down(1, 0, 0); g.move(1, 10, 0); events.length = 0; g.down(2, 30, 0); g.down(3, 40, 0); g.up(3, 40, 0); g.up(2, 30, 0); g.up(1, 10, 0); assert.equal(events.length, 0); assert.equal(g.mode, 'idle');
});

test('鼠标移动加速默认开启，只接受布尔设置', () => {
  for (const value of [undefined, null, {}, { pointerAcceleration: 'false' }, { pointerAcceleration: true }]) {
    assert.equal(normalizeGestureSettings(value).pointerAcceleration, true);
  }
  assert.equal(normalizeGestureSettings({ pointerAcceleration: false }).pointerAcceleration, false);
});

test('同样距离快滑比慢滑移动更远，加速有上限并保留斜向角度', () => {
  function swipe(interval, pointerAcceleration) {
    const { g, events, advance } = setup({ sensitivity: 1.4, pointerAcceleration });
    g.down(1, 0, 0);
    for (let index = 1; index <= 12; index++) {
      advance(interval); g.move(1, index * 10, index * 5);
    }
    return events;
  }
  const slow = swipe(100, true), fast = swipe(8, true), fixed = swipe(8, false);
  assert.deepEqual(slow, fixed);
  assert.ok(slow.every(({ op, x, y }) => op === 'move' && x === 14 && y === 7));
  assert.ok(fast[0].x > 14 && fast[0].x < fast.at(-1).x);
  assert.ok(fast.every(({ op, x, y }) => op === 'move' && x > 14 && x <= 35 && y === x / 2));
  assert.ok(fast.at(-1).x > 32);
});

test('恒速滑动在两种采样间隔下产生相同总位移', () => {
  function displacement(interval) {
    const { g, events, advance } = setup({ sensitivity: 1 });
    g.down(1, 0, 0);
    for (let x = interval; x <= 160; x += interval) { advance(interval); g.move(1, x, 0); }
    return events.reduce((sum, event) => sum + event.x, 0);
  }
  assert.ok(Math.abs(displacement(8) - displacement(16)) < 1e-9);
});

test('停止、慢滑和反向立即恢复基础灵敏度，静止坐标不刷新滑动时间', () => {
  const { g, events, advance } = setup({ sensitivity: 1 });
  g.down(1, 0, 0);
  advance(16); g.move(1, 20, 0);
  advance(16); g.move(1, 40, 0);
  assert.ok(events.at(-1).x > 20);
  advance(16); g.move(1, 41, 0);
  assert.equal(events.at(-1).x, 1);
  advance(16); g.move(1, 61, 0);
  advance(80); g.move(1, 61, 0);
  advance(40); g.move(1, 81, 0);
  assert.equal(events.at(-1).x, 20);
  advance(16); g.move(1, 101, 0);
  assert.ok(events.at(-1).x > 20);
  advance(16); g.move(1, 81, 0);
  assert.equal(events.at(-1).x, -20);
  advance(16); g.move(1, 61, 0);
  assert.ok(events.at(-1).x < -20);
  g.cancel(); g.down(2, 0, 0); advance(16); g.move(2, 20, 0);
  assert.equal(events.at(-1).x, events[0].x);
});

test('使用触摸采样时间计算速度，长按拖动遵循加速开关', () => {
  const sampled = setup({ sensitivity: 1 });
  sampled.g.down(1, 0, 0, 100);
  sampled.g.move(1, 10, 0, 200);
  sampled.g.move(1, 20, 0, 216);
  assert.equal(sampled.events[0].x, 10);
  assert.ok(sampled.events[1].x > 10);

  for (const pointerAcceleration of [false, true]) {
    const dragged = setup({ sensitivity: 1.4, pointerAcceleration });
    dragged.g.down(1, 0, 0); dragged.advance(480);
    dragged.advance(8); dragged.g.move(1, 20, 0);
    dragged.advance(8); dragged.g.move(1, 40, 0);
    assert.deepEqual(dragged.events[0], { op: 'button', button: 'left', down: true });
    const moves = dragged.events.filter(event => event.op === 'move');
    assert.equal(moves[0].x, 28);
    assert.equal(moves[0].y, 0); assert.equal(moves[1].y, 0);
    if (pointerAcceleration) assert.ok(moves[1].x > 28 && moves[1].x <= 70);
    else assert.equal(moves[1].x, 28);
    dragged.g.up(1, 40, 0);
    assert.deepEqual(dragged.events.filter(event => event.op === 'button').map(event => event.down), [true, false]);
  }
});

test('双指张开放大、捏合缩小，锁定缩放后不产生滚动导航或点击', () => {
  for (const out of [true, false]) {
    const { g, events } = setup(); g.down(1, out ? 80 : 20, 100); g.down(2, out ? 120 : 180, 100);
    g.move(1, out ? 40 : 70, 100); assert.equal(events.length, 0);
    g.move(2, out ? 160 : 130, 100); g.up(1, out ? 40 : 70, 100); g.move(2, 200, 180); g.up(2, 200, 180);
    assert.ok(events.length > 0); assert.ok(events.every(e => e.op === 'zoom' && (out ? e.steps > 0 : e.steps < 0)));
  }
});

test('双指平移的异步事件不被识别为捏合，滚动锁定后不切换缩放', () => {
  const { g, events } = setup({ horizontal: 'scroll' }); g.down(1, 20, 50); g.down(2, 100, 50);
  g.move(1, 60, 50); g.move(2, 140, 50); assert.equal(g.mode, 'scrollX');
  g.move(1, 10, 50); g.move(2, 190, 50); g.up(1, 10, 50); g.up(2, 190, 50);
  assert.ok(events.length > 0); assert.ok(events.every(e => e.op === 'scroll'));
});
