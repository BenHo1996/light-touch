import test from 'node:test';
import assert from 'node:assert/strict';
import { GestureMachine, defaultSettings, normalizeEdgeRangePercent } from '../public/gestures.js';

function createClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();

  function setTimeoutFake(fn, delay) {
    const id = nextId++;
    timers.set(id, { due: now + Math.max(0, delay), fn });
    return id;
  }

  function clearTimeoutFake(id) {
    timers.delete(id);
  }

  function tick(milliseconds) {
    assert.ok(milliseconds >= 0);
    const target = now + milliseconds;
    while (true) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.due <= target)
        .sort(([, first], [, second]) => first.due - second.due)[0];
      if (!due) break;
      const [id, timer] = due;
      timers.delete(id);
      now = timer.due;
      timer.fn();
    }
    now = target;
  }

  function jump(milliseconds) {
    assert.ok(milliseconds >= 0);
    now += milliseconds;
  }

  function runNext() {
    const due = [...timers.entries()].sort(([, first], [, second]) => first.due - second.due)[0];
    if (!due) return false;
    const [id, timer] = due;
    timers.delete(id);
    timer.fn();
    return true;
  }

  return { now: () => now, setTimeoutFake, clearTimeoutFake, tick, jump, runNext, pending: () => timers.size };
}

function setup(settings = {}) {
  const clock = createClock();
  const events = [];
  const states = [];
  const gesture = new GestureMachine(event => events.push(event), { edgeMove: true, ...settings }, {
    now: clock.now,
    setTimeout: clock.setTimeoutFake,
    clearTimeout: clock.clearTimeoutFake
  });
  gesture.onEdgeState = state => states.push({ state, at: clock.now() });
  gesture.setBounds({ left: 0, top: 0, width: 300, height: 300 });
  return { gesture, clock, events, states };
}

function enterBottomEdge(fixture) {
  fixture.gesture.down(1, 150, 150);
  fixture.gesture.move(1, 150, 285);
}

function activateEdge(fixture) {
  enterBottomEdge(fixture);
  assert.equal(fixture.gesture.edgeState, 'waiting');
  fixture.clock.tick(149);
  assert.equal(fixture.gesture.edgeState, 'waiting');
  fixture.clock.tick(1);
  assert.equal(fixture.gesture.edgeState, 'active');
}

test('边缘移动默认关闭，开启后需要向边缘滑动', () => {
  assert.equal(defaultSettings.edgeMove, false);
  assert.equal(defaultSettings.edgeRangePercent, 10);
  const disabled = setup({ edgeMove: false });
  enterBottomEdge(disabled);
  assert.equal(disabled.gesture.edgeState, 'idle');
  assert.equal(disabled.clock.pending(), 0);

  const startedAtEdge = setup();
  startedAtEdge.gesture.down(1, 150, 285);
  startedAtEdge.gesture.move(1, 150, 293);
  assert.equal(startedAtEdge.gesture.edgeState, 'waiting');
  startedAtEdge.clock.tick(150);
  assert.equal(startedAtEdge.gesture.edgeState, 'active');
});

test('边缘范围按触控板短边百分比计算并规范化设置值', () => {
  assert.deepEqual(
    [4, 5, 7, 12, 28, 31, Number.NaN, '20', null, undefined, Infinity].map(normalizeEdgeRangePercent),
    [5, 5, 5, 10, 30, 30, 10, 10, 10, 10, 10]
  );
  for (const percent of [5, 10, 15, 20, 25, 30]) {
    const { gesture, clock } = setup({ edgeRangePercent: percent });
    for (const [width, height] of [[200, 100], [100, 200], [800, 1200]]) {
      gesture.setBounds({ left: 10, top: 20, width, height });
      const band = Math.min(width, height) * percent / 100;
      const centerX = 10 + width / 2, centerY = 20 + height / 2;
      for (const [x, y, side, insideX, insideY] of [
        [10 + band, centerY, 'left', 11 + band, centerY],
        [10 + width - band, centerY, 'right', 9 + width - band, centerY],
        [centerX, 20 + band, 'top', centerX, 21 + band],
        [centerX, 20 + height - band, 'bottom', centerX, 19 + height - band]
      ]) {
        assert.equal(gesture.edgePosition(x, y)[side], true);
        assert.equal(gesture.edgePosition(insideX, insideY)[side], false);
        gesture.down(1, centerX, centerY); gesture.move(1, x, y);
        assert.equal(gesture.edgeState, 'waiting'); clock.tick(166);
        assert.equal(gesture.edgeState, 'active'); gesture.cancel();
        gesture.down(1, x, y); gesture.move(1, x, y);
        clock.tick(166); assert.equal(gesture.edgeState, 'idle'); gesture.cancel();
      }
    }
  }
});

