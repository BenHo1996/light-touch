import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { buildNative, compile, root } from '../scripts/build-native.js';
import { NativeBridge } from '../server/native.js';

const output = path.join(root, 'test-results'); fs.mkdirSync(output, { recursive: true });
const executable = path.join(output, 'ControlTestWindow.exe');
compile(path.join(root, 'tests', 'ControlTestWindow.cs'), executable, ['System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Web.Extensions.dll']);
const target = spawn(executable, [], { stdio: ['pipe', 'pipe', 'pipe'] });
const terminal = createInterface({ input: process.stdin });
const messages = [], waiting = [];
createInterface({ input: target.stdout }).on('line', line => { const value = JSON.parse(line); if (waiting.length) waiting.shift()(value); else messages.push(value); });
const next = () => messages.length ? Promise.resolve(messages.shift()) : new Promise(resolve => waiting.push(resolve));
const ask = command => { target.stdin.write(`${command}\n`); return Promise.race([next(), new Promise((_, reject) => setTimeout(() => reject(new Error('专用测试窗口未响应。')), 5000).unref())]); };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let bridge;
const passed = [];
async function check(name, action) { await action(); passed.push(name); console.log(`通过：${name}`); }
try {
  await next();
  if (process.argv.includes('--wait')) { console.log('专用测试窗口已创建，等待 go 后开始。'); await new Promise(resolve => terminal.once('line', resolve)); }
  await pause(200);
  const initial = await ask('snapshot');
  assert.ok(initial.windows.some(window => window.handle === initial.foreground), '专用测试窗口需要处于前台');
  bridge = new NativeBridge(buildNative(), { guardPid: target.pid }); await bridge.ready;
  await check('只读取真实默认音频输出状态，隔离模式拒绝改变系统静音', async () => {
    const state = await bridge.send({ op: 'audioState' });
    assert.equal(typeof state.available, 'boolean'); assert.equal(typeof state.muted, 'boolean');
    assert.ok(state.volume >= 0 && state.volume <= 100); assert.ok(Number.isInteger(state.revision));
    await assert.rejects(bridge.send({ op: 'audioMute', muted: !state.muted, revision: state.revision }), /隔离测试/);
    console.log(`默认音频输出${state.available ? '可用' : '不可用'}；本测试未更改音量与静音。`);
  });
  await check('三个真实 Windows 测试窗口按稳定顺序循环并包含最小化窗口', async () => {
    await ask('minimize B'); await ask('focus A');
    const start = await ask('snapshot'), seen = [];
    for (let i = 0; i < 3; i++) {
      const result = await bridge.send({ op: 'windowCycle', previous: false }); assert.equal(result.count, 3); assert.equal(result.switched, true);
      const snapshot = await ask('snapshot'); seen.push(snapshot.foreground);
    }
    assert.equal(new Set(seen).size, 3); assert.equal(seen.at(-1), start.foreground);
    assert.ok((await ask('snapshot')).windows.every(window => !window.minimized));
    await bridge.send({ op: 'windowCycle', previous: true });
    assert.equal((await ask('snapshot')).foreground, seen[1]);
  });
  await check('窗口关闭后从顺序中移除，新窗口加入后参与循环', async () => {
    await ask('remove B'); await ask('add D'); await pause(250);
    const seen = [];
    for (let i = 0; i < 3; i++) { const result = await bridge.send({ op: 'windowCycle', previous: false }); assert.equal(result.count, 3); seen.push((await ask('snapshot')).foreground); }
    assert.equal(new Set(seen).size, 3); assert.ok((await ask('snapshot')).windows.every(window => seen.includes(window.handle)));
  });
  await check('Space、左右方向与 F 实际成对发送给已确认的测试窗口', async () => {
    const focus = await bridge.send({ op: 'videoCapture' }), before = await ask('snapshot');
    for (const code of [32, 37, 39, 70]) await bridge.send({ op: 'videoKey', code, ...focus });
    await pause(100); const after = await ask('snapshot');
    for (const code of [32, 37, 39, 70]) { assert.equal(after.down[code], (before.down[code] || 0) + 1); assert.equal(after.up[code], (before.up[code] || 0) + 1); }
    assert.ok(!after.spaceDown && !after.leftDown && !after.rightDown && !after.fDown);
    await bridge.send({ op: 'windowCycle', previous: false });
    await assert.rejects(bridge.send({ op: 'videoKey', code: 32, ...focus }), /焦点/);
    await pause(80); assert.deepEqual((await ask('snapshot')).down, after.down);
  });
  fs.writeFileSync(path.join(output, 'controls-native-results.json'), JSON.stringify({ platform: 'win32', isolation: '本任务创建的独立进程及其窗口；音频只读', passed }, null, 2));
  console.log(`Windows 控制测试通过，共 ${passed.length} 项。`);
} finally { await bridge?.close(); target.stdin.write('quit\n'); terminal.close(); }
