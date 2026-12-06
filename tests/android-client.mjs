import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocket } from 'ws';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';
import { CLIENT_VERSION } from '../public/release.js';

const origin = 'https://appassets.androidplatform.net';
const lan = Object.values(os.networkInterfaces()).flat().find(item => item?.family === 'IPv4' && !item.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address))?.address || '127.0.0.1';
const options = { host: '0.0.0.0', addresses: [lan, '127.0.0.1'] };
let a = await fixture({ ...options, name: '安卓测试 A' }), b = await fixture({ ...options, name: '安卓测试 B' });
let browser, page, state = {}, scanResult, keyboardContext;
let legacyServicePort = '';
const phoneClipboard = { text: '手机原有文本', revision: 1, context: '', enabled: false, writes: 0 };
async function phoneCopy(text, notify = true) {
  phoneClipboard.text = text; phoneClipboard.revision++;
  if (notify && phoneClipboard.enabled) await deliver({ event: 'clipboard', available: true, context: phoneClipboard.context, revision: phoneClipboard.revision, text });
}
const sockets = new Map(), results = [], errors = [], haptics = [];
const output = path.resolve('test-results'); fs.mkdirSync(output, { recursive: true });
async function waitFor(condition) { for (let i = 0; i < 160; i++) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 100)); } throw new Error('安卓桥接模拟交互等待超时'); }
async function settleViewport(viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(expected => document.body.classList.contains('landscape') === (innerWidth > innerHeight), viewport);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function check(name, action) { await action(); results.push(name); console.log(`通过：${name}`); }
async function sharing(f) { await waitFor(async () => phoneClipboard.enabled && f.bridge.clipboardWatching && (await page.textContent('#clipboard-status')).startsWith('正在与当前电脑共享')); }
async function closeDialog(id) {
  const dialog = page.locator(`#${id}`);
  await dialog.evaluate(node => { node.dataset.testClosed = 'false'; node.addEventListener('close', () => { node.dataset.testClosed = 'true'; }, { once: true }); });
  await dialog.locator('[data-close]').click();
  await page.waitForFunction(id => document.getElementById(id).dataset.testClosed === 'true', id);
}
async function deliver(value) { if (!page?.isClosed()) await page.evaluate(value => globalThis.RemotePad.onmessage?.({ data: JSON.stringify(value) }), value).catch(() => {}); }
async function createPage() {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  const current = await context.newPage(); page = current; current.on('pageerror', error => errors.push(error.message));
  await current.route(`${origin}/**`, async route => {
    const name = new URL(route.request().url()).pathname;
    const allowed = ['index.html','app.js','connection.js','gestures.js','qr.js','native-bridge.js','storage.js','clipboard.js','clipboard-protocol.js','release.js','repeat.js','style.css','icon.svg','icon.png','favicon.ico'];
    const file = name === '/vendor/jsqr.js' ? 'node_modules/jsqr/dist/jsQR.js' : allowed.includes(name.slice(1)) ? `public/${name.slice(1)}` : null;
    if (!file) return route.fulfill({ status: 404, body: '' });
    const contentType = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }[path.extname(name)];
    await route.fulfill({ body: fs.readFileSync(file), contentType, headers: { 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; frame-src 'none'" } });
  });
  await current.exposeBinding('testNativePost', async (_source, raw) => {
    const request = JSON.parse(raw), p = request.params;
    let value;
    try {
      switch (request.method) {
        case 'appInfo': value = { version: CLIENT_VERSION, packageName: 'cn.lantouchpad.app' }; break;
        case 'loadState': value = structuredClone(state); break;
        case 'saveState': state = structuredClone(p.state); value = true; break;
        case 'keyboardContext': keyboardContext = p; value = true; break;
        case 'scrollHaptic': haptics.push(request.method); value = true; break;
        case 'clipboardWatch':
          if (p.enabled || phoneClipboard.context === p.context) { phoneClipboard.enabled = p.enabled; phoneClipboard.context = p.enabled ? p.context : ''; }
          value = { available: p.enabled, context: p.context, revision: phoneClipboard.revision, text: phoneClipboard.text }; break;
        case 'clipboardWrite':
          value = { applied: phoneClipboard.enabled && phoneClipboard.context === p.context && phoneClipboard.revision === p.revision };
          if (value.applied) { phoneClipboard.text = p.text; phoneClipboard.revision++; phoneClipboard.writes++; }
          value.revision = phoneClipboard.revision; break;
        case 'scanQr': value = scanResult; break;
        case 'pairRequest': {
          assert.ok(['/api/pair/request','/api/pair/poll'].includes(p.route));
          const response = await fetch(`${p.address}${p.route}`, { method: 'POST', headers: { Origin: origin, 'X-Trackpad-Client': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(p.data) });
          value = await response.json(); if (!response.ok) throw new Error(value.error); break;
        }
        case 'socketOpen': {
          const ws = new WebSocket(p.url, p.protocol, { origin }); sockets.set(p.socketId, ws);
          ws.on('open', () => deliver({ event: 'socket', socketId: p.socketId, kind: 'open' }));
          ws.on('message', data => {
            const message = JSON.parse(data.toString());
            if (new URL(p.url).port === legacyServicePort && message.type === 'ready') { delete message.version; delete message.clipboard; }
            deliver({ event: 'socket', socketId: p.socketId, kind: 'message', data: JSON.stringify(message) });
          });
          ws.on('close', (code, reason) => { sockets.delete(p.socketId); deliver({ event: 'socket', socketId: p.socketId, kind: 'close', code, reason: reason.toString() }); });
          ws.on('error', () => {}); value = true; break;
        }
        case 'socketSend': sockets.get(p.socketId).send(p.data); value = true; break;
        case 'socketClose': sockets.get(p.socketId)?.close(); value = true; break;
        default: throw new Error('测试不支持此原生接口');
      }
      await deliver({ id: request.id, ok: true, result: value });
    } catch (error) { await deliver({ id: request.id, ok: false, error: error.message }); }
  });
  await current.addInitScript(() => { globalThis.RemotePad = { postMessage: value => { void globalThis.testNativePost(value); } }; });
  await current.goto(`${origin}/index.html`); await current.waitForFunction(() => document.querySelector('#client-origin').textContent.includes('Keystore'));
  return current;
}
function target(f) { return `http://${lan}:${f.info.port}`; }
async function pair(f, repair = false) {
  const ticket = (await f.api('/api/admin/ticket', { address: target(f) })).body;
  const { v, id, name, address, code, expiresAt } = ticket;
  scanResult = `${address}/#pair=${Buffer.from(JSON.stringify({ v, id, name, address, code, expiresAt })).toString('base64url')}`;
  await page.click('#menu');
  if (repair) await page.locator('.device-card').filter({ hasText: f.info.name }).getByRole('button', { name: '重新配对', exact: true }).click();
  else await page.click('#add-device');
  await page.click('#scan-camera'); await page.waitForFunction(() => document.querySelector('#pair-code').value.length === 12); await page.click('#pair-submit');
  let requests; await waitFor(async () => { requests = (await f.api('/api/admin/status')).body.requests; return requests.length > 0; });
  assert.equal(requests[0].origin, origin); await f.api('/api/admin/decision', { id: requests[0].id, approve: true }); await f.api('/api/admin/allow', { allowed: true });
  await page.waitForFunction(() => !document.querySelector('#pair-dialog').open); await page.waitForSelector('#touchpad.ready');
}
async function select(name) { await page.click('#menu'); await page.locator('.device-select').filter({ hasText: name }).click(); await page.waitForSelector('#touchpad.ready'); }
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true }); await createPage();
  await check('APK 本地页面的原生桥接入口、独立存储与两台电脑配对', async () => {
    await pair(a); await pair(b); assert.equal(state['lan-touchpad.devices.v1'].length, 2);
    await page.waitForFunction(version => document.querySelector('#client-version').textContent === `安卓应用 v${version}`, CLIENT_VERSION);
    await page.waitForFunction(() => { const icon = document.querySelector('img.pad-symbol'); return icon?.complete && icon.naturalWidth > 0; });
    assert.equal(await page.textContent('#target-version'), `当前电脑服务 v${CLIENT_VERSION}`);
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    assert.equal([...a.service.sessions].filter(s => s.authenticated).length, 1); assert.equal([...b.service.sessions].filter(s => s.authenticated).length, 1);
  });
  await check('五档点击等待时间以数字写入原生状态，页面重开后恢复选择', async () => {
    await page.click('#settings-open');
    const selector = page.locator('[name="tapDelayMs"]');
    assert.equal(await selector.inputValue(), '250');
    assert.deepEqual(await selector.locator('option').evaluateAll(nodes => nodes.map(node => [node.value, node.textContent.trim()])), [
      ['150', '1 档 · 150 毫秒'],
      ['200', '2 档 · 200 毫秒'],
      ['250', '3 档 · 250 毫秒（默认）'],
      ['300', '4 档 · 300 毫秒'],
      ['350', '5 档 · 350 毫秒']
    ]);
    for (const value of [150, 200, 250, 300, 350]) {
      await selector.selectOption(String(value));
      await waitFor(() => typeof state['lan-touchpad.settings.v1']?.tapDelayMs === 'number' && state['lan-touchpad.settings.v1'].tapDelayMs === value);
      assert.equal(await selector.inputValue(), String(value));
      assert.equal(typeof state['lan-touchpad.settings.v1'].tapDelayMs, 'number');
    }
    await closeDialog('settings-dialog');
    await page.close();
    for (const socket of sockets.values()) socket.terminate();
    sockets.clear();
    await createPage();
    await page.waitForSelector('#touchpad.ready');
    await page.click('#settings-open');
    assert.equal(await page.locator('[name="tapDelayMs"]').inputValue(), '350');
    assert.equal(state['lan-touchpad.settings.v1'].tapDelayMs, 350);
    await closeDialog('settings-dialog');
    await page.click('#settings-open');
    await page.locator('[name="tapDelayMs"]').selectOption('250');
    await waitFor(() => state['lan-touchpad.settings.v1']?.tapDelayMs === 250);
    await closeDialog('settings-dialog');
  });
  await check('输入仅发送给侧边栏选中的电脑，后台释放，前台凭据重连', async () => {
    await page.click('#keyboard-open'); await page.fill('#text-input', '应用发送到 B'); await page.click('#send-text');
    await waitFor(() => b.bridge.events.some(e => e.op === 'text')); assert.ok(!a.bridge.events.some(e => e.text === '应用发送到 B'));
    await closeDialog('keyboard-dialog'); await select(a.info.name);
    await page.click('#keyboard-open'); await page.click('[data-modifier=Control]'); await waitFor(() => a.service.input.owners.size > 0);
    await deliver({ event: 'background' }); for (const socket of sockets.values()) socket.terminate();
    await waitFor(() => a.service.input.owners.size === 0 && a.service.sessions.size === 0 && b.service.sessions.size === 0);
    await deliver({ event: 'foreground' }); await page.waitForSelector('#touchpad.ready');
    await waitFor(() => [...b.service.sessions].some(s => s.authenticated)); assert.equal(state['lan-touchpad.devices.v1'].length, 2);
    await closeDialog('keyboard-dialog');
  });
  await check('扩展触控区直接连接底部工具栏，横竖屏均不保留独立左右键', async () => {
    assert.equal(await page.locator('#left-click,#right-click,.mouse-row').count(), 0);
    for (const viewport of [{ width: 412, height: 915 }, { width: 915, height: 412 }]) {
      await settleViewport(viewport);
      const pad = await page.locator('#touchpad').boundingBox(), toolbar = await page.locator('.toolbar').boundingBox(), header = await page.locator('.topbar').boundingBox();
      if (viewport.width < viewport.height) {
        assert.ok(pad.height > 150); assert.ok(toolbar.y - (pad.y + pad.height) < 20);
      } else {
        assert.ok(header.x + header.width <= pad.x + 1, JSON.stringify({ viewport, pad, toolbar, header }));
        assert.ok(toolbar.x >= pad.x + pad.width - 1, JSON.stringify({ viewport, pad, toolbar, header }));
        assert.ok(pad.height > viewport.height - 35, JSON.stringify({ viewport, pad, toolbar, header }));
        const heights = await page.locator('.toolbar button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height));
        assert.ok(heights.every(height => height >= 44), JSON.stringify({ viewport, pad, toolbar, header, heights }));
      }
      assert.deepEqual(await page.locator('.toolbar button').allTextContents(), ['▣主机', '▱窗口', '♫媒体', '⌨键盘', '⚙设置']);
    }
    await settleViewport({ width: 412, height: 915 });
  });
  await check('安卓左键、右键与滚动开始分别调用一次系统轻触反馈', async () => {
    await page.waitForSelector('#touchpad.ready');
    const cdp = await page.context().newCDPSession(page), rect = await page.locator('#touchpad').boundingBox();
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2);
    const touch = (type, points = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
    const start = haptics.length;
    const eventsStart = a.bridge.events.length;
    const buttonDowns = button => a.bridge.events.filter(event => event.op === 'button' && event.button === button && event.down).length;
    const leftBefore = buttonDowns('left'), rightBefore = buttonDowns('right');
    await touch('touchStart', [[1, x, y]]); await touch('touchEnd'); await waitFor(() => haptics.length === start + 1);
    await waitFor(() => buttonDowns('left') === leftBefore + 1);
    await new Promise(resolve => setTimeout(resolve, 400));
    await touch('touchStart', [[2, x - 20, y], [3, x + 20, y]]); await touch('touchEnd'); await waitFor(() => haptics.length === start + 2);
    await waitFor(() => buttonDowns('right') === rightBefore + 1);
    await new Promise(resolve => setTimeout(resolve, 400));
    await touch('touchStart', [[4, x, y]]); await touch('touchEnd');
    await touch('touchStart', [[5, x, y]]); await touch('touchMove', [[5, x, y - 30]]);
    await waitFor(() => haptics.length === start + 3);
    await touch('touchMove', [[5, x, y - 45]]); await touch('touchEnd');
    await waitFor(() => a.bridge.events.slice(eventsStart).some(event => event.op === 'scroll'));
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(haptics.length, start + 3);
    assert.equal(buttonDowns('left'), leftBefore + 1);
    assert.equal(buttonDowns('right'), rightBefore + 1);
    await cdp.detach();
  });
  await check('安卓消息桥接中边缘停留产生连续移动，后台立即停止，设置通过原生存储保存', async () => {
    assert.equal(await page.locator('.app-shell #transport-warning,#pad-status,#release,.pad-topline').count(), 0);
    await page.click('#settings-open'); assert.equal(await page.isChecked('[name=edgeMove]'), false);
    await page.check('[name=edgeMove]'); await closeDialog('settings-dialog');
    await waitFor(() => state['lan-touchpad.settings.v1']?.edgeMove === true);
    const cdp = await page.context().newCDPSession(page), rect = await page.locator('#touchpad').boundingBox();
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2), edge = Math.round(rect.x + rect.width - 10);
    const touch = (type, points = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y, radiusX: 2, radiusY: 2, force: 1 })) });
    const moves = () => a.bridge.events.filter(event => event.op === 'move').length;
    const feedbackBefore = haptics.length;
    await touch('touchStart', [[1, x, y]]); await touch('touchMove', [[1, edge, y]]);
    assert.equal(haptics.length, feedbackBefore);
    await page.waitForSelector('#touchpad[data-edge-state="active"]'); const before = moves(); await waitFor(() => moves() > before + 3);
    await waitFor(() => haptics.length === feedbackBefore + 1);
    await new Promise(resolve => setTimeout(resolve, 180)); assert.equal(haptics.length, feedbackBefore + 1);
    await deliver({ event: 'background' }); await touch('touchEnd');
    await waitFor(() => a.service.sessions.size === 0 && b.service.sessions.size === 0);
    const stopped = moves(); await new Promise(resolve => setTimeout(resolve, 250)); assert.equal(moves(), stopped);
    await deliver({ event: 'foreground' }); await page.waitForSelector('#touchpad.ready');
    await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(moves(), stopped);
    await page.click('#settings-open'); await page.uncheck('[name=edgeMove]'); await closeDialog('settings-dialog');
  });
  await check('安卓桥接拖拽支持边缘转向，后台释放左键且返回后不恢复拖拽', async () => {
    await page.click('#settings-open'); await page.check('[name=edgeMove]'); await closeDialog('settings-dialog');
    const cdp = await page.context().newCDPSession(page), rect = await page.locator('#touchpad').boundingBox();
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2), edge = Math.round(rect.x + rect.width - 10);
    const touch = (type, points = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y, radiusX: 2, radiusY: 2, force: 1 })) });
    const held = () => [...a.service.sessions].some(session => session.held.has('button:left'));
    const before = a.bridge.events.length;
    await touch('touchStart', [[1, x, y]]); await waitFor(held);
    await touch('touchMove', [[1, edge, y]]); await page.waitForSelector('#touchpad[data-edge-state="active"]');
    const turned = a.bridge.events.length;
    for (let step = 1; step <= 6; step++) {
      await new Promise(resolve => setTimeout(resolve, 16)); await touch('touchMove', [[1, edge, y + step * 5]]);
    }
    await waitFor(() => a.bridge.events.slice(turned).some(event => event.op === 'move' && event.x > 0 && event.y > 0));
    assert.ok(held());
    assert.deepEqual(a.bridge.events.slice(before).filter(event => event.op === 'button').map(event => event.down), [true]);
    await deliver({ event: 'background' }); await touch('touchEnd');
    await waitFor(() => a.service.sessions.size === 0 && b.service.sessions.size === 0);
    assert.deepEqual(a.bridge.events.slice(before).filter(event => event.op === 'button').map(event => event.down), [true, false]);
    const stopped = a.bridge.events.length;
    await deliver({ event: 'foreground' }); await page.waitForSelector('#touchpad.ready');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(held(), false);
    assert.ok(a.bridge.events.slice(stopped).every(event => !['move', 'button'].includes(event.op)));
    await page.click('#settings-open'); await page.uncheck('[name=edgeMove]'); await closeDialog('settings-dialog');
    await cdp.detach();
  });
  await check('开启共享保留双方原有内容，电脑复制到手机、手机复制到电脑并阻止回传循环', async () => {
    a.bridge.copyText('电脑原有文本');
    await page.click('#settings-open'); await page.check('#clipboard-enabled'); await closeDialog('settings-dialog');
    await sharing(a);
    assert.equal(a.bridge.clipboardText, '电脑原有文本'); assert.equal(phoneClipboard.text, '手机原有文本');
    a.bridge.copyText('电脑复制中文 English 😀\n第二行'); await waitFor(() => phoneClipboard.text === '电脑复制中文 English 😀\n第二行');
    const before = a.bridge.events.filter(e => e.op === 'clipboardSet').length;
    await deliver({ event: 'clipboard', available: true, context: phoneClipboard.context, revision: phoneClipboard.revision, text: phoneClipboard.text });
    await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(a.bridge.events.filter(e => e.op === 'clipboardSet').length, before);
    await phoneCopy('手机复制文本\n带符号！'); await waitFor(() => a.bridge.clipboardText === '手机复制文本\n带符号！');
  });
  await check('共享剪贴板只跟随选中电脑，切换不覆盖，未选中电脑的复制不传输', async () => {
    await select(b.info.name); await sharing(b);
    assert.equal(b.bridge.clipboardText, null); const retained = phoneClipboard.text;
    a.bridge.copyText('未选中电脑的复制'); await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(phoneClipboard.text, retained);
    await phoneCopy('当前 B 文本'); await waitFor(() => b.bridge.clipboardText === '当前 B 文本'); assert.equal(a.bridge.clipboardText, '未选中电脑的复制');
    b.bridge.copyText('B 复制到手机'); await waitFor(() => phoneClipboard.text === 'B 复制到手机');
    await select(a.info.name); await sharing(a);
    assert.equal(phoneClipboard.text, 'B 复制到手机'); assert.equal(a.bridge.clipboardText, '未选中电脑的复制');
  });
  await check('其他应用复制后返回自动同步，暂停、恢复与关闭共享正确停止传输', async () => {
    await deliver({ event: 'background' }); for (const socket of sockets.values()) socket.terminate();
    await waitFor(() => a.service.sessions.size === 0 && b.service.sessions.size === 0);
    await phoneCopy('其他应用新复制内容', false); await deliver({ event: 'foreground' }); await page.waitForSelector('#touchpad.ready');
    await waitFor(() => a.bridge.clipboardText === '其他应用新复制内容');
    await a.api('/api/admin/allow', { allowed: false }); await waitFor(() => !a.bridge.clipboardWatching);
    const retained = phoneClipboard.text; a.bridge.copyText('暂停时复制'); await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(phoneClipboard.text, retained);
    await a.api('/api/admin/allow', { allowed: true }); await page.waitForSelector('#touchpad.ready'); await waitFor(() => a.bridge.clipboardWatching);
    await page.click('#settings-open'); await page.uncheck('#clipboard-enabled'); await closeDialog('settings-dialog');
    await waitFor(() => !a.bridge.clipboardWatching && !phoneClipboard.enabled);
    a.bridge.copyText('关闭后复制'); await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(phoneClipboard.text, retained);
    assert.equal(state['lan-touchpad.clipboard.v1'], false);
  });
  await check('原生删除事件只作用于当前连接和当前键盘状态', async () => {
    await page.click('#keyboard-open'); await page.check('#continuous'); await page.locator('#text-input').focus();
    await waitFor(() => keyboardContext?.enabled); const context = { ...keyboardContext }, before = a.bridge.events.length;
    await deliver({ event: 'keyboardDelete', key: 'Backspace', deviceId: context.deviceId, epoch: context.epoch });
    await waitFor(() => a.bridge.events.slice(before).some(e => e.op === 'key' && e.code === 8));
    const count = a.bridge.events.length;
    await deliver({ event: 'keyboardDelete', key: 'Backspace', deviceId: b.info.id, epoch: context.epoch });
    await page.locator('#text-input').dispatchEvent('compositionstart');
    await deliver({ event: 'keyboardDelete', key: 'Backspace', deviceId: context.deviceId, epoch: context.epoch });
    await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(a.bridge.events.length, count);
    await page.locator('#text-input').dispatchEvent('compositionend'); await page.uncheck('#continuous'); await closeDialog('keyboard-dialog');
  });
  await check('服务断线与重启自动恢复，保留文字，不重复扫码或重放', async () => {
    await select(b.info.name); await page.click('#keyboard-open'); await page.fill('#text-input', '尚未发送的草稿');
    const previous = b; await b.service.close(); await page.waitForFunction(() => document.querySelector('#connection-status').textContent === '离线');
    b = await fixture({ ...options, dataDir: previous.dataDir, port: previous.info.port }); await page.waitForSelector('#touchpad.ready', { timeout: 16000 });
    assert.equal(await page.inputValue('#text-input'), '尚未发送的草稿'); assert.ok(!b.bridge.events.some(e => e.op === 'text'));
    await closeDialog('keyboard-dialog');
  });
  await check('客户端重新打开后恢复两台电脑和选中状态，不使用网页凭据存储', async () => {
    await page.close(); for (const socket of sockets.values()) socket.terminate(); sockets.clear();
    await createPage(); await page.waitForSelector('#touchpad.ready'); assert.equal(await page.textContent('#current-name'), b.info.name);
    await page.click('#menu'); assert.equal(await page.locator('.device-card').count(), 2); await closeDialog('devices-dialog');
    assert.equal(await page.evaluate(() => localStorage.length), 0);
  });
  await check('撤销后重新配对使用新凭据，原有电脑连接保留', async () => {
    const old = state['lan-touchpad.devices.v1'].find(d => d.id === b.info.id).clientId;
    await b.api('/api/admin/revoke', { id: old }); await page.waitForFunction(() => document.querySelector('#connection-status').textContent === '授权失效');
    await pair(b, true); assert.notEqual(state['lan-touchpad.devices.v1'].find(d => d.id === b.info.id).clientId, old);
    assert.equal(state['lan-touchpad.devices.v1'].length, 2); assert.ok([...a.service.sessions].some(s => s.authenticated));
  });
  await check('修改被控端端口后编辑地址，继续使用原有配对', async () => {
    const spare = await fixture(), port = spare.info.port; await spare.service.close();
    const old = state['lan-touchpad.devices.v1'].find(d => d.id === b.info.id).clientId;
    await b.api('/api/admin/port', { port }); const previous = b; await b.service.close();
    b = await fixture({ ...options, dataDir: previous.dataDir, port: undefined }); assert.equal(b.info.port, port);
    await page.click('#menu'); await page.locator('.device-card').filter({ hasText: b.info.name }).getByRole('button', { name: '编辑名称与地址' }).click();
    await page.fill('#edit-device-address', target(b)); await page.locator('#edit-device-form button').click(); await page.waitForSelector('#touchpad.ready');
    assert.equal(state['lan-touchpad.devices.v1'].find(d => d.id === b.info.id).clientId, old);
  });
  await check('手机显示已安装版本，旧电脑服务显示共享剪贴板兼容提示，更新连接后恢复', async () => {
    legacyServicePort = String(b.info.port);
    await page.click('#menu'); await page.locator('.device-card').filter({ hasText: b.info.name }).getByRole('button', { name: '重新连接', exact: true }).click();
    await closeDialog('devices-dialog'); await page.waitForSelector('#touchpad.ready');
    await page.click('#settings-open'); await page.check('#clipboard-enabled'); await closeDialog('settings-dialog');
    await page.waitForSelector('#compatibility-warning:not([hidden])');
    assert.ok((await page.textContent('#target-version')).includes('未提供服务版本'));
    await waitFor(async () => (await page.textContent('#clipboard-keyboard-status')).includes('更新此电脑'));
    legacyServicePort = '';
    await page.click('#menu'); await page.locator('.device-card').filter({ hasText: b.info.name }).getByRole('button', { name: '重新连接', exact: true }).click();
    await closeDialog('devices-dialog'); await page.waitForSelector('#touchpad.ready'); await sharing(b);
    assert.equal(await page.locator('#compatibility-warning').isHidden(), true);
    b.bridge.copyText('更新后的共享内容'); await waitFor(() => phoneClipboard.text === '更新后的共享内容');
    assert.equal(await page.textContent('#client-version'), `安卓应用 v${CLIENT_VERSION}`);
  });
  assert.deepEqual(errors, []); await page.screenshot({ path: path.join(output, 'android-bridge-preview.png') });
  fs.writeFileSync(path.join(output, 'android-client-results.json'), JSON.stringify({ mode: 'Android 桥接协议模拟，未运行 Android 系统或 APK', differentLanAddress: lan !== '127.0.0.1', passed: results }, null, 2));
  console.log(`安卓桥接协议模拟交互通过，共 ${results.length} 项。`);
} finally { for (const socket of sockets.values()) socket.terminate(); await browser?.close(); await a.service.close(); await b.service.close(); }
