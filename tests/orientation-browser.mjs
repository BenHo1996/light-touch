import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';
import { CLIENT_VERSION } from '../public/release.js';

const f = await fixture(), results = [], errors = [], calls = [];
let browser, state = {}, landscape = false;
async function check(name, run) { await run(); results.push(name); console.log(`通过：${name}`); }
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.exposeBinding('testOrientationNative', async ({ page }, raw) => {
    const request = JSON.parse(raw), { method, params } = request;
    let result;
    if (method === 'loadState') result = structuredClone(state);
    else if (method === 'saveState') { state = structuredClone(params.state); result = true; }
    else if (method === 'appInfo') result = { version: CLIENT_VERSION, screenOrientation: true, landscape };
    else if (method === 'setOrientation') {
      assert.ok(['auto', 'landscape', 'portrait'].includes(params.mode)); calls.push(params.mode);
      if (params.mode !== 'auto') landscape = params.mode === 'landscape';
      await page.setViewportSize(landscape ? { width: 844, height: 390 } : { width: 390, height: 844 });
      await page.evaluate(landscape => RemotePad.onmessage({ data: JSON.stringify({ event: 'orientation', landscape }) }), landscape);
      result = true;
    } else if (method === 'keyboardContext') result = true;
    else if (method === 'clipboardWatch') result = { available: false };
    else throw new Error(`未定义的测试原生方法：${method}`);
    await page.evaluate(value => RemotePad.onmessage({ data: JSON.stringify(value) }), { id: request.id, ok: true, result });
  });
  await context.addInitScript(() => { globalThis.RemotePad = { postMessage: value => { void globalThis.testOrientationNative(value); } }; });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(f.base);
  await page.waitForSelector('#orientation-settings:not([hidden])', { state: 'attached' });
  await page.waitForFunction(() => document.querySelector('#client-origin').textContent.includes('Keystore'));
  await check('安卓方向设置默认自动，原生方向事件与设置入口可用', async () => {
    await page.click('#settings-open');
    assert.equal(await page.inputValue('#screen-orientation'), 'auto');
    assert.equal(await page.locator('body.landscape').count(), 0); assert.ok(calls.includes('auto'));
  });
  await check('固定横屏调用原生接口，保存设置并使用左右工具栏', async () => {
    await page.selectOption('#screen-orientation', 'landscape');
    await page.waitForFunction(() => document.body.classList.contains('landscape') && !document.querySelector('#screen-orientation').disabled);
    assert.equal(state['lan-touchpad.orientation.v1'], 'landscape');
    const pad = await page.locator('#touchpad').boundingBox(), header = await page.locator('.topbar').boundingBox(), tools = await page.locator('.toolbar').boundingBox();
    const menu = await page.locator('#menu').boundingBox(), status = await page.locator('#connection-status').boundingBox();
    assert.ok(header.width <= 48); assert.ok(header.x + header.width <= pad.x); assert.ok(tools.x >= pad.x + pad.width); assert.ok(pad.height > 350);
    assert.equal(await page.locator('.current-heading').evaluate(element => getComputedStyle(element).display), 'none');
    assert.ok(menu.width >= 44 && menu.height >= 44); assert.ok(status.width <= 48 && status.height >= 14);
    assert.equal(await page.locator('#pad-title').textContent(), '把电脑，放在指尖');
  });
  await check('重新加载使用保存的横屏设置，不需要电脑连接', async () => {
    await page.reload();
    await page.waitForSelector('#orientation-settings:not([hidden])', { state: 'attached' });
    await page.waitForFunction(() => document.body.classList.contains('landscape'));
    await page.click('#settings-open'); assert.equal(await page.inputValue('#screen-orientation'), 'landscape');
    assert.equal(calls.at(-1), 'landscape');
  });
  await check('固定竖屏后键盘缩小视口仍保持竖屏布局，自动选项可恢复', async () => {
    await page.selectOption('#screen-orientation', 'portrait');
    await page.waitForFunction(() => !document.body.classList.contains('landscape') && !document.querySelector('#screen-orientation').disabled);
    assert.equal(state['lan-touchpad.orientation.v1'], 'portrait');
    await page.setViewportSize({ width: 390, height: 300 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('body.landscape').count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.selectOption('#screen-orientation', 'auto');
    await page.waitForFunction(() => !document.querySelector('#screen-orientation').disabled);
    assert.equal(state['lan-touchpad.orientation.v1'], 'auto');
  });
  assert.deepEqual(errors, []);
  fs.mkdirSync(path.resolve('test-results'), { recursive: true });
  fs.writeFileSync(path.resolve('test-results/orientation-browser-results.json'), JSON.stringify({ mode: 'Android 原生方向与存储消息模拟，未运行 Android 系统或物理旋转', passed: results }, null, 2));
} finally { await browser?.close(); await f.service.close(); }
