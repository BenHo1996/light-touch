import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';

let a, b, browser, context, page, cdp;
const results = [], errors = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let nextPointerId = 1;

const buttonEvents = f => f.bridge.events.filter(event => event.op === 'button');
const leftEvents = (f, start = 0) => buttonEvents(f).slice(start).filter(event => event.button === 'left');
const scrollEvents = (f, start = 0) => f.bridge.events.slice(start).filter(event => event.op === 'scroll');

async function waitFor(condition, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await pause(25);
  }
  throw new Error('等待延迟点击交互结果超时。');
}

async function check(name, action) {
  await action();
  results.push(name);
  console.log(`通过：${name}`);
}

async function touch(type, points = []) {
  await cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map(([id, x, y]) => ({ id, x, y, radiusX: 2, radiusY: 2, force: 1 }))
  });
}

async function padPoint() {
  await page.waitForSelector('#touchpad.ready');
  const rect = await page.locator('#touchpad').boundingBox();
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
}

async function tap(f) {
  const point = await padPoint();
  const id = nextPointerId++;
  await touch('touchStart', [[id, point.x, point.y]]);
  await touch('touchEnd');
  return { ...point, id, fixture: f };
}

async function setMode(mode) {
  await page.locator('#settings-open').evaluate(node => node.click());
  await page.locator('[name="verticalScroll"]').selectOption(mode);
  await page.waitForFunction(value => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')).verticalScroll === value, mode);
  await page.locator('#settings-dialog [data-close]').evaluate(node => node.click());
  await page.waitForFunction(() => !document.getElementById('settings-dialog').open);
}

async function selectFixture(f) {
  const selected = await page.textContent('#current-name');
  if (selected !== f.info.name) {
    await page.locator('#menu').evaluate(node => node.click());
    await page.locator('.device-select').filter({ hasText: f.info.name }).evaluate(node => node.click());
  }
  await page.waitForFunction(name => document.getElementById('current-name').textContent === name && document.getElementById('touchpad').classList.contains('ready'), f.info.name);
}

async function closeDialog(id) {
  await page.locator(`#${id} [data-close]`).evaluate(node => node.click());
  await page.waitForFunction(id => !document.getElementById(id).open, id);
}

async function assertSequence(f, start, expected) {
  await waitFor(() => leftEvents(f, start).length >= expected.length);
  assert.deepEqual(leftEvents(f, start).map(event => event.down), expected);
}

async function assertQuiet(f, start, duration = 430) {
  await pause(duration);
  assert.deepEqual(buttonEvents(f).slice(start), []);
}

async function beginPendingTap(f) {
  await selectFixture(f);
  const point = await padPoint();
  const startA = buttonEvents(a).length, startB = buttonEvents(b).length;
  const id = nextPointerId++;
  await touch('touchStart', [[id, point.x, point.y]]);
  await touch('touchEnd');
  await pause(65);
  assert.deepEqual(buttonEvents(a).slice(startA), []);
  assert.deepEqual(buttonEvents(b).slice(startB), []);
  return { ...point, id, startA, startB };
}

async function noLateClick(startA, startB) {
  await pause(430);
  assert.deepEqual(buttonEvents(a).slice(startA), []);
  assert.deepEqual(buttonEvents(b).slice(startB), []);
}

try {
  a = await fixture({ name: '延迟点击测试 A' });
  b = await fixture({ name: '延迟点击测试 B' });
  const credentialsA = await a.pair(a.base), credentialsB = await b.pair(a.base);
  await a.api('/api/admin/allow', { allowed: true });
  await b.api('/api/admin/allow', { allowed: true });

  browser = await chromium.launch({ channel: 'msedge', headless: true });
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addInitScript(({ devices, selected }) => {
    if (!localStorage.getItem('lan-touchpad.devices.v1')) {
      localStorage.setItem('lan-touchpad.devices.v1', JSON.stringify(devices));
      localStorage.setItem('lan-touchpad.selected.v1', JSON.stringify(selected));
      localStorage.setItem('lan-touchpad.settings.v1', JSON.stringify({ verticalScroll: 'doubleTap', horizontal: 'scroll' }));
    }
  }, {
    devices: [a, b].map((f, index) => ({
      id: f.info.id,
      name: f.info.name,
      address: f.base,
      clientId: [credentialsA, credentialsB][index].clientId,
      token: [credentialsA, credentialsB][index].token
    })),
    selected: a.info.id
  });
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(a.base);
  await page.waitForSelector('#touchpad.ready');
  cdp = await context.newCDPSession(page);

  for (const mode of ['doubleTap', 'both']) {
    await check(`${mode}模式首次轻点延迟250毫秒后只点击一次`, async () => {
      await selectFixture(a);
      await setMode(mode);
      const before = buttonEvents(a).length, started = Date.now();
      await tap(a);
      await pause(200);
      assert.deepEqual(buttonEvents(a).slice(before), []);
      await assertSequence(a, before, [true, false]);
      assert.ok(Date.now() - started >= 225, `点击提前发送：${Date.now() - started}ms`);
      await pause(430);
      assert.deepEqual(leftEvents(a, before).map(event => event.down), [true, false]);
    });

    await check(`${mode}模式250毫秒内第二次短按只产生两次点击`, async () => {
      const before = buttonEvents(a).length;
      const point = await padPoint();
      const first = nextPointerId++;
      await touch('touchStart', [[first, point.x, point.y]]);
      await touch('touchEnd');
      await pause(35);
      const second = nextPointerId++;
      await touch('touchStart', [[second, point.x, point.y]]);
      await touch('touchEnd');
      await assertSequence(a, before, [true, false, true, false]);
      await pause(430);
      assert.deepEqual(leftEvents(a, before).map(event => event.down), [true, false, true, false]);
    });
  }

  await check('第二次长按超过320毫秒不移动后抬手不会点击', async () => {
    await setMode('doubleTap');
    const point = await padPoint(), before = buttonEvents(a).length;
    const first = nextPointerId++;
    await touch('touchStart', [[first, point.x, point.y]]);
    await touch('touchEnd');
    await pause(35);
    const second = nextPointerId++;
    await touch('touchStart', [[second, point.x, point.y]]);
    await pause(370);
    assert.deepEqual(buttonEvents(a).slice(before), []);
    await touch('touchEnd');
    await assertQuiet(a, before);
  });

  await check('第二次长按后上下左右和斜向滑动只滚动，不发送鼠标按键或移动', async () => {
    await setMode('doubleTap');
    const directions = [
      ['上', 0, -30, 'y'], ['下', 0, 30, 'y'], ['左', -30, 0, 'x'], ['右', 30, 0, 'x'], ['斜向', 16, 16, 'y']
    ];
    for (const [name, dx, dy, axis] of directions) {
      const point = await padPoint(), beforeEvents = a.bridge.events.length, beforeButtons = buttonEvents(a).length;
      const first = nextPointerId++;
      await touch('touchStart', [[first, point.x, point.y]]);
      await touch('touchEnd');
      await pause(35);
      const second = nextPointerId++;
      await touch('touchStart', [[second, point.x, point.y]]);
      await pause(370);
      assert.deepEqual(buttonEvents(a).slice(beforeButtons), []);
      await touch('touchMove', [[second, point.x + dx, point.y + dy]]);
      await waitFor(() => scrollEvents(a, beforeEvents).some(event => event[axis] !== 0));
      await touch('touchEnd');
      await pause(80);
      const events = a.bridge.events.slice(beforeEvents);
      assert.deepEqual(events.filter(event => event.op === 'button'), [], name);
      assert.ok(events.some(event => event.op === 'scroll' && event[axis] !== 0), name);
      assert.equal(events.some(event => event.op === 'move'), false, name);
      assert.equal(events.some(event => event.op === 'click'), false, name);
    }
  });

  await check('单指按住超过480毫秒后仍能拖动并正常释放左键', async () => {
    await setMode('doubleTap');
    const point = await padPoint(), beforeEvents = a.bridge.events.length, beforeButtons = buttonEvents(a).length;
    const id = nextPointerId++;
    await touch('touchStart', [[id, point.x, point.y]]);
    await pause(520);
    await waitFor(() => leftEvents(a, beforeButtons).some(event => event.down === true));
    await touch('touchMove', [[id, point.x + 28, point.y + 16]]);
    await waitFor(() => a.bridge.events.slice(beforeEvents).some(event => event.op === 'move'));
    await touch('touchEnd');
    await assertSequence(a, beforeButtons, [true, false]);
    assert.ok(a.bridge.events.slice(beforeEvents).some(event => event.op === 'move'));
  });

  await check('第二次真实触摸被取消时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(a);
    const second = nextPointerId++;
    await touch('touchStart', [[second, pending.x, pending.y]]);
    await touch('touchCancel');
    await noLateClick(pending.startA, pending.startB);
  });

  await check('失去焦点时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(a);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await noLateClick(pending.startA, pending.startB);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForSelector('#touchpad.ready');
  });

  await check('视口变化时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(a);
    await page.setViewportSize({ width: 391, height: 844 });
    await noLateClick(pending.startA, pending.startB);
    await page.setViewportSize({ width: 390, height: 844 });
  });

  await check('打开设备菜单时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(a);
    await page.locator('#menu').evaluate(node => node.click());
    await page.waitForFunction(() => document.getElementById('devices-dialog').open);
    await noLateClick(pending.startA, pending.startB);
    await closeDialog('devices-dialog');
  });

  await check('打开设置时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(a);
    await page.locator('#settings-open').evaluate(node => node.click());
    await page.waitForFunction(() => document.getElementById('settings-dialog').open);
    await noLateClick(pending.startA, pending.startB);
    await closeDialog('settings-dialog');
  });

  await check('应用进入后台时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(a);
    await page.evaluate(() => window.dispatchEvent(new Event('appbackground')));
    await noLateClick(pending.startA, pending.startB);
    await page.evaluate(() => window.dispatchEvent(new Event('appforeground')));
    await page.waitForSelector('#touchpad.ready');
  });

  await check('电脑暂停输入时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(a);
    await a.api('/api/admin/allow', { allowed: false });
    await page.waitForSelector('#touchpad:not(.ready)');
    await noLateClick(pending.startA, pending.startB);
    await a.api('/api/admin/allow', { allowed: true });
    await page.waitForSelector('#touchpad.ready');
  });

  await check('切换到第二台电脑时不向任一电脑补发旧单击', async () => {
    const pending = await beginPendingTap(a);
    await selectFixture(b);
    await noLateClick(pending.startA, pending.startB);
    const beforeA = buttonEvents(a).length, beforeB = buttonEvents(b).length;
    await tap(b);
    await pause(200);
    assert.deepEqual(buttonEvents(b).slice(beforeB), []);
    await assertSequence(b, beforeB, [true, false]);
    await pause(430);
    assert.deepEqual(leftEvents(a, beforeA), []);
    assert.deepEqual(leftEvents(b, beforeB).map(event => event.down), [true, false]);
  });

  await check('连接断开时丢弃尚未发送的单击', async () => {
    const pending = await beginPendingTap(b);
    for (const session of b.service.sessions) session.ws.terminate();
    await page.waitForFunction(() => document.getElementById('connection-status').textContent === '离线', null, { timeout: 10000 });
    await noLateClick(pending.startA, pending.startB);
  });

  await check('twoFinger模式的单指轻点及时发送一次点击', async () => {
    await selectFixture(a);
    await setMode('twoFinger');
    const before = buttonEvents(a).length, started = Date.now();
    await tap(a);
    await assertSequence(a, before, [true, false]);
    assert.ok(Date.now() - started < 250, `twoFinger轻点延迟过长：${Date.now() - started}ms`);
    await pause(430);
    assert.deepEqual(leftEvents(a, before).map(event => event.down), [true, false]);
  });

  assert.deepEqual(errors, []);
  console.log(`延迟点击浏览器集成测试通过，共 ${results.length} 项。`);
} finally {
  await cdp?.detach().catch(() => {});
  await browser?.close();
  if (a) await a.service.close();
  if (b) await b.service.close();
}
