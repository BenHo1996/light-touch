import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';

const f = await fixture({ name: 'Otaku' }), results = [], measurements = [], errors = [];
const output = path.resolve('test-results');
fs.mkdirSync(output, { recursive: true });
let browser;
async function check(name, run) { await run(); results.push(name); console.log(`通过：${name}`); }
async function settle(page, viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(() => document.body.classList.contains('landscape') === (innerWidth > innerHeight));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function close(page, id) {
  await page.locator(`#${id} [data-close]`).click();
  await page.waitForFunction(id => !document.getElementById(id).open, id);
}
try {
  const credentials = await f.pair();
  await f.api('/api/admin/allow', { allowed: true });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await context.addInitScript(device => {
    if (!localStorage.getItem('lan-touchpad.devices.v1')) localStorage.setItem('lan-touchpad.devices.v1', JSON.stringify([device]));
  }, { id: f.info.id, name: f.info.name, address: f.base, clientId: credentials.clientId, token: credentials.token });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(f.base); await page.waitForSelector('#touchpad.ready');
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 667, height: 320 }, { width: 1280, height: 800 }]) {
    await check(`${viewport.width}×${viewport.height} 触控板与工具栏无重叠或溢出`, async () => {
      await settle(page, viewport);
      const header = await page.locator('.topbar').boundingBox(), pad = await page.locator('#touchpad').boundingBox(), tools = await page.locator('.toolbar').boundingBox();
      const menu = await page.locator('#menu').boundingBox(), status = await page.locator('#connection-status').boundingBox();
      assert.ok(menu.width >= 44 && menu.height >= 44);
      assert.equal(await page.textContent('#pad-title'), 'Otaku');
      assert.equal(await page.textContent('#connection-status'), '正在控制');
      assert.ok(status.width > 0 && status.height > 0);
      assert.ok(await page.locator('.toolbar button').evaluateAll(nodes => nodes.every(node => {
        const rect = node.getBoundingClientRect(); return rect.width >= 44 && rect.height >= 44;
      })));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight));
      if (viewport.width > viewport.height) {
        assert.equal(header.width, 48); assert.equal(tools.width, 76);
        assert.ok(header.x + header.width <= pad.x && pad.x + pad.width <= tools.x);
        assert.ok(pad.height >= viewport.height - 12);
        assert.ok(pad.width >= viewport.width - 150);
        assert.equal(await page.locator('.current-heading').isVisible(), false);
        assert.ok(await page.locator('#connection-status').evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 10));
      } else {
        assert.ok(header.y + header.height <= pad.y && pad.y + pad.height <= tools.y);
        assert.equal(await page.locator('.current-heading').isVisible(), true);
      }
      measurements.push({ viewport, header, pad, tools, menu, status });
      if (viewport.width === 844 || viewport.width === 390) await page.screenshot({ path: path.join(output, viewport.width === 844 ? 'compact-landscape.png' : 'compact-portrait.png') });
    });
  }
  await check('长电脑名称及暂停、离线状态保持在可用范围内', async () => {
    await settle(page, { width: 667, height: 320 });
    await page.click('#menu');
    await page.getByRole('button', { name: '编辑名称与地址', exact: true }).click();
    const alias = '我的家庭电脑与影音工作站'.repeat(4);
    await page.fill('#edit-device-name', alias);
    await page.locator('#edit-device-form button[type=submit]').click();
    await page.waitForSelector('#touchpad.ready');
    assert.equal(await page.textContent('#pad-title'), alias);
    assert.ok(await page.locator('#pad-title').evaluate(node => {
      const title = node.getBoundingClientRect(), pad = document.getElementById('touchpad').getBoundingClientRect();
      return title.x >= pad.x && title.right <= pad.right && title.y >= pad.y && title.bottom <= pad.bottom;
    }));
    await f.api('/api/admin/allow', { allowed: false });
    await page.waitForSelector('#connection-status.paused');
    assert.match(await page.textContent('#connection-status'), /已暂停/);
    assert.ok(await page.locator('#connection-status').evaluate(node => node.scrollWidth <= node.clientWidth));
    await f.api('/api/admin/allow', { allowed: true }); await page.waitForSelector('#touchpad.ready');
    await page.click('#menu'); await page.getByRole('button', { name: '断开', exact: true }).click();
    await close(page, 'devices-dialog');
    assert.equal(await page.textContent('#connection-status'), '离线');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click('#menu');
    await page.getByRole('button', { name: '编辑名称与地址', exact: true }).click();
    await page.fill('#edit-device-name', 'Otaku'); await page.locator('#edit-device-form button[type=submit]').click();
    await page.waitForSelector('#touchpad.ready');
  });
  await check('设置页只保留控件和状态，离线使用说明支持目录与返回', async () => {
    await settle(page, { width: 390, height: 844 });
    await page.click('#settings-open');
    assert.equal(await page.locator('#settings-dialog p:not([role=status]):not(#scroll-speed-help)').count(), 0);
    assert.match(await page.textContent('#scroll-speed-help'), /双指滑动、双击后拖拽滚动和边缘持续滚动共用此速度/);
    await page.click('#help-open'); await page.waitForSelector('#help-dialog[open]');
    assert.equal(await page.locator('#settings-dialog').isVisible(), false);
    assert.equal(await page.locator('#help-dialog section').count(), 8);
    await page.getByRole('link', { name: '媒体与视频', exact: true }).click();
    await page.waitForFunction(() => {
      const target = document.getElementById('help-media').getBoundingClientRect(), dialog = document.getElementById('help-dialog').getBoundingClientRect();
      return target.top >= dialog.top && target.top <= dialog.top + 100;
    });
    assert.match(await page.textContent('#help-media'), /F 键/);
    await page.screenshot({ path: path.join(output, 'offline-help.png') });
    await close(page, 'help-dialog'); await page.waitForSelector('#settings-dialog[open]');
    await close(page, 'settings-dialog');
  });
  await check('媒体与四个视频按钮使用统一网格，紧凑横竖屏均可完整操作', async () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 667, height: 320 }]) {
      await settle(page, viewport); await page.click('#media-open');
      assert.equal(await page.locator('#media-dialog .media-controls').count(), 1);
      assert.equal(await page.locator('#media-dialog .media-controls > button').count(), 11);
      assert.equal(await page.locator('#media-dialog .media-controls > [data-media]').count(), 7);
      assert.equal(await page.locator('#media-dialog .media-controls > [data-video-key]').count(), 4);
      assert.deepEqual(await page.locator('#media-dialog [data-video-key]').evaluateAll(nodes => nodes.map(node => node.dataset.videoKey)), ['ArrowLeft', 'Space', 'ArrowRight', 'f']);
      assert.equal(await page.locator('#media-dialog p:not([role=status])').count(), 0);
      const controls = await page.locator('.media-controls').boundingBox(), status = await page.locator('#video-status').boundingBox();
      assert.equal(await page.locator('#video-confirmed,#video-focus,#media-position,.media-focus').count(), 0);
      assert.ok(await page.locator('.media-controls').evaluate(node => getComputedStyle(node).display === 'grid'));
      assert.ok(controls.y + controls.height <= status.y);
      assert.ok(await page.locator('#media-dialog button').evaluateAll(nodes => nodes.every(node => {
        const rect = node.getBoundingClientRect();
        return rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
      })));
      assert.ok(await page.locator('.media-controls').evaluate(node => {
        const bounds = node.getBoundingClientRect(), rects = [...node.children].map(button => button.getBoundingClientRect());
        return rects.every(rect => rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom) &&
          rects.every((rect, index) => rects.slice(index + 1).every(other => rect.right <= other.left || other.right <= rect.left || rect.bottom <= other.top || other.bottom <= rect.top));
      }));
      assert.ok(await page.locator('#media-dialog').evaluate(node => node.scrollHeight <= node.clientHeight + 1));
      measurements.push({ mediaViewport: viewport, controls, status });
      if (viewport.width === 390) await page.screenshot({ path: path.join(output, 'compact-media.png') });
      await close(page, 'media-dialog');
    }
  });
  await check('键盘缩小可见区域后文字输入区与关闭按钮仍可使用', async () => {
    await settle(page, { width: 390, height: 844 }); await page.click('#keyboard-open');
    await page.fill('#text-input', '横竖屏草稿');
    await settle(page, { width: 390, height: 300 });
    await page.locator('#text-input').scrollIntoViewIfNeeded();
    assert.ok(await page.locator('#text-input').isVisible());
    assert.equal(await page.inputValue('#text-input'), '横竖屏草稿');
    await close(page, 'keyboard-dialog');
    await settle(page, { width: 390, height: 844 });
  });
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'compact-layout-results.json'), JSON.stringify({ mode: 'Edge 独立手机尺寸会话与模拟输入服务；未运行 Android 系统', passed: results, measurements }, null, 2));
  console.log(`紧凑布局与说明交互测试通过，共 ${results.length} 项。`);
} finally { await browser?.close(); await f.service.close(); }
