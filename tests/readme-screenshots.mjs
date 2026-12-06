import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'docs', 'images');
const f = await fixture({ name: '客厅电脑' });
const errors = [];
let browser;
fs.mkdirSync(output, { recursive: true });

async function settled(page) {
  await page.waitForSelector('#touchpad.ready');
  await page.waitForFunction(() => document.getElementById('toast').hidden);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.textContent('#connection-status'), '正在控制');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight), false);
}

async function capture(page, name) {
  await settled(page);
  await page.screenshot({ path: path.join(output, name), animations: 'disabled' });
  console.log(`已生成：docs/images/${name}，${page.viewportSize().width} × ${page.viewportSize().height}`);
}

async function close(page, id) {
  await page.locator(`#${id} [data-close]`).click();
  await page.waitForFunction(id => !document.getElementById(id).open, id);
}

try {
  const credentials = await f.pair();
  await f.api('/api/admin/allow', { allowed: true });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  await context.addInitScript(device => {
    localStorage.setItem('lan-touchpad.devices.v1', JSON.stringify([device]));
  }, { id: f.info.id, name: f.info.name, address: f.base, clientId: credentials.clientId, token: credentials.token });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${new URL(response.url()).pathname}`); });
  await page.goto(f.base);
  await page.waitForFunction(() => {
    const icon = document.querySelector('img.pad-symbol');
    return icon?.complete && icon.naturalWidth > 0;
  });
  await capture(page, 'phone-touchpad.png');

  await page.click('#keyboard-open');
  await page.waitForSelector('#keyboard-dialog[open]');
  await page.fill('#text-input', '你好，LightTouch！');
  await page.locator('#keyboard-dialog h2').click();
  await capture(page, 'phone-keyboard.png');
  await close(page, 'keyboard-dialog');

  await page.click('#media-open');
  await page.waitForSelector('#media-dialog[open]');
  await page.waitForFunction(() => document.getElementById('media-status').textContent.includes('50%'));
  await capture(page, 'phone-media.png');
  await close(page, 'media-dialog');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForFunction(() => document.body.classList.contains('landscape'));
  await capture(page, 'touchpad-landscape.png');
  assert.deepEqual(errors, []);
  assert.ok(f.bridge.simulated);
  assert.ok(f.bridge.events.every(event => !['move', 'button', 'text', 'key', 'media', 'audioMute', 'videoKey'].includes(event.op)));
  console.log('通过：4 张截图，页面与资源加载正常，无页面溢出，未发送系统输入。');
} finally {
  await browser?.close();
  await f.service.close();
}
