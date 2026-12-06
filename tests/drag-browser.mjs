import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';

const a = await fixture({ name: '拖拽测试 A' }), b = await fixture({ name: '拖拽测试 B' });
const results = [], errors = [];
let browser, context, page, cdp;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const moves = f => f.bridge.events.filter(event => event.op === 'move');
const held = f => [...f.service.sessions].some(session => session.held.has('button:left'));
async function waitFor(condition) {
  for (let index = 0; index < 120; index++) { if (await condition()) return; await pause(50); }
  throw new Error('等待拖拽交互结果超时。');
}
async function check(name, action) { await action(); results.push(name); console.log(`通过：${name}`); }
async function touch(type, points = []) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y, radiusX: 2, radiusY: 2, force: 1 })) });
}
async function closeDialog(id) {
  await page.locator(`#${id} [data-close]`).click();
  await page.waitForFunction(id => !document.getElementById(id).open, id);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function configure(values) {
  await page.click('#settings-open');
  for (const [name, checked] of Object.entries(values)) await page.locator(`[name="${name}"]`).setChecked(checked);
  await closeDialog('settings-dialog');
}
async function stopped(f) {
  await pause(80); const count = moves(f).length;
  await pause(160); assert.equal(moves(f).length, count);
}
async function beginDrag(f = a, side = null) {
  await page.waitForSelector('#touchpad.ready');
  await page.waitForFunction(name => document.getElementById('current-name').textContent === name, f.info.name);
  const rect = await page.locator('#touchpad').boundingBox();
  const center = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
  await touch('touchStart', [[1, center.x, center.y]]);
  await waitFor(() => held(f)).catch(async error => {
    const state = await page.evaluate(() => ({
      selected: document.getElementById('current-name').textContent,
      status: document.getElementById('connection-status').textContent,
      touched: document.getElementById('touchpad').classList.contains('touched'),
      edge: document.getElementById('touchpad').dataset.edgeState,
      dialogs: [...document.querySelectorAll('dialog[open]')].map(dialog => dialog.id)
    }));
    throw new Error(`拖拽未按下左键：${JSON.stringify(state)}`, { cause: error });
  });
  const point = { ...center };
  if (side === 'left') point.x = Math.round(rect.x + 10);
  if (side === 'right') point.x = Math.round(rect.x + rect.width - 10);
  if (side === 'top') point.y = Math.round(rect.y + 10);
  if (side === 'bottom') point.y = Math.round(rect.y + rect.height - 10);
  if (side) {
    await touch('touchMove', [[1, point.x, point.y]]);
    await page.waitForSelector('#touchpad[data-edge-state="active"]');
    const before = moves(f).length;
    await waitFor(() => moves(f).length > before + 2);
    assert.ok(held(f));
  }
  return { center, point, rect };
}
async function release(f = a) {
  await touch('touchEnd'); await waitFor(() => !held(f)); await stopped(f);
}
async function viewport(value) {
  await page.setViewportSize(value);
  await page.waitForFunction(() => document.body.classList.contains('landscape') === (innerWidth > innerHeight));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

try {
  const ca = await a.pair(a.base), cb = await b.pair(a.base);
  await a.api('/api/admin/allow', { allowed: true }); await b.api('/api/admin/allow', { allowed: true });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addInitScript(({ devices, selected }) => {
    if (!localStorage.getItem('lan-touchpad.devices.v1')) {
      localStorage.setItem('lan-touchpad.devices.v1', JSON.stringify(devices));
      localStorage.setItem('lan-touchpad.selected.v1', JSON.stringify(selected));
      localStorage.setItem('lan-touchpad.settings.v1', JSON.stringify({ edgeMove: true, pointerAcceleration: true }));
    }
  }, {
    devices: [a, b].map((f, index) => ({ id: f.info.id, name: f.info.name, address: f.base, clientId: [ca, cb][index].clientId, token: [ca, cb][index].token })),
    selected: a.info.id
  });
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(a.base); await page.waitForSelector('#touchpad.ready');
  cdp = await context.newCDPSession(page);

  await check('相同拖拽距离快滑加速，关闭加速后固定倍率且左键成对释放', async () => {
    await configure({ edgeMove: false });
    async function swipe(interval) {
      const before = a.bridge.events.length;
      const { center } = await beginDrag();
      for (let index = 1; index <= 8; index++) {
        await pause(interval); await touch('touchMove', [[1, center.x + index * 10, center.y]]);
      }
      await release();
      const events = a.bridge.events.slice(before);
      assert.deepEqual(events.filter(event => event.op === 'button').map(event => event.down), [true, false]);
      assert.ok(events.every(event => ['button', 'move'].includes(event.op)));
      return events.filter(event => event.op === 'move').reduce((sum, event) => sum + event.x, 0);
    }
    const slow = await swipe(110), fast = await swipe(8);
    assert.equal(slow, 112); assert.ok(fast > slow && fast <= slow * 2.5, JSON.stringify({ slow, fast }));
    await configure({ pointerAcceleration: false }); assert.equal(await swipe(8), slow);
    await configure({ edgeMove: true, pointerAcceleration: true });
  });

  await check('横竖屏拖拽四周边缘均持续移动，沿边双向转向时保持左键', async () => {
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await viewport(size);
      for (const side of ['left', 'right', 'top', 'bottom']) {
        const before = a.bridge.events.length, { point } = await beginDrag(a, side);
        const tangent = side === 'left' || side === 'right' ? 'y' : 'x', normal = tangent === 'x' ? 'y' : 'x';
        const sign = side === 'left' || side === 'top' ? -1 : 1;
        for (const delta of [24, -32]) {
          const start = moves(a).length;
          for (let step = 0; step < 8; step++) {
            await pause(16); point[tangent] += delta / 8;
            await touch('touchMove', [[1, point.x, point.y]]);
          }
          await waitFor(() => moves(a).slice(start).some(event => event[normal] * sign > 0 && event[tangent] * Math.sign(delta) > 0));
          assert.ok(held(a));
        }
        await release();
        assert.deepEqual(a.bridge.events.slice(before).filter(event => event.op === 'button').map(event => event.down), [true, false]);
      }
    }
    await viewport({ width: 390, height: 844 });
  });

  await check('向内停止自动移动后继续拖拽，回到内侧后重新触发边缘移动', async () => {
    const { center, point } = await beginDrag(a, 'right');
    await touch('touchMove', [[1, point.x - 60, point.y]]);
    await page.waitForSelector('#touchpad[data-edge-state="idle"]'); await stopped(a); assert.ok(held(a));
    const before = moves(a).length;
    await touch('touchMove', [[1, center.x, center.y]]); await waitFor(() => moves(a).length > before);
    assert.ok(held(a));
    await touch('touchMove', [[1, point.x, point.y]]); await page.waitForSelector('#touchpad[data-edge-state="active"]');
    await release();
  });

  await check('触摸取消和加入第二根手指停止边缘拖拽并释放左键', async () => {
    await beginDrag(a, 'right'); await touch('touchCancel'); await waitFor(() => !held(a)); await stopped(a);
    const { point } = await beginDrag(a, 'right');
    await touch('touchStart', [[1, point.x, point.y], [2, point.x - 40, point.y]]);
    await waitFor(() => !held(a)); await stopped(a); await touch('touchEnd');
  });

  await check('拖拽越出触控板停止自动移动，抬手释放左键', async () => {
    const { rect, point } = await beginDrag(a, 'right');
    await touch('touchMove', [[1, Math.ceil(rect.x + rect.width + 1), point.y]]);
    await page.waitForSelector('#touchpad[data-edge-state="idle"]'); await stopped(a); assert.ok(held(a));
    await release();
  });

  await check('旋转屏幕、失去焦点和进入后台结束拖拽，返回后不恢复旧移动', async () => {
    await beginDrag(a, 'right'); await viewport({ width: 844, height: 390 });
    await waitFor(() => !held(a)); await touch('touchEnd'); await stopped(a);
    await viewport({ width: 390, height: 844 });
    for (const name of ['blur', 'appbackground']) {
      await beginDrag(a, 'right'); await page.evaluate(name => window.dispatchEvent(new Event(name)), name);
      await waitFor(() => !held(a)); await touch('touchEnd'); await stopped(a);
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('appforeground')); });
      await page.waitForSelector('#touchpad.ready'); await stopped(a);
    }
  });

  await check('丢失指针捕获会停止拖拽并释放左键', async () => {
    await page.locator('#touchpad').evaluate(node => {
      node.addEventListener('gotpointercapture', event => { node.dataset.testPointerId = String(event.pointerId); }, { once: true });
    });
    const { point } = await beginDrag(a, 'right');
    await page.locator('#touchpad').evaluate(node => {
      const pointerId = Number(node.dataset.testPointerId);
      if (!Number.isInteger(pointerId) || !node.hasPointerCapture(pointerId)) throw new Error('测试未取得有效指针捕获。');
      node.releasePointerCapture(pointerId);
      node.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId, pointerType: 'touch', bubbles: true }));
    });
    await touch('touchMove', [[1, point.x, point.y]]);
    await waitFor(() => !held(a)); await touch('touchEnd'); await stopped(a);
  });

  await check('切换电脑释放旧目标的拖拽，不向新目标发送原手势', async () => {
    await beginDrag(a, 'right'); const before = moves(b).length;
    await page.click('#menu'); await page.locator('.device-select').filter({ hasText: b.info.name }).click();
    await page.waitForSelector('#touchpad.ready'); await waitFor(() => !held(a));
    await touch('touchEnd'); await stopped(a); await stopped(b); assert.equal(moves(b).length, before);
    await beginDrag(b, 'right'); await release(b);
  });

  await check('暂停和断线结束拖拽，恢复及重新连接不重放位移或按键', async () => {
    await beginDrag(b, 'right'); await b.api('/api/admin/allow', { allowed: false });
    await page.waitForSelector('#touchpad:not(.ready)'); await waitFor(() => !held(b));
    await touch('touchEnd'); await stopped(b);
    await b.api('/api/admin/allow', { allowed: true }); await page.waitForSelector('#touchpad.ready'); await stopped(b);
    await beginDrag(b, 'right');
    for (const session of b.service.sessions) session.ws.terminate();
    await waitFor(() => !held(b)); await touch('touchEnd');
    await page.waitForSelector('#touchpad.ready', { timeout: 16000 }); await stopped(b);
    assert.equal(held(b), false); await page.reload(); await page.waitForSelector('#touchpad.ready'); await stopped(b);
  });

  assert.deepEqual(errors, []);
  fs.mkdirSync(path.resolve('test-results'), { recursive: true });
  fs.writeFileSync(path.resolve('test-results/drag-browser-results.json'), JSON.stringify({ mode: 'Edge 真实触摸事件与两份本地模拟输入服务', passed: results }, null, 2));
  console.log(`拖拽交互测试通过，共 ${results.length} 项。`);
} finally { await browser?.close(); await a.service.close(); await b.service.close(); }
