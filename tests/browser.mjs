import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';
const output = path.resolve('test-results'); fs.mkdirSync(output, { recursive: true });
const a = await fixture({ name: '测试电脑 A' }), b = await fixture({ name: '测试电脑 B' });
let restarted, browser;
const results = [];
async function check(name, fn) { await fn(); results.push(name); console.log(`通过：${name}`); }
async function waitFor(fn) { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('浏览器测试等待条件超时'); }
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const errors = []; context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const adminContext = await browser.newContext();
  const adminA = await adminContext.newPage(); await adminA.goto(`${a.base}/admin#${a.service.adminToken}`); await adminA.waitForFunction(() => !document.querySelector('#toggle-allow').disabled);
  const adminB = await adminContext.newPage(); await adminB.goto(`${b.base}/admin#${b.service.adminToken}`); await adminB.waitForFunction(() => !document.querySelector('#toggle-allow').disabled);
  const page = await context.newPage(); await page.goto(a.base);
  await check('手机初始布局与本地二维码图片识别', async () => {
    assert.equal(await page.locator('#left-click,#right-click,.mouse-row').count(), 0);
    const pad = await page.locator('#touchpad').boundingBox(), toolbar = await page.locator('.toolbar').boundingBox();
    assert.ok(toolbar.y - (pad.y + pad.height) < 20); assert.ok(pad.height > 450);
    assert.equal(await page.title(), '轻触 · 局域网触控板'); await page.click('#menu'); await page.click('#add-device');
    const ticket = (await a.api('/api/admin/ticket', {})).body;
    await page.locator('#scan-file').setInputFiles({ name: 'pair.png', mimeType: 'image/png', buffer: Buffer.from(ticket.qr.split(',')[1], 'base64') });
    await page.waitForFunction(() => !document.querySelector('#pair-target').hidden);
    assert.equal(await page.inputValue('#pair-address'), a.base); assert.equal(await page.inputValue('#pair-code'), ticket.code);
  });
  await check('真实浏览器配对请求、电脑确认与允许输入', async () => {
    await page.click('#pair-submit'); await adminA.getByRole('button', { name: '允许配对', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('#pair-dialog').open);
    await adminA.click('#toggle-allow'); await page.waitForSelector('#touchpad.ready'); assert.equal(await page.textContent('#current-name'), '测试电脑 A');
  });
  const cdp = await context.newCDPSession(page);
  const box = await page.locator('#touchpad').boundingBox();
  const x = Math.round(box.x + box.width * 0.4), y = Math.round(box.y + box.height * 0.4);
  const touch = async (type, points) => { await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, px, py]) => ({ id, x: px, y: py, radiusX: 2, radiusY: 2, force: 1 })) }); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); };
  const setVerticalScroll = async value => {
    await page.click('#settings-open'); await page.selectOption('[name=verticalScroll]', value);
    await page.locator('#settings-dialog [data-close]').click();
    await page.waitForFunction(expected => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1'))?.verticalScroll === expected, value);
    await page.waitForFunction(() => !document.querySelector('#settings-dialog').open);
  };
  await check('触摸事件执行单击、双击、移动、右键、滚动与长按拖动', async () => {
    const before = a.bridge.events.length;
    const leftDowns = () => a.bridge.events.slice(before).filter(event => event.op === 'button' && event.button === 'left' && event.down).length;
    const rightDowns = () => a.bridge.events.slice(before).filter(event => event.op === 'button' && event.button === 'right' && event.down).length;
    await page.touchscreen.tap(x, y); await waitFor(() => leftDowns() === 1);
    await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y); await waitFor(() => leftDowns() === 3);
    await touch('touchStart', [[1, x, y]]); await touch('touchMove', [[1, x + 25, y + 8]]); await touch('touchEnd', []);
    await touch('touchStart', [[1, x, y], [2, x + 40, y]]); await touch('touchEnd', []); await waitFor(() => rightDowns() === 1);
    await touch('touchStart', [[1, x, y]]); await touch('touchEnd', []);
    await touch('touchStart', [[1, x, y]]); await touch('touchMove', [[1, x, y + 45]]); await touch('touchEnd', []);
    await touch('touchStart', [[1, x, y]]); await new Promise(resolve => setTimeout(resolve, 530)); await touch('touchMove', [[1, x + 30, y + 10]]); await touch('touchEnd', []);
    await waitFor(() => a.bridge.events.slice(before).some(e => e.op === 'move') && a.bridge.events.slice(before).some(e => e.op === 'scroll'));
    await waitFor(() => leftDowns() === 4);
    const events = a.bridge.events.slice(before); assert.ok(events.some(e => e.op === 'move')); assert.ok(events.some(e => e.op === 'scroll')); assert.equal(leftDowns(), 4); assert.equal(rightDowns(), 1);
  });
  await check('both模式下双指纵向滑动仅发送滚动', async () => {
    await setVerticalScroll('both');
    try {
      const before = a.bridge.events.length;
      await touch('touchStart', [[1, x, y], [2, x + 40, y]]);
      await touch('touchMove', [[1, x, y + 45], [2, x + 40, y + 45]]); await touch('touchEnd', []);
      await waitFor(() => a.bridge.events.slice(before).some(event => event.op === 'scroll'));
      const events = a.bridge.events.slice(before);
      assert.ok(events.some(event => event.op === 'scroll' && event.x === 0 && event.y > 0));
      assert.equal(events.filter(event => event.op === 'button').length, 0);
    } finally { await setVerticalScroll('doubleTap'); }
  });
  await check('双指张开和捏合仅发送缩放，不混入右键、滚动或导航', async () => {
    for (const expand of [true, false]) {
      const before = a.bridge.events.length, half = expand ? 22 : 65, after = expand ? 65 : 22;
      await touch('touchStart', [[1, x - half, y], [2, x + half, y]]);
      await touch('touchMove', [[1, x - after, y], [2, x + after, y]]); await touch('touchEnd', []);
      await waitFor(() => a.bridge.events.slice(before).some(e => e.op === 'scroll'));
      const events = a.bridge.events.slice(before); assert.ok(events.every(e => e.op === 'key' && e.code === 17 || e.op === 'scroll' && e.x === 0 && (expand ? e.y > 0 : e.y < 0)));
      assert.equal(events.at(-1).down, false);
    }
  });
  await check('组合输入、中文与补充字符、换行、连续发送、功能键与修饰键', async () => {
    await page.click('#keyboard-open'); await page.fill('#text-input', '中文 English 123，。😀\n第二行'); await page.click('#send-text'); await waitFor(() => a.bridge.events.some(e => e.op === 'text' && e.text === '中文 English 123，。😀\n第二行')); await page.waitForFunction(() => !document.querySelector('#text-input').value);
    await page.check('#continuous'); const before = a.bridge.events.filter(e => e.op === 'text').length;
    await page.locator('#text-input').dispatchEvent('compositionstart'); await page.fill('#text-input', '组合输入'); await new Promise(resolve => setTimeout(resolve, 700)); assert.equal(a.bridge.events.filter(e => e.op === 'text').length, before);
    await page.locator('#text-input').dispatchEvent('compositionend'); await waitFor(() => a.bridge.events.filter(e => e.op === 'text').length === before + 1); await page.uncheck('#continuous');
    await page.click('[data-modifier=Control]'); await page.waitForFunction(() => document.querySelector('[data-modifier=Control]').getAttribute('aria-pressed') === 'true'); await page.click('#keyboard-release'); await page.waitForFunction(() => document.querySelector('[data-modifier=Control]').getAttribute('aria-pressed') === 'false');
    await page.waitForSelector('#touchpad.ready'); await page.click('[data-key=Enter]'); await page.click('[data-shortcut=copy]'); assert.ok(a.bridge.events.some(e => e.op === 'key' && e.code === 13));
    await page.fill('#text-input', '留给 A 的草稿'); await page.locator('#keyboard-dialog [data-close]').click();
  });
  await check('连续模式空草稿退格与 Delete，不影响草稿和输入法选字', async () => {
    await page.click('#keyboard-open'); await page.fill('#text-input', ''); await page.check('#continuous'); await page.locator('#text-input').focus();
    let count = a.bridge.events.filter(e => e.op === 'key' && e.code === 8 && e.down).length;
    await page.locator('#text-input').press('Backspace'); await waitFor(() => a.bridge.events.filter(e => e.op === 'key' && e.code === 8 && e.down).length === count + 1);
    const deletes = a.bridge.events.filter(e => e.op === 'key' && e.code === 46 && e.down).length;
    await page.locator('#text-input').press('Delete'); await waitFor(() => a.bridge.events.filter(e => e.op === 'key' && e.code === 46 && e.down).length === deletes + 1);
    count++;
    await page.locator('#text-input').evaluate(element => element.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', isComposing: false, bubbles: true, cancelable: true })));
    await waitFor(() => a.bridge.events.filter(e => e.op === 'key' && e.code === 8 && e.down).length === count + 1); count++;
    await page.locator('#text-input').dispatchEvent('compositionstart');
    await page.locator('#text-input').evaluate(element => element.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', isComposing: true, bubbles: true, cancelable: true })));
    await page.locator('#text-input').dispatchEvent('compositionend'); await page.uncheck('#continuous');
    await page.fill('#text-input', '草稿'); await page.locator('#text-input').press('Backspace'); assert.equal(await page.inputValue('#text-input'), '草');
    assert.equal(a.bridge.events.filter(e => e.op === 'key' && e.code === 8 && e.down).length, count);
    await page.fill('#text-input', '留给 A 的草稿'); await page.locator('#keyboard-dialog [data-close]').click();
  });
  await check('添加第二台电脑保留第一台连接，输入隔离与侧边栏切换', async () => {
    await page.click('#menu'); await page.click('#add-device'); const ticket = (await b.api('/api/admin/ticket', {})).body;
    await page.fill('#pair-address', b.base); await page.fill('#pair-code', ticket.code); await page.click('#pair-submit'); await adminB.getByRole('button', { name: '允许配对', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('#pair-dialog').open); await adminB.click('#toggle-allow'); await page.waitForSelector('#touchpad.ready');
    assert.equal([...a.service.sessions].filter(s => s.authenticated).length, 1); assert.equal([...b.service.sessions].filter(s => s.authenticated).length, 1);
    await page.click('#keyboard-open'); assert.equal(await page.inputValue('#text-input'), ''); await page.fill('#text-input', '仅发送到 B'); await page.click('#send-text'); await waitFor(() => b.bridge.events.some(e => e.op === 'text' && e.text === '仅发送到 B')); assert.ok(!a.bridge.events.some(e => e.text === '仅发送到 B'));
    await page.locator('#keyboard-dialog [data-close]').click(); await page.click('#menu'); assert.equal(await page.locator('.device-card').count(), 2); await page.locator('.device-select').filter({ hasText: '测试电脑 A' }).click(); await page.waitForSelector('#touchpad.ready'); await page.click('#keyboard-open'); assert.equal(await page.inputValue('#text-input'), '留给 A 的草稿'); await page.locator('#keyboard-dialog [data-close]').click();
  });
  await check('横竖屏、虚拟键盘高度变化与页面刷新保留两台设备', async () => {
    for (const viewport of [{ width: 844, height: 390 }, { width: 390, height: 450 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); const rect = await page.locator('#touchpad').boundingBox(); assert.ok(rect.height > 50); await page.click('#keyboard-open'); assert.ok(await page.locator('#text-input').isVisible()); await page.locator('#keyboard-dialog [data-close]').click();
    }
    await page.locator('#toast').waitFor({ state: 'hidden', timeout: 8000 });
    await page.screenshot({ path: path.join(output, 'phone-portrait.png') });
    await page.reload(); await page.waitForSelector('#touchpad.ready'); await page.click('#menu'); assert.equal(await page.locator('.device-card').count(), 2); await page.locator('.device-select').filter({ hasText: '测试电脑 B' }).click(); await page.waitForSelector('#touchpad.ready');
  });
  await check('服务重启自动重连、不重放文字、撤销后立即失去权限', async () => {
    await page.click('#keyboard-open'); await page.fill('#text-input', '断线保留文字'); await b.service.close(); await waitFor(() => page.textContent('#connection-status').then(text => text === '离线'));
    assert.equal(await page.inputValue('#text-input'), '断线保留文字');
    restarted = await fixture({ dataDir: b.dataDir, port: b.info.port }); await restarted.api('/api/admin/allow', { allowed: true }); await page.waitForSelector('#touchpad.ready', { timeout: 15000 }); assert.ok(!restarted.bridge.events.some(e => e.op === 'text'));
    const clients = (await restarted.api('/api/admin/status')).body.clients; await restarted.api('/api/admin/revoke', { id: clients[0].id }); await page.waitForFunction(() => document.querySelector('#connection-status').textContent === '授权失效'); assert.equal(await page.inputValue('#text-input'), '断线保留文字');
  });
  await check('撤销后显示新的二维码和配对请求，再次配对恢复控制', async () => {
    const manager = await adminContext.newPage(); await manager.goto(`${restarted.base}/admin#${restarted.service.adminToken}`);
    await manager.waitForFunction(() => /^[A-F0-9 ]{14}$/.test(document.querySelector('#admin-code').textContent));
    const code = (await manager.textContent('#admin-code')).replaceAll(' ', '');
    await page.locator('#keyboard-dialog [data-close]').click(); await page.click('#menu');
    await page.locator('.device-card').filter({ hasText: '测试电脑 B' }).getByRole('button', { name: '重新配对', exact: true }).click();
    await page.fill('#pair-code', code); await page.click('#pair-submit');
    await manager.getByRole('button', { name: '允许配对', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('#pair-dialog').open); await page.waitForSelector('#touchpad.ready');
    await waitFor(async () => (await manager.textContent('#admin-code')).replaceAll(' ', '') !== code);
    assert.equal(await page.textContent('#connection-status'), '正在控制');
    await page.click('#menu'); assert.equal(await page.locator('.device-card').count(), 2); await page.locator('#devices-dialog [data-close]').click();
  });
  await check('电脑管理端口设置和手机修改地址保留配对', async () => {
    await adminA.fill('#listen-port', '18765'); await adminA.locator('#port-form button').click();
    await waitFor(() => adminA.textContent('#port-status').then(text => text.includes('重启后使用端口 18765')));
    await page.click('#menu'); await page.locator('.device-card').filter({ hasText: '测试电脑 B' }).getByRole('button', { name: '编辑名称与地址' }).click();
    await page.fill('#edit-device-address', restarted.base.replace('127.0.0.1', 'localhost')); await page.locator('#edit-device-form button').click();
    await page.waitForFunction(() => !document.querySelector('#edit-device-dialog').open); await page.waitForSelector('#touchpad.ready');
    assert.equal((await restarted.api('/api/admin/status')).body.clients.length, 1);
  });
  assert.deepEqual(errors, []); console.log(`浏览器交互测试全部通过，共 ${results.length} 项。`);
  fs.writeFileSync(path.join(output, 'browser-results.json'), JSON.stringify({ browser: await browser.version(), passed: results }, null, 2));
} finally { await browser?.close(); await a.service.close(); await b.service.close(); await restarted?.service.close(); }
