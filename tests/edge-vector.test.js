import test from 'node:test';
import assert from 'node:assert/strict';
import { GestureMachine } from '../public/gestures.js';

function setup(side = 'right', settings = {}) {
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
      const next = [...timers.entries()].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      timers.delete(next[0]); now = next[1].due; next[1].run();
    }
    now = target;
  }
  const tangent = side === 'left' || side === 'right' ? 'y' : 'x';
  const point = { x: 1500, y: 1500 };
  if (side === 'left') point.x = 15;
  if (side === 'right') point.x = 2985;
  if (side === 'top') point.y = 15;
  if (side === 'bottom') point.y = 2985;
  gesture.setBounds({ left: 0, top: 0, width: 3000, height: 3000 });
  gesture.down(1, 1500, 1500); gesture.move(1, point.x, point.y); tick(650);
  assert.equal(gesture.edgeState, 'active');
  events.length = 0;
  function swipe(speed, duration = 384, interval = 16) {
    for (let elapsed = interval; elapsed <= duration; elapsed += interval) {
      tick(interval); point[tangent] += speed * interval;
      gesture.move(1, point.x, point.y, now);
    }
  }
  return { gesture, events, point, tangent, tick, swipe, now: () => now };
}

function vector(fixture, duration = 128) {
  const samples = fixture.events.filter(event => event.at > fixture.now() - duration);
  assert.ok(samples.length > 0);
  const x = samples.reduce((sum, event) => sum + event.x, 0);
  const y = samples.reduce((sum, event) => sum + event.y, 0);
  const normal = fixture.tangent === 'y' ? x : y, tangent = fixture.tangent === 'y' ? y : x;
  return { x, y, normal, tangent, angle: Math.atan2(tangent, Math.abs(normal)) * 180 / Math.PI, speed: Math.hypot(x, y) * 1000 / duration };
}

test('每秒一百个逻辑像素的沿边滑动产生约二十九度转向', () => {
  const f = setup(); f.swipe(0.1);
  const actual = vector(f);
  assert.ok(Math.abs(actual.angle - 29.05) < 1, JSON.stringify(actual));
  assert.ok(Math.abs(actual.speed - 700) < 15, JSON.stringify(actual));
});

test('沿边速度一百八十个逻辑像素每秒产生约四十五度转向', () => {
  const f = setup(); f.swipe(0.18);
  assert.ok(Math.abs(vector(f).angle - 45) < 1);
});

test('快速沿边滑动的转向限制为六十度，仍保留向外移动', () => {
  for (const speed of [-2, 2]) {
    const f = setup(); f.swipe(speed);
    const actual = vector(f);
    assert.ok(actual.normal > 0);
    assert.ok(Math.abs(actual.angle - Math.sign(speed) * 60) < 1, JSON.stringify(actual));
    assert.ok(Math.abs(actual.speed - 700) < 15, JSON.stringify(actual));
  }
});

test('八、十六和三十二毫秒触摸采样保持相同转向角度', () => {
  const angles = [8, 16, 32].map(interval => {
    const f = setup(); f.swipe(0.1, 384, interval); return vector(f).angle;
  });
  assert.ok(Math.max(...angles) - Math.min(...angles) < 1, JSON.stringify(angles));
});

test('反向沿边滑动保持当前方向并按定时帧平滑转向', () => {
  const f = setup(); f.swipe(0.3); f.tick(16);
  const before = f.gesture.edge.steerRatio;
  assert.ok(before > 1.5);
  f.point.y -= 3; f.events.length = 0;
  f.gesture.move(1, f.point.x, f.point.y);
  assert.equal(f.gesture.edge.steerRatio, before);
  assert.ok(f.gesture.edge.steerTarget < 0);
  assert.deepEqual(f.events, []);
  f.tick(16);
  assert.ok(f.gesture.edge.steerRatio > 0 && f.gesture.edge.steerRatio < before);
  assert.ok(f.events.length > 0 && f.events.every(event => event.x > 0 && event.y > 0));
  f.swipe(-0.3, 192);
  assert.ok(vector(f, 64).angle < -50);
});

