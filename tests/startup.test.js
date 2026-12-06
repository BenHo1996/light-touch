import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WindowsStartup, quoteWindowsArgument } from '../server/startup.js';

test('Windows 启动参数保留空格、中文、引号和末尾反斜杠', () => {
  assert.equal(quoteWindowsArgument(''), '""');
  assert.equal(quoteWindowsArgument('轻触 程序'), '"轻触 程序"');
  assert.equal(quoteWindowsArgument('a"b'), '"a\\"b"');
  assert.equal(quoteWindowsArgument('C:\\folder\\'), '"C:\\folder\\\\"');
  assert.equal(quoteWindowsArgument('a\\"b'), '"a\\\\\\"b"');
  for (const value of ['a\nb', 'a\rb', 'a\0b']) assert.throws(() => quoteWindowsArgument(value), /无效字符/);
});

test('非 Windows 平台明确禁用自启且不运行辅助进程', async () => {
  const startup = new WindowsStartup({ platform: 'linux' });
  let invoked = false; startup.invoke = async () => { invoked = true; };
  const status = await startup.status();
  assert.equal(status.supported, false); assert.equal(status.available, false);
  await assert.rejects(startup.setEnabled(true), /未提供 Windows/);
  assert.equal(invoked, false);
});

test('无启动器或过长路径不会写入启动项，已有项仍可关闭', async () => {
  const startup = new WindowsStartup({ folder: path.join(os.tmpdir(), 'missing-launcher-test'), platform: 'win32' });
  const calls = []; let enabled = true;
  startup.invoke = async action => { calls.push(action); if (action === 'disable') enabled = false; return { enabled, currentInstallation: false }; };
  assert.match((await startup.status()).message, /未找到/);
  await assert.rejects(startup.setEnabled(true), /未找到/);
  assert.deepEqual(calls, ['status']);
  assert.equal((await startup.setEnabled(false)).enabled, false);
  assert.deepEqual(calls, ['status', 'disable', 'status']);
  const tooLong = new WindowsStartup({ folder: 'x'.repeat(270), platform: 'win32' });
  tooLong.invoke = async () => { throw new Error('should not run'); };
  await assert.rejects(tooLong.setEnabled(true), /长度限制/);
});

test('启动项的失败操作不阻止后续保存，读写按顺序执行', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-unit-'));
  fs.writeFileSync(path.join(folder, '轻触启动器.exe'), 'test');
  t.after(() => { fs.unlinkSync(path.join(folder, '轻触启动器.exe')); fs.rmdirSync(folder); });
  const startup = new WindowsStartup({ folder, platform: 'win32' });
  const calls = []; let enabled = false, fail = true;
  startup.invoke = async action => {
    calls.push(action);
    if (action === 'enable' && fail) { fail = false; throw new Error('写入失败'); }
    if (action === 'enable') enabled = true;
    if (action === 'disable') enabled = false;
    return { enabled, currentInstallation: enabled };
  };
  await assert.rejects(startup.setEnabled(true), /写入失败/);
  const values = await Promise.all([startup.setEnabled(true), startup.setEnabled(false)]);
  assert.equal(values[0].enabled, true); assert.equal(values[1].enabled, false);
  assert.deepEqual(calls, ['enable', 'enable', 'status', 'disable', 'status']);
  await assert.rejects(startup.setEnabled('true'), /状态无效/);
});

test('读取 Windows 设置失败显示可理解状态且短期缓存', async () => {
  const startup = new WindowsStartup({ platform: 'win32' }); let count = 0;
  startup.invoke = async () => { count++; throw new Error('Windows 策略限制'); };
  const status = await startup.status();
  assert.equal(status.available, false); assert.equal(status.message, 'Windows 策略限制');
  await startup.status(); assert.equal(count, 1);
  await startup.status(true); assert.equal(count, 2);
});