test('边缘判定包含触控板边界并使用动态边缘宽度', () => {
  const fixture = setup();
  const { gesture } = fixture;

  for (const [start, edge] of [
    [[150, 150], [30, 150]],
    [[150, 150], [270, 150]],
    [[150, 150], [150, 30]],
    [[150, 150], [150, 270]]
  ]) {
    const edgeFixture = setup();
    edgeFixture.gesture.down(1, ...start);
    edgeFixture.gesture.move(1, ...edge);
    assert.equal(edgeFixture.gesture.edgeState, 'waiting');
  }

  for (const edge of [[31, 150], [269, 150], [150, 31], [150, 269]]) {
    const edgeFixture = setup();
    edgeFixture.gesture.down(1, 150, 150);
    edgeFixture.gesture.move(1, ...edge);
    assert.equal(edgeFixture.gesture.edgeState, 'idle');
    assert.equal(edgeFixture.clock.pending(), 0);
  }

  assert.deepEqual(gesture.edgePosition(0, 150), {
    outside: false, left: true, right: false, top: false, bottom: false
  });
  assert.deepEqual(gesture.edgePosition(300, 150), {
    outside: false, left: false, right: true, top: false, bottom: false
  });
  assert.deepEqual(gesture.edgePosition(150, 0), {
    outside: false, left: false, right: false, top: true, bottom: false
  });
  assert.deepEqual(gesture.edgePosition(150, 300), {
    outside: false, left: false, right: false, top: false, bottom: true
  });
  assert.equal(gesture.edgePosition(30, 150).left, true);
  assert.equal(gesture.edgePosition(31, 150).left, false);
  assert.equal(gesture.edgePosition(150, 30).top, true);
  assert.equal(gesture.edgePosition(150, 31).top, false);
  assert.equal(gesture.edgePosition(0, 0).left, true);
  assert.equal(gesture.edgePosition(0, 0).top, true);
  assert.equal(gesture.edgePosition(301, 150).outside, true);
  assert.equal(gesture.edgePosition(150, 301).outside, true);
  assert.equal(gesture.edgePosition(-1, 150).outside, true);
  assert.equal(gesture.edgePosition(150, -1).outside, true);
});

test('窄触控板按尺寸缩小边缘区域，且无效边界不会参与判定', () => {
  const fixture = setup();
  const { gesture } = fixture;
  gesture.setBounds({ left: 10, top: 20, width: 100, height: 60 });

  assert.equal(gesture.edgePosition(16, 50).left, true);
  assert.equal(gesture.edgePosition(17, 50).left, false);
  assert.equal(gesture.edgePosition(60, 26).top, true);
  assert.equal(gesture.edgePosition(60, 27).top, false);
  assert.deepEqual(gesture.edgePosition(60, 50), {
    outside: false, left: false, right: false, top: false, bottom: false
  });
  assert.equal(gesture.edgePosition(10, 20).outside, false);
  assert.equal(gesture.edgePosition(110, 80).outside, false);

  gesture.setBounds({ left: 10, top: 20, width: 0, height: 60 });
  assert.equal(gesture.bounds, null);
  assert.equal(gesture.edgePosition(10, 20), null);
  gesture.setBounds({ left: 10, top: 20, width: 100, height: Number.NaN });
  assert.equal(gesture.bounds, null);
  assert.equal(gesture.edgePosition(10, 20), null);
});

test('四个边缘均按向外方向连续移动，并在等待期间不输出自动移动', () => {
  const cases = [
    { name: 'left', start: [150, 150], edge: [15, 150], axis: 'x', sign: -1 },
    { name: 'right', start: [150, 150], edge: [285, 150], axis: 'x', sign: 1 },
    { name: 'top', start: [150, 150], edge: [150, 15], axis: 'y', sign: -1 },
    { name: 'bottom', start: [150, 150], edge: [150, 285], axis: 'y', sign: 1 }
  ];

  for (const edgeCase of cases) {
    const fixture = setup();
    fixture.gesture.down(1, ...edgeCase.start);
    fixture.gesture.move(1, ...edgeCase.edge);
    assert.equal(fixture.gesture.edgeState, 'waiting', edgeCase.name);
    assert.deepEqual(fixture.states.map(entry => entry.state), ['waiting'], edgeCase.name);
    assert.equal(fixture.events.length, 1, edgeCase.name);
    fixture.clock.tick(150);
    assert.equal(fixture.gesture.edgeState, 'active', edgeCase.name);
    assert.deepEqual(fixture.states.map(entry => entry.state), ['waiting', 'active'], edgeCase.name);
    assert.equal(fixture.events.length, 1, edgeCase.name);
    fixture.clock.tick(16);
    const automatic = fixture.events.at(-1);
    assert.equal(automatic.op, 'move', edgeCase.name);
    assert.ok(automatic[edgeCase.axis] * edgeCase.sign > 0, edgeCase.name);
  }
});