test('连续反向滑动的单次位移小于三个逻辑像素时仍可改变方向', () => {
  const f = setup(); f.swipe(0.1);
  assert.ok(vector(f).angle > 28);
  f.swipe(-0.1);
  const actual = vector(f);
  assert.ok(Math.abs(actual.angle + 29.05) < 1, JSON.stringify(actual));
  assert.ok(Math.abs(actual.speed - 700) < 15, JSON.stringify(actual));
});

test('四条边缘的两个转向方向均保持速度和角度', () => {
  for (const side of ['left', 'right', 'top', 'bottom']) {
    for (const direction of [-1, 1]) {
      const f = setup(side); f.swipe(direction * 0.18);
      const actual = vector(f), outward = side === 'left' || side === 'top' ? -1 : 1;
      assert.ok(actual.normal * outward > 0, side);
      assert.ok(Math.abs(actual.angle - direction * 45) < 1, `${side}: ${JSON.stringify(actual)}`);
      assert.ok(Math.abs(actual.speed - 700) < 15, `${side}: ${JSON.stringify(actual)}`);
    }
  }
});

test('手指事件只更新方向，位移统一在定时帧内产生', () => {
  const f = setup(); f.tick(8); f.events.length = 0;
  f.point.y += 20; f.gesture.move(1, f.point.x, f.point.y);
  assert.deepEqual(f.events, []);
  f.tick(16);
  assert.equal(f.events.length, 1);
  assert.ok(f.events[0].x > 0 && f.events[0].y > 0);
});

test('转向后的速度只受鼠标灵敏度影响，普通滑动加速开关不改变边缘转向', () => {
  const vectors = [false, true].map(pointerAcceleration => {
    const f = setup('right', { sensitivity: 2, pointerAcceleration }); f.swipe(0.1); return vector(f);
  });
  assert.deepEqual(vectors[0], vectors[1]);
  assert.ok(Math.abs(vectors[0].speed - 900) < 15);
});

test('停止沿边滑动后一百毫秒内恢复向外直行，单个逻辑像素抖动不重新启动转向', () => {
  const f = setup(); f.swipe(0.18);
  f.tick(112); f.events.length = 0; f.tick(64);
  assert.ok(f.events.length > 0 && f.events.every(event => event.x > 0 && event.y === 0));
  f.point.y += 1; f.gesture.move(1, f.point.x, f.point.y); f.events.length = 0; f.tick(32);
  assert.ok(f.events.every(event => event.x > 0 && event.y === 0));
});

test('过期或重复时间的触摸样本不产生额外位移或长期转向', () => {
  const f = setup(); f.tick(16); f.point.y += 10;
  f.gesture.move(1, f.point.x, f.point.y, f.now());
  const before = f.events.length;
  f.point.y += 100; f.gesture.move(1, f.point.x, f.point.y, f.now());
  assert.equal(f.events.length, before);
  f.point.y += 100; f.gesture.move(1, f.point.x, f.point.y, f.now() - 150);
  f.tick(112); f.events.length = 0; f.tick(64);
  assert.ok(f.events.length > 0 && f.events.every(event => event.x > 0 && event.y === 0));
});

test('转向期间抬手、取消、加入第二指和向内回移均停止自动位移', () => {
  for (const stop of [
    f => f.gesture.up(1, f.point.x, f.point.y),
    f => f.gesture.cancel(),
    f => f.gesture.down(2, f.point.x - 40, f.point.y),
    f => f.gesture.move(1, f.point.x - 60, f.point.y)
  ]) {
    const f = setup(); f.swipe(0.18); stop(f);
    const before = f.events.length; f.tick(300);
    assert.equal(f.events.length, before);
    assert.equal(f.gesture.edgeState, 'idle');
  }
});
