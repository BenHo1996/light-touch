import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { compile, buildNative, root } from '../scripts/build-native.js';
import { NativeBridge } from '../server/native.js';
import { fixture, socket } from './helpers.js';
import { chromium } from 'playwright-core';
import { GestureMachine } from '../public/gestures.js';
const output = path.join(root, 'test-results'); fs.mkdirSync(output, { recursive: true });
const executable = path.join(output, 'NativeTestWindow.exe');
compile(path.join(root, 'tests', 'NativeTestWindow.cs'), executable, ['System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Web.Extensions.dll']);
const target = spawn(executable, [], { stdio: ['pipe', 'pipe', 'ignore'] });
const queue = [], waiters = [];
createInterface({ input: target.stdout }).on('line', line => { const value = JSON.parse(line); if (waiters.length) waiters.shift()(value); else queue.push(value); });
const next = () => queue.length ? Promise.resolve(queue.shift()) : new Promise(resolve => waiters.push(resolve));
const ask = command => { target.stdin.write(`${command}\n`); return next(); };
async function untilSnapshot(predicate) {
  let latest;
  for (let attempt = 0; attempt < 60; attempt++) {
    const value = await ask('snapshot'); latest=value; if (predicate(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`测试窗口未在限定时间内处理系统输入：${JSON.stringify(latest)}`);
}
const terminal = createInterface({ input: process.stdin }); const signals = [];
terminal.on('line', line => { signals.shift()?.(line); });
const userSignal = () => new Promise(resolve => signals.push(resolve));
let service, bridge, browser;
try {
  await next(); console.log(process.argv.includes('--go') ? '专用测试窗口已创建，开始检查系统输入。' : '测试窗口已创建。请将“轻触系统输入测试”的编辑区置于前台，然后输入 go。');
  if (!process.argv.includes('--go')) { const command = await userSignal(); if (command.trim() !== 'go') throw new Error('测试已取消。'); }
  const initial = await ask('snapshot'); assert.equal(initial.foreground, true, '测试窗口必须处于前台');
  bridge = new NativeBridge(buildNative(), { guardPid: target.pid });
  const protectedText = bridge.protect('仅限此 Windows 用户的测试数据'); assert.equal(bridge.protect(protectedText, true), '仅限此 Windows 用户的测试数据');
  const f = await fixture({ bridge, name: '原生输入测试' }); service = f.service;
  const credentials = await f.pair(); await f.api('/api/admin/allow', { allowed: true }); const client = await socket(f.base); await client.auth(credentials); await client.select(1);
  let seq = 0;
  const input = async command => { const result = await client.input(command, ++seq, 1); assert.equal(result.ok, true, result.error); await new Promise(resolve => setTimeout(resolve, 50)); };
  await ask('reset');
  const cursorBefore = await ask('snapshot');
  let edgeCommands = Promise.resolve(), edgeCount = 0;
  const edgeGesture = new GestureMachine(command => {
    edgeCount++;
    edgeCommands = edgeCommands.then(async () => {
      const response = await client.input(command, ++seq, 1); assert.equal(response.ok, true, response.error);
    });
  }, { sensitivity: 0.4, edgeMove: true });
  edgeGesture.setBounds({ left: 0, top: 0, width: 300, height: 300 });
  edgeGesture.down(1, 150, 150); edgeGesture.move(1, 285, 150);
  try {
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.ok(edgeCount > 2, '手指停在边缘后应继续生成移动');
  } finally { edgeGesture.cancel(); }
  await edgeCommands;
  const cursorAfter = await ask('snapshot'); assert.ok(cursorAfter.cursorX > cursorBefore.cursorX);
  await new Promise(resolve => setTimeout(resolve, 120)); assert.equal((await ask('snapshot')).cursorX, cursorAfter.cursorX);
  const text = '中文 English 123，。😀\n第二行'; await input({ op: 'text', text });
  let snapshot = await untilSnapshot(value => value.text === text); assert.equal(snapshot.text, text);
  await input({ op: 'key', key: 'End' }); await input({ op: 'key', key: 'Enter' }); await input({ op: 'text', text: 'ABC' }); await input({ op: 'key', key: 'Backspace' }); await input({ op: 'key', key: 'ArrowLeft' }); await input({ op: 'key', key: 'Delete' });
  snapshot = await untilSnapshot(value => value.text === `${text}\nA`); assert.equal(snapshot.text, `${text}\nA`);
  await ask('reset'); await input({ op: 'text', text: 'ABCD' });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(value => localStorage.setItem('lan-touchpad.devices.v1', JSON.stringify([value])), { id: f.info.id, name: f.info.name, address: f.base, clientId: credentials.clientId, token: credentials.token });
  await page.goto(f.base); await page.waitForSelector('#touchpad.ready'); await page.click('#keyboard-open');
  await page.locator('#keyboard-dialog [data-close]').click();
  await page.waitForFunction(() => !document.querySelector('#keyboard-dialog').open);
  await page.click('#media-open');
  assert.equal(await page.locator('#video-fullscreen').isDisabled(), true);
  await page.check('#video-confirmed');
  const beforeFullscreen = await ask('snapshot');
  await page.click('#video-fullscreen');
  await untilSnapshot(value => value.text === 'ABCDf');
  await page.click('#video-fullscreen');
  const afterFullscreen = await untilSnapshot(value => value.text === 'ABCDff');
  assert.ok(afterFullscreen.counts.keyDown >= beforeFullscreen.counts.keyDown + 2);
  assert.ok(afterFullscreen.counts.keyUp >= beforeFullscreen.counts.keyUp + 2);
  await page.locator('#media-dialog [data-close]').click();
  await page.waitForFunction(() => !document.querySelector('#media-dialog').open);
  await ask('reset'); await input({ op: 'text', text: 'ABCD' });
  await page.click('#keyboard-open');
  await page.click('[data-key=Backspace]'); await untilSnapshot(value => value.text === 'ABC');
  await page.click('[data-key=Home]'); await page.click('[data-key=Delete]'); await untilSnapshot(value => value.text === 'BC');
  await page.click('[data-key=End]'); await page.check('#continuous'); await page.locator('#text-input').focus(); await page.locator('#text-input').press('Backspace');
  await untilSnapshot(value => value.text === 'B'); await page.uncheck('#continuous');
  await page.fill('#text-input', '草稿'); await page.locator('#text-input').press('Backspace'); assert.equal(await page.inputValue('#text-input'), '草');
  assert.equal((await ask('snapshot')).text, 'B');
  await browser.close(); browser = null;
  const zoomBefore = (await ask('snapshot')).zoomFactor;
  await input({ op: 'zoom', steps: 1 }); snapshot = await untilSnapshot(value => value.zoomFactor > zoomBefore); assert.equal(snapshot.controlDown, false);
  await input({ op: 'zoom', steps: -1 }); await untilSnapshot(value => value.zoomFactor <= zoomBefore + 0.01);
  await input({ op: 'move', x: 12, y: 8 });
  await input({ op: 'click', button: 'left' }); await input({ op: 'click', button: 'left' }); await input({ op: 'click', button: 'right' });
  await input({ op: 'scroll', x: 120, y: -120 });
  await input({ op: 'button', button: 'left', down: true }); await input({ op: 'move', x: 18, y: 9 }); await input({ op: 'button', button: 'left', down: false });
  await input({ op: 'modifier', key: 'Control', down: true });
  await f.api('/api/admin/revoke', { id: credentials.clientId }); await client.closed;
  snapshot = await ask('snapshot'); assert.equal(snapshot.controlDown, false); assert.equal(snapshot.leftDown, false);
  for (const key of ['move', 'leftDown', 'leftUp', 'doubleClick', 'rightDown', 'rightUp', 'wheel', 'horizontalWheel', 'keyDown', 'keyUp']) assert.ok(snapshot.counts[key] > 0, `缺少系统事件 ${key}`);
  await service.close(); service = null;
  const passed = ['Windows DPAPI 保存与读取', '通过已配对 WebSocket 执行系统输入', '边缘停留持续移动 Windows 鼠标，取消后停止', '中文、英文、数字、标点、补充字符与换行', 'Enter、End、Backspace、方向键与 Delete', '手机全屏按钮通过 SendInput 向专用 Windows 编辑器发送两次 F 键并释放', '手机尺寸界面的删除按钮与连续模式空草稿退格实际删除 Windows 文字', 'Ctrl 加滚轮实际改变 Windows 编辑器缩放并释放 Ctrl', '系统鼠标移动、左右键、连续点击、拖动与滚动', '撤销授权与退出后释放 Ctrl 和鼠标按钮'];
  fs.writeFileSync(path.join(output, 'native-results.json'), JSON.stringify({ platform: process.platform, passed, eventCounts: snapshot.counts, released: true }, null, 2));
  for (const name of passed) console.log(`通过：${name}`);
  console.log(process.argv.includes('--go') ? '专用测试窗口中的原生输入测试已通过。' : '原生输入测试全部通过。输入 quit 关闭本任务的测试窗口。');
  if (!process.argv.includes('--go')) await userSignal();
} finally {
  await browser?.close(); await service?.close(); await bridge?.close(); target.stdin.write('quit\n'); terminal.close();
}