test('保持斜向的最近边缘方向，自动移动同时包含两个轴', () => {
  const fixture = setup();
  fixture.gesture.down(1, 150, 150);
  fixture.gesture.move(1, 15, 15);
  fixture.clock.tick(166);
  const automatic = fixture.events.at(-1);
  assert.equal(automatic.op, 'move');
  assert.ok(automatic.x < 0);
  assert.ok(automatic.y < 0);
});

test('四条边缘均可沿边双向转向，停止滑动后恢复向外直行', () => {
  for (const [side, edge, normal, direction] of [
    ['left', [15, 150], 'x', -1], ['right', [285, 150], 'x', 1],
    ['top', [150, 15], 'y', -1], ['bottom', [150, 285], 'y', 1]
  ]) {
    const { gesture, clock, events } = setup({ sensitivity: 2 });
    const tangent = normal === 'x' ? 'y' : 'x';
    const slide = delta => gesture.move(1, edge[0] + (tangent === 'x' ? delta : 0), edge[1] + (tangent === 'y' ? delta : 0));
    gesture.down(1, 150, 150); slide(0); clock.tick(150);
    assert.equal(gesture.edgeState, 'active', side);
    events.length = 0;
    clock.tick(8); events.length = 0; slide(1); slide(2);
    assert.deepEqual(events, [], side);
    for (let position = 5; position <= 29; position += 3) { clock.tick(16); slide(position); }
    assert.ok(events.some(event => event[normal] * direction > 0 && event[tangent] > 0), side);
    events.length = 0;
    for (let position = 26; position >= -10; position -= 3) { clock.tick(16); slide(position); }
    assert.ok(events.some(event => event[normal] * direction > 0 && event[tangent] < 0), side);
    assert.equal(gesture.edgeState, 'active', side);

    clock.tick(112); events.length = 0; clock.tick(80);
    assert.ok(events.length > 0, side);
    assert.ok(events.every(event => event[normal] * direction > 0 && event[tangent] === 0), side);
    gesture.up(1, edge[0] - (tangent === 'x' ? 10 : 0), edge[1] - (tangent === 'y' ? 10 : 0));
    const before = events.length; clock.tick(100);
    assert.equal(events.length, before, side);
  }
});

test('斜向自动移动可通过沿边反向滑动转向，并在停止滑动后恢复直行', () => {
  const { gesture, clock, events } = setup({ sensitivity: 2 });
  gesture.down(1, 150, 150); gesture.move(1, 285, 240); clock.tick(166);
  assert.ok(events.at(-1).x > 0 && events.at(-1).y > 0);
  events.length = 0;
  for (let y = 236; y >= 200; y -= 4) { clock.tick(16); gesture.move(1, 285, y); }
  assert.ok(events.some(event => event.x > 0 && event.y < 0));
  clock.tick(112); events.length = 0; clock.tick(80);
  assert.ok(events.length > 0);
  assert.ok(events.every(event => event.x > 0 && event.y === 0));
});

test('转向启动前的小幅沿边抖动不改变自动移动方向', () => {
  const { gesture, clock, events } = setup();
  gesture.down(1, 150, 150); gesture.move(1, 285, 150); clock.tick(150);
  events.length = 0;
  for (const y of [151, 149, 152, 150, 148, 151, 150]) { clock.tick(16); gesture.move(1, 285, y); }
  assert.ok(events.length > 0 && events.every(event => event.x > 0 && event.y === 0));
});

