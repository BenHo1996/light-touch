import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';

const output = path.resolve('test-results'); fs.mkdirSync(output, { recursive: true });
const a = await fixture({ name: '边缘移动测试 A' }), b = await fixture({ name: '边缘移动测试 B' });
const results = [], errors = [];
let browser, context, page, cdp;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(condition) {
  for (let i = 0; i < 80; i++) { if (await condition()) return; await pause(50); }
  throw new Error('等待边缘移动交互结果超时');
}
async function settleViewport(viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(expected => document.body.classList.contains('landscape') === (innerWidth > innerHeight), viewport);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function check(name, run) { await run(); results.push(name); console.log(`通过：${name}`); }
async function closeDialog(id) {
  await page.locator(`#${id}`).evaluate(node => { node.dataset.testClosed = 'false'; node.addEventListener('close', () => { node.dataset.testClosed = 'true'; }, { once: true }); });
  await page.locator(`#${id} [data-close]`).click();
  await page.waitForFunction(id => document.getElementById(id).dataset.testClosed === 'true', id);
  await page.waitForSelector('#touchpad.ready');
}
async function touch(type, points = []) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y, radiusX: 2, radiusY: 2, force: 1 })) });
}
const moves = f => f.bridge.events.filter(event => event.op === 'move');
async function begin() {
  const rect = await page.locator('#touchpad').boundingBox();
  const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2), edge = Math.round(rect.x + rect.width - 10);
  await touch('touchStart', [[1, x, y]]); await touch('touchMove', [[1, edge, y]]);
  await page.waitForSelector('#touchpad[data-edge-state="active"]');
  return { x, y, edge, tolerance: Math.min(48, Math.max(24, Math.min(rect.width, rect.height) * 0.06)) };
}
async function beginFromEdge() {
  const rect = await page.locator('#touchpad').boundingBox();
  const band = Math.min(rect.width, rect.height) * 0.1;
  const y = Math.round(rect.y + rect.height / 2), start = Math.round(rect.x + rect.width - band + 4), edge = start + 10;
  await touch('touchStart', [[1, start, y]]); await touch('touchMove', [[1, edge, y]]);
  await page.waitForSelector('#touchpad[data-edge-state="active"]');
  return { y, edge, tolerance: Math.min(48, Math.max(24, Math.min(rect.width, rect.height) * 0.06)) };
}
async function beginSide(side, scroll = false) {
  const rect = await page.locator('#touchpad').boundingBox();
  const center = [Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2)];
  const vertical = side === 'top' || side === 'bottom';
  const edge = vertical
    ? [center[0], Math.round(side === 'top' ? rect.y + 10 : rect.y + rect.height - 10)]
    : [Math.round(side === 'left' ? rect.x + 10 : rect.x + rect.width - 10), center[1]];
  const direction = side === 'left' || side === 'top' ? -1 : 1;
  const axis = vertical ? 1 : 0, alongAxis = vertical ? 0 : 1;
  const outward = [...edge]; outward[axis] += direction * 7;
  const along = [...outward]; along[alongAxis] += 45;
  const bounce = [...along]; bounce[axis] -= direction * 20;
  const stop = [...along]; stop[axis] -= direction * 40;
  if (scroll) {
    await touch('touchStart', [[1, ...center]]); await touch('touchEnd'); await pause(100);
  }
  await touch('touchStart', [[1, ...center]]); await touch('touchMove', [[1, ...edge]]);
  await page.waitForSelector('#touchpad[data-edge-state="active"]');
  return { outward, along, bounce, stop };
}
async function stopped(f) {
  await pause(80); const count = moves(f).length; await pause(250); assert.equal(moves(f).length, count);
}
try {
  const ca = await a.pair(a.base), cb = await b.pair(a.base);
  await a.api('/api/admin/allow', { allowed: true }); await b.api('/api/admin/allow', { allowed: true });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  await context.addInitScript(({ devices, selected }) => {
    if (!localStorage.getItem('lan-touchpad.devices.v1')) {
      localStorage.setItem('lan-touchpad.devices.v1', JSON.stringify(devices));
      localStorage.setItem('lan-touchpad.selected.v1', JSON.stringify(selected));
    }
  }, { devices: [a, b].map((f, index) => ({ id: f.info.id, name: f.info.name, address: f.base, clientId: [ca, cb][index].clientId, token: [ca, cb][index].token })), selected: a.info.id });
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(a.base); await page.waitForSelector('#touchpad.ready'); cdp = await context.newCDPSession(page);
  await check('紧凑顶栏直接连接触控板，手机横竖屏均保留大面积与底部工具栏', async () => {
    assert.equal(await page.locator('.app-shell #transport-warning,#pad-status,#release,.pad-topline,.topbar .eyebrow').count(), 0);
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 390, height: 450 }]) {
      await settleViewport(viewport);
      const pad = await page.locator('#touchpad').boundingBox(), header = await page.locator('.topbar').boundingBox(), footer = await page.locator('.toolbar').boundingBox();
      if (viewport.width < viewport.height) {
        assert.ok(pad.y - (header.y + header.height) <= 9); assert.ok(pad.y <= 64);
        assert.ok(pad.height > viewport.height - 165, JSON.stringify({ viewport, pad, header, footer })); assert.ok(footer.y - (pad.y + pad.height) < 20);
      } else {
        assert.ok(header.x + header.width <= pad.x + 1, JSON.stringify({ viewport, pad, header, footer }));
        assert.ok(footer.x >= pad.x + pad.width - 1, JSON.stringify({ viewport, pad, header, footer }));
        assert.ok(pad.height > viewport.height - 35, JSON.stringify({ viewport, pad, header, footer }));
        const buttons = await page.locator('.toolbar button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
        assert.ok(buttons.every(height => height >= 44), JSON.stringify({ viewport, pad, header, footer, buttons }));
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await settleViewport({ width: 390, height: 844 });
    await page.click('#menu'); assert.ok((await page.textContent('#transport-warning')).includes('HTTP 未加密')); await closeDialog('devices-dialog');
    await page.click('#keyboard-open'); assert.ok(await page.locator('#keyboard-release').isVisible()); await closeDialog('keyboard-dialog');
  });
  await check('相同距离快滑比慢滑移动更远，关闭加速后使用固定倍率', async () => {
    const rect = await page.locator('#touchpad').boundingBox();
    const x = Math.round(rect.x + rect.width / 2) - 40, y = Math.round(rect.y + rect.height / 2);
    async function swipe(interval) {
      const before = moves(a).length;
      await touch('touchStart', [[1, x, y]]);
      for (let step = 1; step <= 8; step++) {
        await pause(interval); await touch('touchMove', [[1, x + step * 10, y]]);
      }
      await touch('touchEnd'); await stopped(a);
      const commands = moves(a).slice(before);
      assert.ok(commands.length > 0 && commands.every(command => command.y === 0));
      return commands.reduce((sum, command) => sum + command.x, 0);
    }
    await page.click('#settings-open'); assert.equal(await page.isChecked('[name=pointerAcceleration]'), true); await closeDialog('settings-dialog');
    const slow = await swipe(100), fast = await swipe(8);
    assert.equal(slow, 112);
    assert.ok(fast > slow && fast <= slow * 2.5, JSON.stringify({ slow, fast }));
    await page.click('#settings-open'); await page.uncheck('[name=pointerAcceleration]'); await closeDialog('settings-dialog');
    assert.equal(await swipe(8), slow);
    await page.click('#settings-open'); await page.check('[name=pointerAcceleration]'); await closeDialog('settings-dialog');
  });
  await check('边缘功能默认关闭，开启后保存，静止手指产生持续移动且抬手停止', async () => {
    await page.click('#settings-open'); assert.equal(await page.isChecked('[name=edgeMove]'), false); await closeDialog('settings-dialog');
    const rect = await page.locator('#touchpad').boundingBox(), x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2), edge = Math.round(rect.x + rect.width - 10);
    await touch('touchStart', [[1, x, y]]); await touch('touchMove', [[1, edge, y]]); await stopped(a); await touch('touchEnd');
    await page.click('#settings-open'); await page.check('[name=edgeMove]'); await closeDialog('settings-dialog');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')).edgeMove), true);
    await begin(); const before = moves(a).length; await waitFor(() => moves(a).length > before + 3);
    assert.ok(moves(a).slice(before).every(event => event.x > 0 && event.y === 0));
    await touch('touchEnd'); await stopped(a);
    assert.ok(!await page.locator('#edge-feedback').isVisible());
  });
  await check('持续移动超过十秒，明确向内回移停止，返回内侧后可再次触发', async () => {
    const p = await begin();
    const before = moves(a).length; await pause(10_100);
    assert.equal(await page.locator('#touchpad').getAttribute('data-edge-state'), 'active');
    assert.ok(moves(a).length > before + 20);
    await touch('touchMove', [[1, p.edge - p.tolerance - 2, p.y]]);
    await page.waitForSelector('#touchpad[data-edge-state="idle"]'); await stopped(a);
    await touch('touchMove', [[1, p.x, p.y]]); await touch('touchMove', [[1, p.edge, p.y]]);
    await page.waitForSelector('#touchpad[data-edge-state="active"]'); await touch('touchEnd'); await stopped(a);
  });
  await check('边缘内起手向外滑触发，活动期小幅回拨保持，明确回拨停止', async () => {
    const p = await beginFromEdge();
    const before = moves(a).length;
    await touch('touchMove', [[1, p.edge - 4, p.y]]); assert.equal(await page.locator('#touchpad').getAttribute('data-edge-state'), 'active');
    await touch('touchMove', [[1, p.edge - 8, p.y]]); assert.equal(await page.locator('#touchpad').getAttribute('data-edge-state'), 'active');
    await waitFor(() => moves(a).length > before + 2);
    await touch('touchMove', [[1, p.edge - p.tolerance - 2, p.y]]); await page.waitForSelector('#touchpad[data-edge-state="idle"]');
    await touch('touchEnd'); await stopped(a);
  });
  await check('四周边缘双向滑动生成二维转向，停下后恢复向外直行', async () => {
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const points = await beginSide(side);
      const vertical = side === 'top' || side === 'bottom';
      const tangent = vertical ? 'x' : 'y', normal = vertical ? 'y' : 'x';
      const index = vertical ? 0 : 1, direction = side === 'left' || side === 'top' ? -1 : 1;
      await touch('touchMove', [[1, ...points.outward]]);
      const before = moves(a).length;
      await touch('touchMove', [[1, ...points.along]]);
      await waitFor(() => moves(a).slice(before).some(command => command[normal] * direction > 0 && command[tangent] > 0));
      const reverse = [...points.along]; reverse[index] -= 18;
      const beforeReverse = moves(a).length;
      await touch('touchMove', [[1, ...reverse]]);
      await waitFor(() => moves(a).slice(beforeReverse).some(command => command[normal] * direction > 0 && command[tangent] < 0));

      const bounce = [...points.bounce]; bounce[index] = reverse[index];
      await touch('touchMove', [[1, ...bounce]]);
      assert.equal(await page.locator('#touchpad').getAttribute('data-edge-state'), 'active', side);
      await pause(130);
      const beforeHold = moves(a).length;
      await waitFor(() => moves(a).length > beforeHold + 3);
      assert.ok(moves(a).slice(beforeHold).every(command => command[normal] * direction > 0 && command[tangent] === 0), side);
      await touch('touchMove', [[1, ...points.stop]]); await page.waitForSelector('#touchpad[data-edge-state="idle"]');
      await touch('touchEnd'); await stopped(a);
    }
  });
  await check('横竖屏沿边匀速滑动产生明显转向，合成速度保持稳定', async () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await settleViewport(viewport);
      const point = await begin(); await pause(550);
      const beforeStraight = moves(a).length, started = performance.now();
      await pause(200);
      const straightDuration = performance.now() - started;
      const straight = moves(a).slice(beforeStraight);
      const straightSpeed = straight.reduce((sum, command) => sum + Math.hypot(command.x, command.y), 0) * 1000 / straightDuration;

      let beforeTurn = moves(a).length, turnStarted = performance.now();
      for (let step = 1; step <= 18; step++) {
        await pause(16); await touch('touchMove', [[1, point.edge, point.y + step * 3]]);
        if (step === 5) { beforeTurn = moves(a).length; turnStarted = performance.now(); }
      }
      const duration = performance.now() - turnStarted;
      const turn = moves(a).slice(beforeTurn);
      const x = turn.reduce((sum, command) => sum + command.x, 0), y = turn.reduce((sum, command) => sum + command.y, 0);
      const angle = Math.atan2(y, x) * 180 / Math.PI;
      const speed = turn.reduce((sum, command) => sum + Math.hypot(command.x, command.y), 0) * 1000 / duration;
      assert.ok(turn.length > 4 && turn.every(command => command.x > 0), JSON.stringify({ viewport, turn }));
      assert.ok(angle >= 18 && angle <= 55, JSON.stringify({ viewport, angle }));
      assert.ok(Math.abs(speed - straightSpeed) / straightSpeed < 0.2, JSON.stringify({ viewport, speed, straightSpeed }));
      await pause(130); const beforeHold = moves(a).length; await pause(100);
      assert.ok(moves(a).slice(beforeHold).every(command => command.x > 0 && command.y === 0));
      await touch('touchEnd'); await stopped(a);
    }
    await settleViewport({ width: 390, height: 844 });
  });
  await check('单指上下左右滚动均支持持续操作并在明确向内回移时停止', async () => {
    await page.click('#settings-open'); await page.selectOption('[name=verticalScroll]', 'both'); await page.selectOption('[name=horizontal]', 'scroll'); await closeDialog('settings-dialog');
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const points = await beginSide(side, true);
      const before = a.bridge.events.filter(event => event.op === 'scroll').length;
      for (const point of [points.outward, points.along, points.bounce]) {
        await touch('touchMove', [[1, ...point]]);
        assert.equal(await page.locator('#touchpad').getAttribute('data-edge-state'), 'active', side);
      }
      await waitFor(() => a.bridge.events.filter(event => event.op === 'scroll').length > before + 2);
      await touch('touchMove', [[1, ...points.stop]]); await page.waitForSelector('#touchpad[data-edge-state="idle"]');
      await touch('touchEnd');
      await pause(80); const count = a.bridge.events.filter(event => event.op === 'scroll').length;
      await pause(250); assert.equal(a.bridge.events.filter(event => event.op === 'scroll').length, count, side);
    }
    await page.click('#settings-open'); await page.selectOption('[name=verticalScroll]', 'doubleTap'); await page.selectOption('[name=horizontal]', 'navigate'); await closeDialog('settings-dialog');
  });
  await check('慢速滑向边缘时等待阶段回摆四像素仍可激活', async () => {
    const rect = await page.locator('#touchpad').boundingBox();
    const band = Math.min(rect.width, rect.height) * 0.1;
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2), target = Math.round(rect.x + rect.width - band + 2);
    await touch('touchStart', [[1, x, y]]);
    for (let i = 1; i <= 5; i++) {
      await touch('touchMove', [[1, Math.round(x + (target - x) * i / 5), y]]);
      await pause(100);
    }
    await page.waitForSelector('#touchpad[data-edge-state="waiting"]');
    await touch('touchMove', [[1, target - 4, y]]);
    assert.equal(await page.locator('#touchpad').getAttribute('data-edge-state'), 'waiting');
    await page.waitForSelector('#touchpad[data-edge-state="active"]');
    await touch('touchEnd'); await stopped(a);
  });
  await check('第二根手指、触摸取消和屏幕旋转都停止持续移动', async () => {
    const p = await begin(); await touch('touchStart', [[1, p.edge, p.y], [2, p.edge - 40, p.y]]); await stopped(a); await touch('touchEnd');
    await begin(); await touch('touchCancel'); await stopped(a);
    await begin(); await settleViewport({ width: 844, height: 390 }); await stopped(a); await touch('touchEnd');
    await settleViewport({ width: 390, height: 844 });
  });
  await check('越出触控板和丢失指针捕获都会停止持续移动', async () => {
    const p = await begin();
    const rect = await page.locator('#touchpad').boundingBox();
    await touch('touchMove', [[1, Math.ceil(rect.x + rect.width + 1), p.y]]);
    await page.waitForSelector('#touchpad[data-edge-state="idle"]'); await touch('touchEnd'); await stopped(a);

    await page.locator('#touchpad').evaluate(node => {
      node.addEventListener('gotpointercapture', event => { node.dataset.testPointerId = String(event.pointerId); }, { once: true });
    });
    const captured = await begin();
    await page.locator('#touchpad').evaluate(node => {
      const pointerId = Number(node.dataset.testPointerId);
      if (!Number.isInteger(pointerId) || !node.hasPointerCapture(pointerId)) throw new Error('测试未取得有效指针捕获');
      node.releasePointerCapture(pointerId);
      node.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId, pointerType: 'touch', bubbles: true }));
    });
    await touch('touchMove', [[1, captured.edge, captured.y]]);
    await page.waitForSelector('#touchpad[data-edge-state="idle"]'); await touch('touchEnd'); await stopped(a);
  });
  await check('页面失去焦点和应用后台事件停止，返回前台不自动恢复旧手势', async () => {
    await begin(); await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await touch('touchEnd'); await stopped(a);
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForSelector('#touchpad.ready'); await stopped(a);
    await begin(); await page.evaluate(() => window.dispatchEvent(new Event('appbackground'))); await touch('touchEnd'); await stopped(a);
    await page.evaluate(() => window.dispatchEvent(new Event('appforeground'))); await page.waitForSelector('#touchpad.ready'); await stopped(a);
  });
  await check('切换电脑清理持续移动，新电脑不接收旧操作', async () => {
    await begin(); const before = moves(b).length;
    await page.click('#menu'); await page.locator('.device-select').filter({ hasText: b.info.name }).click(); await page.waitForSelector('#touchpad.ready');
    await touch('touchEnd'); await stopped(a); assert.equal(moves(b).length, before);
    await begin(); await touch('touchEnd'); await waitFor(() => moves(b).length > before);
  });
  await check('暂停与断开停止发送，恢复连接和刷新不会重放持续移动', async () => {
    await begin(); await b.api('/api/admin/allow', { allowed: false }); await page.waitForSelector('#touchpad:not(.ready)'); await touch('touchEnd'); await stopped(b);
    await b.api('/api/admin/allow', { allowed: true }); await page.waitForSelector('#touchpad.ready'); await stopped(b);
    await begin(); for (const session of b.service.sessions) session.ws.terminate();
    await page.waitForSelector('#touchpad:not(.ready)'); await touch('touchEnd'); await page.waitForSelector('#touchpad.ready', { timeout: 15000 }); await stopped(b);
    await page.reload(); await page.waitForSelector('#touchpad.ready'); await stopped(b);
    await page.click('#settings-open'); assert.equal(await page.isChecked('[name=edgeMove]'), true); await closeDialog('settings-dialog');
  });
  await page.locator('#toast').waitFor({ state: 'hidden', timeout: 8000 });
  await page.screenshot({ path: path.join(output, 'edge-layout-portrait.png') });
  await settleViewport({ width: 844, height: 390 }); await page.screenshot({ path: path.join(output, 'edge-layout-landscape.png') });
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'edge-browser-results.json'), JSON.stringify({ mode: '手机尺寸浏览器与两份本地模拟输入服务，未运行安卓系统', passed: results }, null, 2));
  console.log(`边缘移动交互测试通过，共 ${results.length} 项。`);
} finally { await browser?.close(); await a.service.close(); await b.service.close(); }
