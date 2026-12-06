import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { fixture } from './helpers.js';
const a = await fixture({ name: '控制测试 A' }), b = await fixture({ name: '控制测试 B' });
const results = [], errors = [], pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let browser;
async function until(condition, describe = () => '等待交互结果超时。') { for (let i = 0; i < 100; i++) { if (await condition()) return; await pause(40); } throw new Error(await describe()); }
async function check(name, run) { await pause(1050); await run(); results.push(name); console.log(`通过：${name}`); }
async function close(page, id) {
  await page.locator(`#${id}`).evaluate(node => { node.dataset.testClosed = 'false'; node.addEventListener('close', () => { node.dataset.testClosed = 'true'; }, { once: true }); });
  await page.locator(`#${id} [data-close]`).click();
  await page.waitForFunction(id => document.getElementById(id).dataset.testClosed === 'true', id);
  await page.waitForSelector('#touchpad.ready');
}
const inputs = f => f.bridge.events.filter(event => ['media', 'videoKey', 'audioMute', 'windowCycle'].includes(event.op));
try {
  const ca = await a.pair(a.base), cb = await b.pair(a.base);
  await a.api('/api/admin/allow', { allowed: true }); await b.api('/api/admin/allow', { allowed: true });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addInitScript(devices => {
    localStorage.setItem('lan-touchpad.devices.v1', JSON.stringify(devices));
    globalThis.__hapticCalls = [];
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: duration => { globalThis.__hapticCalls.push(duration); return true; } });
  }, [a, b].map((f, i) => ({ id: f.info.id, name: f.info.name, address: f.base, clientId: [ca, cb][i].clientId, token: [ca, cb][i].token })));
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(a.base); await page.waitForSelector('#touchpad.ready');
  await check('双击后按住滑动可滚动并在滚动开始时触发一次轻微震动', async () => {
    const rectangle = await page.locator('#touchpad').boundingBox(), x = Math.round(rectangle.x + rectangle.width / 2), y = Math.round(rectangle.y + rectangle.height / 2);
    const cdp = await context.newCDPSession(page), before = a.bridge.events.filter(event => event.op === 'scroll').length;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 31, x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 32, x, y }] });
    const eventsBeforeHold = a.bridge.events.length;
    await pause(1100);
    assert.ok(a.bridge.events.slice(eventsBeforeHold).every(event => event.op !== 'button' && event.op !== 'move' && event.op !== 'scroll'));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 32, x, y: y - 28 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await until(() => a.bridge.events.filter(event => event.op === 'scroll').length > before);
    assert.deepEqual(await page.evaluate(() => globalThis.__hapticCalls), [10, 10]);
    assert.ok(a.bridge.events.some(event => event.op === 'scroll' && event.y < 0));
    await cdp.detach();
  });
  await check('双击后向左右滑动可滚动横向内容且震动只提示一次', async () => {
    const rectangle = await page.locator('#touchpad').boundingBox(), x = Math.round(rectangle.x + rectangle.width / 2), y = Math.round(rectangle.y + rectangle.height / 2);
    const cdp = await context.newCDPSession(page), before = a.bridge.events.filter(event => event.op === 'scroll').length, hapticsBefore = await page.evaluate(() => globalThis.__hapticCalls.length);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 41, x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 42, x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 42, x: x + 32, y: y + 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await until(() => a.bridge.events.filter(event => event.op === 'scroll').length > before);
    assert.deepEqual(await page.evaluate(() => globalThis.__hapticCalls.slice(-1)), [10]);
    assert.ok(a.bridge.events.some(event => event.op === 'scroll' && event.x < 0 && event.y === 0));
    assert.ok(a.bridge.events.every(event => event.op !== 'shortcut' && event.op !== 'move'));
    assert.equal(await page.evaluate(() => globalThis.__hapticCalls.length), hapticsBefore + 2);
    await cdp.detach();
  });
  await check('垂直滚动方式在设置中可更改并在刷新后保留', async () => {
    await page.click('#settings-open');
    assert.equal(await page.inputValue('[name=verticalScroll]'), 'doubleTap');
    await page.selectOption('[name=verticalScroll]', 'twoFinger');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')).verticalScroll === 'twoFinger');
    await close(page, 'settings-dialog');
    await page.reload(); await page.waitForSelector('#touchpad.ready');
    await page.click('#settings-open'); assert.equal(await page.inputValue('[name=verticalScroll]'), 'twoFinger');
    await page.selectOption('[name=verticalScroll]', 'doubleTap');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')).verticalScroll === 'doubleTap');
    await close(page, 'settings-dialog');
  });
  await check('水平与垂直滚动反向独立保存，实际滚动按对应轴改变方向', async () => {
    const cdp = await context.newCDPSession(page);
    for (const [reverseScrollX, reverseScrollY] of [[false, false], [true, false], [false, true], [true, true]]) {
      await page.click('#settings-open');
      assert.equal(await page.locator('[name=natural]').count(), 0);
      await page.getByLabel('水平滚动反向', { exact: true }).setChecked(reverseScrollX);
      await page.getByLabel('垂直滚动反向', { exact: true }).setChecked(reverseScrollY);
      await close(page, 'settings-dialog');
      await page.reload(); await page.waitForSelector('#touchpad.ready');
      await page.click('#settings-open');
      assert.equal(await page.isChecked('[name=reverseScrollX]'), reverseScrollX);
      assert.equal(await page.isChecked('[name=reverseScrollY]'), reverseScrollY);
      await close(page, 'settings-dialog');
      const rect = await page.locator('#touchpad').boundingBox(), x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2);
      for (const axis of ['x', 'y']) {
        const before = a.bridge.events.length;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 51, x, y }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 52, x, y }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 52, x: x + (axis === 'x' ? 32 : 0), y: y + (axis === 'y' ? 32 : 0) }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await until(() => a.bridge.events.slice(before).some(event => event.op === 'scroll' && event[axis] !== 0));
        const sign = (axis === 'x' ? -1 : 1) * ((axis === 'x' ? reverseScrollX : reverseScrollY) ? -1 : 1);
        assert.ok(a.bridge.events.slice(before).filter(event => event.op === 'scroll').every(event => event[axis] * sign > 0 && event[axis === 'x' ? 'y' : 'x'] === 0));
      }
    }
    await cdp.detach();
    await page.click('#settings-open'); await page.uncheck('[name=reverseScrollX]'); await page.uncheck('[name=reverseScrollY]'); await close(page, 'settings-dialog');
  });
  await check('已有自然滚动设置迁移为独立开关并保留方向', async () => {
    await page.evaluate(() => localStorage.setItem('lan-touchpad.settings.v1', JSON.stringify({ natural: false })));
    await page.reload(); await page.waitForSelector('#touchpad.ready'); await page.click('#settings-open');
    assert.equal(await page.isChecked('[name=reverseScrollX]'), true); assert.equal(await page.isChecked('[name=reverseScrollY]'), true);
    await page.uncheck('[name=reverseScrollX]');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lan-touchpad.settings.v1')));
    assert.equal(saved.reverseScrollX, false); assert.equal(saved.reverseScrollY, true); assert.equal('natural' in saved, false);
    await page.uncheck('[name=reverseScrollY]'); await close(page, 'settings-dialog');
    await page.reload(); await page.waitForSelector('#touchpad.ready');
  });
  await check('左键与右键轻点各震动一次，边缘等待不震动且每次进入只提示一次', async () => {
    const cdp = await context.newCDPSession(page), rect = await page.locator('#touchpad').boundingBox();
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2), edge = Math.round(rect.x + rect.width - 10);
    const touch = (type, points = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
    const count = () => page.evaluate(() => globalThis.__hapticCalls.length);
    let before = await count(), events = a.bridge.events.length;
    await touch('touchStart', [[71, x, y]]); await touch('touchEnd');
    assert.equal(await count(), before + 1);
    await until(() => a.bridge.events.slice(events).filter(event => event.op === 'button' && event.button === 'left').length === 2);
    await pause(400); before = await count(); events = a.bridge.events.length;
    await touch('touchStart', [[72, x - 20, y], [73, x + 20, y]]); await touch('touchEnd');
    assert.equal(await count(), before + 1);
    await until(() => a.bridge.events.slice(events).filter(event => event.op === 'button' && event.button === 'right').length === 2);
    await page.click('#settings-open'); await page.check('[name=edgeMove]'); await close(page, 'settings-dialog');
    before = await count();
    await touch('touchStart', [[74, x, y]]); await touch('touchMove', [[74, edge, y]]);
    assert.equal(await page.locator('#touchpad').getAttribute('data-edge-state'), 'waiting'); assert.equal(await count(), before);
    await page.waitForSelector('#touchpad[data-edge-state=active]'); assert.equal(await count(), before + 1);
    for (let step = 1; step <= 5; step++) { await pause(16); await touch('touchMove', [[74, edge, y + step * 5]]); }
    await pause(180); assert.equal(await count(), before + 1);
    await touch('touchMove', [[74, x, y + 25]]); await page.waitForSelector('#touchpad[data-edge-state=idle]');
    await touch('touchMove', [[74, edge, y + 25]]); await page.waitForSelector('#touchpad[data-edge-state=active]');
    assert.equal(await count(), before + 2); await touch('touchEnd'); assert.equal(await count(), before + 2);
    await pause(400); before = await count();
    await touch('touchStart', [[75, x, y]]); await touch('touchEnd');
    await touch('touchStart', [[76, x, y]]); await touch('touchMove', [[76, x, Math.round(rect.y + rect.height - 10)]]);
    assert.equal(await count(), before + 2);
    await page.waitForSelector('#touchpad[data-edge-state=active]'); assert.equal(await count(), before + 3);
    await pause(200); assert.equal(await count(), before + 3); await touch('touchEnd');
    await page.click('#settings-open'); await page.uncheck('[name=edgeMove]'); await close(page, 'settings-dialog'); await cdp.detach();
  });
  await check('底部五个入口顺序正确，按侧栏顺序循环切换主机', async () => {
    assert.deepEqual(await page.locator('.toolbar button').allTextContents(), ['▣主机', '▱窗口', '♫媒体', '⌨键盘', '⚙设置']);
    await until(() => [...b.service.sessions].some(s => s.authenticated));
    await page.click('#host-next'); await page.waitForFunction(name => document.getElementById('current-name').textContent === name && document.getElementById('touchpad').classList.contains('ready'), b.info.name);
    await page.click('#host-next'); await page.waitForFunction(name => document.getElementById('current-name').textContent === name && document.getElementById('touchpad').classList.contains('ready'), a.info.name);
    assert.equal([...b.service.sessions].filter(s => s.authenticated && !s.dead).length, 1);
  });
  await check('切换主机清理移动、修饰键并分别保留文字草稿', async () => {
    await page.click('#keyboard-open'); await page.fill('#text-input', 'A 草稿'); await page.click('[data-modifier="Control"]');
    await until(() => a.bridge.events.some(event => event.op === 'key' && event.code === 17 && event.down));
    await close(page, 'keyboard-dialog');
    await page.click('#host-next'); await page.waitForFunction(name => document.getElementById('current-name').textContent === name, b.info.name); await page.waitForSelector('#touchpad.ready');
    assert.ok(a.bridge.events.some(event => event.op === 'key' && event.code === 17 && !event.down));
    await page.click('#keyboard-open'); assert.equal(await page.inputValue('#text-input'), ''); await page.fill('#text-input', 'B 草稿'); await close(page, 'keyboard-dialog');
    await page.click('#host-next'); await page.waitForFunction(name => document.getElementById('current-name').textContent === name, a.info.name); await page.waitForSelector('#touchpad.ready');
    await page.click('#keyboard-open'); assert.equal(await page.inputValue('#text-input'), 'A 草稿'); await close(page, 'keyboard-dialog');
    await b.api('/api/admin/allow', { allowed: false }); await pause(80); await page.click('#host-next'); assert.equal(await page.textContent('#current-name'), a.info.name);
    await b.api('/api/admin/allow', { allowed: true });
  });
  await check('静音单次点击发送一个明确目标状态，保持静音并反映外部更改', async () => {
    await page.click('#media-open'); await page.waitForFunction(() => !document.getElementById('mute-toggle').disabled);
    const before = a.bridge.events.filter(event => event.op === 'audioMute').length;
    await page.click('#mute-toggle'); await until(() => a.bridge.audio.muted); await pause(500);
    assert.equal(a.bridge.audio.muted, true); assert.equal(a.bridge.events.filter(event => event.op === 'audioMute').length, before + 1);
    assert.equal(await page.textContent('#mute-label'), '恢复声音');
    a.bridge.audio = { ...a.bridge.audio, muted: false, revision: a.bridge.audio.revision + 1 }; a.bridge.emit('audio', { state: { ...a.bridge.audio }, source: 'external', device: 1 });
    await page.waitForFunction(() => document.getElementById('mute-label').textContent === '静音');
    assert.equal(a.bridge.events.filter(event => event.op === 'audioMute').length, before + 1);
    await close(page, 'media-dialog');
  });
  await check('视频按钮直接可用，每次操作自动确认当前窗口且不点击鼠标', async () => {
    await page.click('#media-open'); await page.waitForFunction(() => [...document.querySelectorAll('[data-video-key]')].every(node => !node.disabled));
    assert.equal(await page.locator('#video-confirmed,#video-focus,#media-position').count(), 0);
    assert.deepEqual(await page.locator('.media-controls [data-video-key]').evaluateAll(nodes => nodes.map(node => node.dataset.videoKey)), ['ArrowLeft', 'Space', 'ArrowRight', 'f']);
    const before = inputs(a).length, buttons = a.bridge.events.filter(event => event.op === 'button').length;
    await page.click('[data-media="playPause"]'); await until(() => inputs(a).length > before);
    await page.click('[data-video-key="Space"]'); await until(() => a.bridge.events.some(event => event.op === 'videoKey' && event.code === 32));
    await page.waitForFunction(() => document.getElementById('video-status').textContent === '快捷键已发送');
    await page.click('#video-fullscreen'); await until(() => a.bridge.events.some(event => event.op === 'videoKey' && event.code === 70));
    await page.waitForFunction(() => document.getElementById('video-status').textContent === '快捷键已发送');
    assert.equal(inputs(a).filter(event => event.op === 'media' && event.code === 179).length, 1);
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      const count = a.bridge.events.filter(event => event.op === 'videoKey').length;
      await page.locator(`[data-video-key="${key}"]`).click();
      await until(() => a.bridge.events.filter(event => event.op === 'videoKey').length > count, async () => `${key} 未发送：${await page.textContent('#video-status')} / ${await page.textContent('#toast')}`);
      await page.waitForFunction(() => document.getElementById('video-status').textContent === '快捷键已发送');
    }
    assert.equal(a.bridge.events.filter(event => event.op === 'button').length, buttons);
    await close(page, 'media-dialog');
  });
  await check('长按快进持续发送，松手与移出后停止，不重复触发点击', async () => {
    await page.click('#media-open'); await page.waitForFunction(() => !document.querySelector('[data-video-key=ArrowRight]').disabled);
    const button = page.locator('[data-video-key="ArrowRight"]'), bounds = await button.boundingBox(), before = a.bridge.events.filter(event => event.op === 'videoKey').length;
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); await page.mouse.down();
    await until(() => a.bridge.events.filter(event => event.op === 'videoKey').length === before + 1);
    await pause(2200); assert.ok(a.bridge.events.filter(event => event.op === 'videoKey').length >= before + 3); await page.mouse.up();
    const count = a.bridge.events.filter(event => event.op === 'videoKey').length; assert.ok(count >= before + 3); await pause(500); assert.equal(a.bridge.events.filter(event => event.op === 'videoKey').length, count);
    await page.mouse.down(); await pause(450); await page.mouse.move(bounds.x - 20, bounds.y); await pause(100);
    const moved = a.bridge.events.filter(event => event.op === 'videoKey').length; await pause(500); assert.equal(a.bridge.events.filter(event => event.op === 'videoKey').length, moved); await page.mouse.up();
    await close(page, 'media-dialog');
  });
  await check('触摸取消和关闭媒体面板立即停止重复，保持按键全部释放', async () => {
    await page.click('#media-open'); await page.waitForFunction(() => !document.querySelector('[data-video-key=ArrowRight]').disabled);
    const button = page.locator('[data-video-key="ArrowRight"]'), cdp = await context.newCDPSession(page), touch = await button.boundingBox();
    const before = a.bridge.events.filter(event => event.op === 'videoKey').length;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touch.x + 20, y: touch.y + 20 }] });
    await pause(500); assert.ok(a.bridge.events.filter(event => event.op === 'videoKey').length > before);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await cdp.detach(); await pause(60);
    const cancelled = a.bridge.events.filter(event => event.op === 'videoKey').length;
    await pause(400); assert.equal(a.bridge.events.filter(event => event.op === 'videoKey').length, cancelled);
    const bounds = await button.boundingBox(); await page.mouse.move(bounds.x + 20, bounds.y + 20); await page.mouse.down(); await pause(500);
    await page.evaluate(() => document.getElementById('media-dialog').close()); await page.mouse.up(); await page.waitForSelector('#touchpad.ready');
    const closed = a.bridge.events.filter(event => event.op === 'videoKey').length;
    await pause(400); assert.equal(a.bridge.events.filter(event => event.op === 'videoKey').length, closed);
    assert.ok([...a.service.sessions].every(session => session.held.size === 0));
  });
  await check('长按期间前台窗口变化后停止，下一次点击自动确认新窗口', async () => {
    await page.click('#media-open'); await page.waitForFunction(() => !document.querySelector('[data-video-key=ArrowRight]').disabled);
    const before = a.bridge.events.filter(event => event.op === 'videoKey').length;
    const bounds = await page.locator('[data-video-key=ArrowRight]').boundingBox();
    await page.mouse.move(bounds.x + 20, bounds.y + 20); await page.mouse.down();
    await until(() => a.bridge.events.filter(event => event.op === 'videoKey').length === before + 1);
    a.bridge.foreground = '2'; await pause(1300); await page.mouse.up();
    const stopped = a.bridge.events.filter(event => event.op === 'videoKey').length;
    await pause(1100); assert.equal(a.bridge.events.filter(event => event.op === 'videoKey').length, stopped);
    await page.waitForSelector('#touchpad.ready');
    await page.click('[data-video-key=Space]');
    await until(() => a.bridge.events.some(event => event.op === 'videoKey' && event.code === 32 && event.window === '2'));
    await close(page, 'media-dialog');
    for (let i = 0; i < 3; i++) { await page.click('#window-next'); await page.waitForFunction(() => !document.getElementById('window-next').disabled); }
    assert.equal(a.bridge.foreground, '2');
  });
  await check('断线后停止长按，自动重连不重新配对或重放操作', async () => {
    await page.click('#media-open'); await page.waitForFunction(() => !document.querySelector('[data-video-key=ArrowRight]').disabled);
    const bounds = await page.locator('[data-video-key=ArrowRight]').boundingBox(); await page.mouse.move(bounds.x + 20, bounds.y + 20); await page.mouse.down(); await pause(400);
    for (const session of a.service.sessions) session.ws.terminate();
    await page.waitForSelector('#touchpad:not(.ready)'); await page.mouse.up(); const before = a.bridge.events.filter(event => event.op === 'videoKey').length;
    await page.waitForSelector('#touchpad.ready', { timeout: 15000 }); await pause(400); assert.equal(a.bridge.events.filter(event => event.op === 'videoKey').length, before);
    assert.equal(await page.locator('#video-confirmed').count(), 0); await close(page, 'media-dialog');
    await page.reload(); await page.waitForSelector('#touchpad.ready'); assert.equal(await page.locator('#device-list .device-card').count(), 2);
  });
  await check('触摸长按按所选三档间隔持续发送，短按不在松手时追加操作', async () => {
    const cdp = await context.newCDPSession(page);
    for (const rate of [0.5, 1, 2]) {
      await page.click('#settings-open'); await page.selectOption('#seek-rate', String(rate)); await close(page, 'settings-dialog');
      await page.click('#media-open'); await page.waitForFunction(() => !document.querySelector('[data-video-key=ArrowRight]').disabled);
      const rect = await page.locator('[data-video-key=ArrowRight]').boundingBox(), point = { id: 81, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const keys = () => a.bridge.events.filter(event => event.op === 'videoKey').length;
      const before = keys();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await until(() => keys() === before + 1);
      await pause(1000 / rate + 100); assert.equal(keys(), before + 2);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await pause(1000 / rate + 100); assert.equal(keys(), before + 2);
      await close(page, 'media-dialog');
    }
    await page.click('#media-open'); await page.waitForFunction(() => !document.querySelector('[data-video-key=ArrowLeft]').disabled);
    const rect = await page.locator('[data-video-key=ArrowLeft]').boundingBox(), before = a.bridge.events.filter(event => event.op === 'videoKey').length;
    const send = a.bridge.send.bind(a.bridge);
    a.bridge.send = async command => { if (command.op === 'videoCapture') await pause(100); return send(command); };
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 82, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await until(() => a.bridge.events.filter(event => event.op === 'videoKey').length === before + 1);
      await pause(650); assert.equal(a.bridge.events.filter(event => event.op === 'videoKey').length, before + 1);
    } finally { a.bridge.send = send; }
    await close(page, 'media-dialog'); await cdp.detach();
  });
  await check('速度上限与长按频率保存，旧频率恢复默认值，管理页日志可用', async () => {
    await page.click('#settings-open'); assert.deepEqual(await page.locator('#seek-rate option').evaluateAll(options => options.map(option => option.value)), ['0.5', '1', '2']);
    for (const [name, maximum] of [['sensitivity', '5'], ['scrollSpeed', '10'], ['zoomSpeed', '5']]) {
      const slider = page.locator(`[name=${name}]`); assert.equal(await slider.getAttribute('max'), maximum);
      await slider.evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, maximum);
    }
    await page.selectOption('#seek-rate', '0.5'); await close(page, 'settings-dialog'); await page.reload(); await page.waitForSelector('#touchpad.ready');
    await page.click('#settings-open'); assert.equal(await page.inputValue('#seek-rate'), '0.5');
    for (const [name, maximum] of [['sensitivity', '5'], ['scrollSpeed', '10'], ['zoomSpeed', '5']]) assert.equal(await page.inputValue(`[name=${name}]`), maximum);
    await close(page, 'settings-dialog');
    for (const old of [4, 6, 8]) {
      await page.evaluate(value => localStorage.setItem('lan-touchpad.seek-rate.v1', JSON.stringify(value)), old);
      await page.reload(); await page.waitForSelector('#touchpad.ready'); await page.click('#settings-open');
      assert.equal(await page.inputValue('#seek-rate'), '1'); await close(page, 'settings-dialog');
    }
    const admin = await context.newPage(); await admin.goto(`${a.base}/admin#${a.service.adminToken}`); await admin.click('#diagnostics-read');
    await admin.waitForFunction(() => !document.getElementById('diagnostics-output').hidden); assert.match(await admin.textContent('#diagnostics-output'), /muteRequest/);
    admin.on('dialog', dialog => dialog.accept()); await admin.click('#diagnostics-clear'); await admin.waitForFunction(() => document.getElementById('diagnostics-status').textContent.includes('0 条')); await admin.close();
  });
  assert.deepEqual(errors, []); fs.mkdirSync(path.resolve('test-results'), { recursive: true });
  fs.writeFileSync(path.resolve('test-results/controls-browser-results.json'), JSON.stringify({ mode: 'Edge 手机尺寸会话、两个独立模拟输入服务', passed: results }, null, 2));
  console.log(`控制交互测试通过，共 ${results.length} 项。`);
} finally { await browser?.close(); await a.service.close(); await b.service.close(); }