test('从四个边缘内部向外滑动八像素可以触发', () => {
  const cases = [
    { name: 'left', start: [20, 150], edge: [12, 150] },
    { name: 'right', start: [280, 150], edge: [288, 150] },
    { name: 'top', start: [150, 20], edge: [150, 12] },
    { name: 'bottom', start: [150, 280], edge: [150, 288] }
  ];

  for (const edgeCase of cases) {
    const fixture = setup();
    fixture.gesture.down(1, ...edgeCase.start);
    fixture.gesture.move(1, ...edgeCase.edge);
    assert.equal(fixture.gesture.edgeState, 'waiting', edgeCase.name);
    fixture.clock.tick(150);
    assert.equal(fixture.gesture.edgeState, 'active', edgeCase.name);
  }
});

test('每隔一百三十毫秒缓慢移动五至六像素仍可触发', () => {
  const fixture = setup();
  fixture.gesture.down(1, 150, 150);
  const positions = [155, 161, 166, 172, 178, 183, 189, 194, 200, 206, 211, 217, 222, 228, 233, 239, 244, 250, 256, 261, 267, 272];
  for (const y of positions) {
    fixture.clock.tick(130);
    fixture.gesture.move(1, 150, y);
  }
  assert.equal(fixture.gesture.edgeState, 'waiting');
  fixture.clock.tick(150);
  assert.equal(fixture.gesture.edgeState, 'active');
});

test('等待激活期间的小幅回拨不会重新计时', () => {
  const fixture = setup();
  fixture.gesture.down(1, 150, 150);
  fixture.gesture.move(1, 150, 285);
  assert.equal(fixture.gesture.edgeState, 'waiting');

  fixture.clock.tick(100);
  fixture.gesture.move(1, 150, 289);
  assert.equal(fixture.gesture.edgeState, 'waiting');
  assert.equal(fixture.clock.pending(), 1);

  fixture.clock.tick(49);
  assert.equal(fixture.gesture.edgeState, 'waiting');
  fixture.clock.tick(1);
  assert.equal(fixture.gesture.edgeState, 'active');
});

test('等待期间沿边移动不会重新开始一百五十毫秒等待', () => {
  const fixture = setup();
  fixture.gesture.down(1, 150, 150);
  fixture.gesture.move(1, 150, 285);
  assert.equal(fixture.gesture.edgeState, 'waiting');

  fixture.clock.tick(100);
  fixture.gesture.move(1, 190, 285);
  assert.equal(fixture.gesture.edgeState, 'waiting');
  assert.equal(fixture.clock.pending(), 1);

  fixture.clock.tick(49);
  assert.equal(fixture.gesture.edgeState, 'waiting');
  fixture.clock.tick(1);
  assert.equal(fixture.gesture.edgeState, 'active');
  assert.deepEqual(fixture.states, [{ state: 'waiting', at: 0 }, { state: 'active', at: 150 }]);
});

test('四周沿边移动、继续向外和二十四像素内回摆都保持自动移动', () => {
  const cases = [
    { name: 'left', start: [15, 150], outward: [1, 150], along: [1, 210], bounce: [21, 210] },
    { name: 'right', start: [285, 150], outward: [299, 150], along: [299, 210], bounce: [279, 210] },
    { name: 'top', start: [150, 15], outward: [150, 1], along: [210, 1], bounce: [210, 21] },
    { name: 'bottom', start: [150, 285], outward: [150, 299], along: [210, 299], bounce: [210, 279] }
  ];

  for (const edgeCase of cases) {
    const fixture = setup();
    fixture.gesture.down(1, 150, 150);
    fixture.gesture.move(1, ...edgeCase.start);
    fixture.clock.tick(150);
    assert.equal(fixture.gesture.edgeState, 'active', edgeCase.name);
    for (const point of [edgeCase.outward, edgeCase.along, edgeCase.bounce]) {
      fixture.gesture.move(1, ...point);
      assert.equal(fixture.gesture.edgeState, 'active', `${edgeCase.name} ${point}`);
    }
    assert.equal(fixture.clock.pending(), 1, edgeCase.name);
  }
});

test('四种触控板短边尺寸按二十四像素、百分之六和四十八像素计算回移容差', () => {
  for (const [width, height, tolerance] of [[100, 200, 24], [600, 300, 24], [600, 900, 36], [1400, 1000, 48]]) {
    const fixture = setup();
    const label = `${width}x${height}px`;
    fixture.gesture.setBounds({ left: 20, top: 30, width, height });
    fixture.gesture.down(1, 20 + width / 2, 30 + height / 2);
    fixture.gesture.move(1, 20 + width / 2, 30 + height - 5);
    assert.equal(fixture.gesture.edgeState, 'waiting', label);
    fixture.clock.tick(150);
    assert.equal(fixture.gesture.edgeState, 'active', label);
    fixture.gesture.move(1, 20 + width / 2, 30 + height);
    fixture.gesture.move(1, 20 + width / 2, 30 + height - tolerance);
    assert.equal(fixture.gesture.edgeState, 'active', `${label} at tolerance`);
    fixture.gesture.move(1, 20 + width / 2, 30 + height - tolerance - 1);
    assert.equal(fixture.gesture.edgeState, 'idle', `${label} above tolerance`);
    assert.equal(fixture.gesture.edgeLatched, tolerance + 1 <= Math.min(width, height) * 0.1, label);
    assert.equal(fixture.clock.pending(), 0, label);
  }
});

test('激活后明确向内回移超过二十四像素会停止，仍在触发区时保持锁定', () => {
  const fixture = setup();
  activateEdge(fixture);

  fixture.gesture.move(1, 150, 299);
  fixture.gesture.move(1, 150, 274);
  assert.equal(fixture.gesture.edgeState, 'idle');
  assert.equal(fixture.gesture.edgeLatched, true);
  assert.equal(fixture.clock.pending(), 0);
});

test('自动鼠标移动期间忽略小幅手动位移，停止后恢复手动控制', () => {
  const fixture = setup();
  activateEdge(fixture);
  fixture.events.length = 0;

  fixture.gesture.move(1, 151, 286);
  assert.equal(fixture.gesture.edgeState, 'active');
  assert.equal(fixture.events.length, 0);

  fixture.gesture.move(1, 151, 260);
  assert.equal(fixture.gesture.edgeState, 'idle');
  const afterStop = fixture.events.length;
  fixture.gesture.move(1, 152, 260);
  assert.ok(fixture.events.length > afterStop);
});

test('边缘保持区域允许向内小幅回摆，越出触控板会停止', () => {
  const fixture = setup();
  fixture.gesture.down(1, 150, 150);
  fixture.gesture.move(1, 150, 270);
  fixture.clock.tick(150);
  assert.equal(fixture.gesture.edgeState, 'active');

  fixture.gesture.move(1, 150, 250);
  assert.equal(fixture.gesture.edgeState, 'active');
  fixture.gesture.move(1, 150, 301);
  assert.equal(fixture.gesture.edgeState, 'idle');
  assert.equal(fixture.gesture.edgeLatched, true);
  assert.equal(fixture.clock.pending(), 0);
});

test('离开边缘区域、释放或取消会停止自动移动并清理定时器', () => {
  const leaving = setup();
  activateEdge(leaving);
  leaving.events.length = 0;
  leaving.gesture.move(1, 150, 250);
  assert.equal(leaving.gesture.edgeState, 'idle');
  assert.equal(leaving.clock.pending(), 0);
  const afterLeaving = leaving.events.length;
  leaving.clock.tick(500);
  assert.equal(leaving.events.length, afterLeaving);

  const released = setup();
  activateEdge(released);
  released.gesture.up(1, 150, 285);
  assert.equal(released.gesture.edgeState, 'idle');
  assert.equal(released.clock.pending(), 0);
  const afterRelease = released.events.length;
  released.clock.tick(500);
  assert.equal(released.events.length, afterRelease);

  const cancelled = setup();
  activateEdge(cancelled);
  cancelled.gesture.cancel();
  assert.equal(cancelled.gesture.edgeState, 'idle');
  assert.equal(cancelled.clock.pending(), 0);
  const afterCancel = cancelled.events.length;
  cancelled.clock.tick(500);
  assert.equal(cancelled.events.length, afterCancel);
});

test('明显向内回拨、加入第二根手指或关闭设置都会停止边缘移动', () => {
  const backtracked = setup();
  enterBottomEdge(backtracked);
  backtracked.gesture.move(1, 150, 260);
  assert.equal(backtracked.gesture.edgeState, 'idle');
  const afterBacktrack = backtracked.events.length;
  backtracked.clock.tick(500);
  assert.equal(backtracked.events.length, afterBacktrack);

  const multi = setup();
  activateEdge(multi);
  const beforeSecondFinger = multi.events.length;
  multi.gesture.down(2, 80, 80);
  assert.equal(multi.gesture.edgeState, 'idle');
  multi.clock.tick(500);
  assert.equal(multi.events.length, beforeSecondFinger);
  multi.gesture.up(2, 80, 80); multi.gesture.up(1, 150, 285);
  assert.ok(multi.events.every(event => event.op !== 'click'));

  const disabled = setup();
  activateEdge(disabled);
  const beforeDisable = disabled.events.length;
  disabled.gesture.settings.edgeMove = false;
  disabled.clock.tick(16);
  assert.equal(disabled.gesture.edgeState, 'idle');
  assert.equal(disabled.events.length, beforeDisable);
});

test('setBounds会同步取消当前边缘手势', () => {
  const fixture = setup();
  activateEdge(fixture);
  fixture.gesture.setBounds({ left: 10, top: 20, width: 280, height: 260 });
  assert.equal(fixture.gesture.edgeState, 'idle');
  assert.equal(fixture.gesture.points.size, 0);
  const afterBounds = fixture.events.length;
  fixture.clock.tick(500);
  assert.equal(fixture.events.length, afterBounds);
});

test('原地按住不触发边缘移动，长按拖动到边缘持续移动并保持左键', () => {
  for (const point of [[40, 150], [260, 150], [150, 40], [150, 260]]) {
    const direct = setup();
    direct.gesture.down(1, ...point);
    direct.clock.tick(600);
    assert.equal(direct.gesture.edgeState, 'idle');
    assert.equal(direct.events.filter(event => event.op === 'move').length, 0);
    direct.gesture.up(1, ...point);
  }

  const drag = setup();
  drag.gesture.down(1, 150, 150);
  drag.clock.tick(480);
  assert.equal(drag.gesture.mode, 'drag');
  drag.gesture.move(1, 15, 150);
  const afterManualDrag = drag.events.length;
  assert.equal(drag.gesture.edgeState, 'waiting');
  drag.clock.tick(149);
  assert.equal(drag.gesture.edgeState, 'waiting');
  assert.equal(drag.events.length, afterManualDrag);
  drag.clock.tick(500);
  assert.equal(drag.gesture.edgeState, 'active');
  assert.equal(drag.gesture.mode, 'drag');
  assert.ok(drag.events.slice(afterManualDrag).some(event => event.op === 'move' && event.x < 0 && event.y === 0));
  assert.deepEqual(drag.events.filter(event => event.op === 'button').map(event => event.down), [true]);
  drag.gesture.up(1, 15, 150);
  assert.deepEqual(drag.events.filter(event => event.op === 'button').map(event => event.down), [true, false]);
  const afterRelease = drag.events.length;
  drag.clock.tick(300);
  assert.equal(drag.events.length, afterRelease);
});

test('四周回到内部区域后可以再次触发边缘移动', () => {
  for (const [edge, inner] of [
    [[15, 150], [50, 150]], [[285, 150], [250, 150]],
    [[150, 15], [150, 50]], [[150, 285], [150, 250]]
  ]) {
    const fixture = setup();
    fixture.gesture.down(1, 150, 150); fixture.gesture.move(1, ...edge);
    fixture.clock.tick(150);
    assert.equal(fixture.gesture.edgeState, 'active');
    fixture.gesture.move(1, ...inner);
    assert.equal(fixture.gesture.edgeState, 'idle');
    assert.equal(fixture.gesture.edgeLatched, false);
    fixture.clock.tick(200);
    fixture.gesture.move(1, ...edge);
    assert.equal(fixture.gesture.edgeState, 'waiting');
    fixture.clock.tick(150);
    assert.equal(fixture.gesture.edgeState, 'active');
  }
});

test('等待期间朝外移动和小幅回摆不会重新开始等待', () => {
  for (const edgeCase of [
    { side: 'left', edge: [15, 150], outward: [1, 190], bounce: [21, 190] },
    { side: 'right', edge: [285, 150], outward: [299, 190], bounce: [279, 190] },
    { side: 'top', edge: [150, 15], outward: [190, 1], bounce: [190, 21] },
    { side: 'bottom', edge: [150, 285], outward: [190, 299], bounce: [190, 279] }
  ]) {
    const fixture = setup();
    fixture.gesture.down(1, 150, 150); fixture.gesture.move(1, ...edgeCase.edge);
    fixture.clock.tick(100); fixture.gesture.move(1, ...edgeCase.outward); fixture.gesture.move(1, ...edgeCase.bounce);
    assert.equal(fixture.gesture.edgeState, 'waiting', edgeCase.side);
    fixture.clock.tick(50);
    assert.equal(fixture.gesture.edgeState, 'active', edgeCase.side);
    assert.deepEqual(fixture.states, [{ state: 'waiting', at: 0 }, { state: 'active', at: 150 }], edgeCase.side);
  }
});

test('保持范围按已触发的同一边缘判断，离开后不改由相邻边缘继续运行', () => {
  const fixture = setup({ edgeRangePercent: 30 });
  fixture.gesture.down(1, 150, 150); fixture.gesture.move(1, 210, 150);
  fixture.clock.tick(150); assert.equal(fixture.gesture.edgeState, 'active');
  fixture.gesture.move(1, 210, 15); assert.equal(fixture.gesture.edgeState, 'active');
  fixture.gesture.move(1, 185, 15); assert.equal(fixture.gesture.edgeState, 'idle');
  assert.equal(fixture.clock.pending(), 0);
});

test('自动移动持续十秒后仍在运行', () => {
  const fixture = setup();
  activateEdge(fixture);
  fixture.events.length = 0;

  fixture.clock.tick(10_000);
  assert.equal(fixture.gesture.edgeState, 'active');
  assert.equal(fixture.clock.pending(), 1);
  assert.ok(fixture.events.length > 100);
  fixture.gesture.up(1, 150, 285);
  assert.equal(fixture.gesture.edgeState, 'idle');
  assert.equal(fixture.clock.pending(), 0);
});

test('自动移动逐渐加速但每个十六毫秒步长不超过上限', () => {
  const fixture = setup();
  activateEdge(fixture);
  fixture.clock.tick(16 * 40);
  const automatic = fixture.events.slice(1).filter(event => event.op === 'move').map(event => Math.abs(event.y));
  assert.ok(automatic.length >= 8);
  assert.ok(automatic.some((value, index) => index > 0 && value > automatic[index - 1]));
  assert.ok(Math.max(...automatic) <= 32);
});

test('双击后单指滚动抵达上下边缘后持续发送滚动并在抬手时停止', () => {
  const fixture = setup({ verticalScroll: 'doubleTap', edgeRangePercent: 10 });
  fixture.gesture.down(1, 150, 150); fixture.gesture.up(1, 150, 150); fixture.clock.tick(100);
  fixture.gesture.down(2, 150, 150); fixture.gesture.move(2, 150, 275);
  assert.equal(fixture.gesture.mode, 'scrollY');
  assert.equal(fixture.gesture.edgeState, 'waiting');
  assert.ok(fixture.events.some(event => event.op === 'scroll' && event.y > 0));
  fixture.clock.tick(150); assert.equal(fixture.gesture.edgeState, 'active');
  const beforeRepeat = fixture.events.filter(event => event.op === 'scroll').length;
  fixture.clock.tick(48);
  assert.ok(fixture.events.filter(event => event.op === 'scroll').length > beforeRepeat);
  assert.ok(fixture.events.every(event => event.op !== 'move'));
  fixture.gesture.up(2, 150, 275); assert.equal(fixture.gesture.edgeState, 'idle');
  const afterRelease = fixture.events.length; fixture.clock.tick(500); assert.equal(fixture.events.length, afterRelease);
});

test('双击后单指横向滚动抵达左右边缘后沿横向持续滚动', () => {
  const fixture = setup({ horizontal: 'scroll', verticalScroll: 'both', edgeRangePercent: 10 });
  fixture.gesture.down(1, 150, 150); fixture.gesture.up(1, 150, 150); fixture.clock.tick(100);
  fixture.gesture.down(2, 150, 150); fixture.gesture.move(2, 275, 150);
  assert.equal(fixture.gesture.mode, 'scrollX');
  assert.equal(fixture.gesture.edgeState, 'waiting');
  fixture.clock.tick(150); assert.equal(fixture.gesture.edgeState, 'active');
  const beforeRepeat = fixture.events.filter(event => event.op === 'scroll').length;
  fixture.clock.tick(48);
  assert.ok(fixture.events.filter(event => event.op === 'scroll').length > beforeRepeat);
  const scrolls = fixture.events.filter(event => event.op === 'scroll');
  assert.ok(scrolls.every(event => event.x < 0 && event.y === 0));
  fixture.gesture.up(2, 275, 150);
});

function beginSingleFingerScrollAtEdge(fixture, side) {
  const targets = {
    left: [15, 150], right: [285, 150], top: [150, 15], bottom: [150, 285]
  };
  fixture.gesture.down(1, 150, 150);
  fixture.gesture.up(1, 150, 150);
  fixture.clock.tick(100);
  fixture.gesture.down(2, 150, 150);
  fixture.gesture.move(2, ...targets[side]);
  assert.equal(fixture.gesture.mode, ['left', 'right'].includes(side) ? 'scrollX' : 'scrollY', side);
  assert.equal(fixture.gesture.edgeState, 'waiting', side);
  fixture.clock.tick(150);
  assert.equal(fixture.gesture.edgeState, 'active', side);
}

test('双击后单指上下左右滚动均支持沿边移动、向外移动和小幅回摆', () => {
  const cases = [
    { side: 'left', settings: { horizontal: 'scroll', verticalScroll: 'both' }, outward: [1, 150], along: [1, 210], bounce: [21, 210], stop: [26, 210], axis: 'x' },
    { side: 'right', settings: { horizontal: 'scroll', verticalScroll: 'both' }, outward: [299, 150], along: [299, 210], bounce: [279, 210], stop: [274, 210], axis: 'x' },
    { side: 'top', settings: { verticalScroll: 'doubleTap' }, outward: [150, 1], along: [210, 1], bounce: [210, 21], stop: [210, 26], axis: 'y' },
    { side: 'bottom', settings: { verticalScroll: 'doubleTap' }, outward: [150, 299], along: [210, 299], bounce: [210, 279], stop: [210, 274], axis: 'y' }
  ];

  for (const edgeCase of cases) {
    const fixture = setup(edgeCase.settings);
    beginSingleFingerScrollAtEdge(fixture, edgeCase.side);
    fixture.events.length = 0;
    for (const point of [edgeCase.outward, edgeCase.along, edgeCase.bounce]) {
      fixture.gesture.move(2, ...point);
      assert.equal(fixture.gesture.edgeState, 'active', `${edgeCase.side} ${point}`);
    }
    assert.equal(fixture.events.length, 0, `${edgeCase.side} manual motion suppressed`);
    fixture.clock.tick(32);
    const automaticScrolls = fixture.events.filter(event => event.op === 'scroll');
    assert.ok(automaticScrolls.length > 0, edgeCase.side);
    assert.ok(automaticScrolls.every(event => edgeCase.axis === 'x' ? event.y === 0 : event.x === 0), edgeCase.side);

    fixture.gesture.move(2, ...edgeCase.stop);
    assert.equal(fixture.gesture.edgeState, 'idle', edgeCase.side);
    const afterStop = fixture.events.filter(event => event.op === 'scroll').length;
    fixture.gesture.move(2, edgeCase.stop[0] + (edgeCase.axis === 'x' ? 1 : 0), edgeCase.stop[1] + (edgeCase.axis === 'y' ? 1 : 0));
    assert.ok(fixture.events.filter(event => event.op === 'scroll').length > afterStop, `${edgeCase.side} manual scroll restored`);

    fixture.gesture.up(2, ...edgeCase.stop);
    assert.equal(fixture.gesture.edgeState, 'idle', edgeCase.side);
    const afterRelease = fixture.events.length;
    fixture.clock.tick(500);
    assert.equal(fixture.events.length, afterRelease, edgeCase.side);
  }
});

test('两轴反向分别作用于手指滚动与四周边缘持续滚动', () => {
  for (const reverseScrollX of [false, true]) for (const reverseScrollY of [false, true]) {
    for (const [side, axis, defaultSign] of [['left', 'x', 1], ['right', 'x', -1], ['top', 'y', -1], ['bottom', 'y', 1]]) {
      const fixture = setup({ reverseScrollX, reverseScrollY });
      beginSingleFingerScrollAtEdge(fixture, side);
      const reverse = axis === 'x' ? reverseScrollX : reverseScrollY;
      const sign = defaultSign * (reverse ? -1 : 1);
      const manual = fixture.events.filter(event => event.op === 'scroll');
      assert.ok(manual.length > 0); assert.ok(manual.every(event => event[axis] * sign > 0));
      fixture.events.length = 0; fixture.clock.tick(64);
      assert.ok(fixture.events.length > 0);
      assert.ok(fixture.events.every(event => event.op === 'scroll' && event[axis] * sign > 0 && event[axis === 'x' ? 'y' : 'x'] === 0));
      fixture.gesture.cancel();
    }
  }
});

test('事件循环间隔超过二百五十毫秒会停止且不补发间隔位移', () => {
  const fixture = setup();
  activateEdge(fixture);
  fixture.clock.tick(16);
  const beforeGap = fixture.events.length;
  fixture.clock.jump(300);
  assert.equal(fixture.clock.runNext(), true);
  assert.equal(fixture.gesture.edgeState, 'limited');
  assert.equal(fixture.events.length, beforeGap);
  fixture.clock.tick(500);
  assert.equal(fixture.events.length, beforeGap);
});
