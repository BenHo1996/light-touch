import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { buildStartup, compile, root } from '../scripts/build-native.js';
import { WindowsStartup } from '../server/startup.js';

const output = path.join(root, 'test-results');
fs.mkdirSync(output, { recursive: true });

if (process.platform !== 'win32') {
  const report = { platform: process.platform, passed: [], skipped: ['Windows 开机自启原生测试需要 Windows。'] };
  fs.writeFileSync(path.join(output, 'startup-native-results.json'), JSON.stringify(report, null, 2));
  console.log('未执行：' + report.skipped[0]);
  process.exit(0);
}

const startupHelper = buildStartup();
const inspector = path.join(root, 'build', 'LauncherInspection.exe');
compile(path.join(root, 'tests', 'LauncherInspection.cs'), inspector);
const launcherPath = path.join(root, '轻触启动器.exe');
assert.ok(fs.existsSync(launcherPath), '未找到 ' + launcherPath);
const valueName = 'LanTouchpad.Test.' + crypto.randomUUID();
const registryCommand = '"C:\\测试目录\\轻触启动器.exe" --background --data-dir "C:\\测试目录\\data"';
const foreignCommand = '"C:\\另一目录\\轻触启动器.exe" --background';
const passed = [];
const skipped = [];
const notTested = [
  '没有注销、重启或重新登录 Windows，因此未验证真实登录后的自动启动。',
  '没有操作锁屏、UAC 安全桌面或其他用户的启动设置。'
];

function invoke(action, name = valueName, value = registryCommand) {
  const result = spawnSync(startupHelper, [action, name, value], {
    encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 8192
  });
  const stdout = (result.stdout || '').replace(/^\uFEFF/, '').trim();
  let body;
  try { body = JSON.parse(stdout); }
  catch { throw new Error('启动辅助程序未返回 JSON：' + (stdout || result.stderr || '无输出')); }
  return { ...result, body };
}

function assertFailure(action, name, value) {
  const result = invoke(action, name, value);
  assert.notEqual(result.status, 0);
  assert.equal(result.body.ok, false);
  assert.equal(typeof result.body.error, 'string');
}

function registryUnavailable(result) {
  return result.status !== 0 && /(?:未|不)允许(?:修改|访问)当前用户的启动设置/.test(result.body?.error || '');
}

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function freePort() {
  for (let attempt = 0; attempt < 30; attempt++) {
    const port = 42000 + crypto.randomInt(0, 20000);
    const server = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
      await new Promise(resolve => server.close(resolve));
      return port;
    } catch (error) {
      server.close();
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  throw new Error('无法找到空闲的高端口。');
}

function spawnLauncher(arguments_) {
  return spawn(launcherPath, arguments_, { cwd: path.dirname(root), windowsHide: true, stdio: 'ignore' });
}

async function waitForExit(child, timeout = 10000) {
  if (child.exitCode !== null) return child.exitCode;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('进程 ' + child.pid + ' 未在限定时间内退出。')), timeout);
    const finish = (error, code) => { clearTimeout(timer); error ? reject(error) : resolve(code); };
    child.once('error', error => finish(error));
    child.once('exit', code => finish(null, code));
  });
}

async function waitForRuntime(dataDir, port, timeout = 15000) {
  const runtimePath = path.join(dataDir, 'runtime.json');
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const runtime = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
      if (Number.isInteger(runtime.pid) && runtime.pid > 0 && runtime.port === port && typeof runtime.adminOrigin === 'string') return runtime;
    } catch {}
    await delay(100);
  }
  throw new Error('未在限定时间内生成 ' + runtimePath + '。');
}

async function fetchInfo(runtime, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(runtime.adminOrigin + '/api/info', { signal: AbortSignal.timeout(1000) });
      const body = await response.json();
      if (response.status === 200) return body;
      lastError = new Error('api/info 返回 ' + response.status);
    } catch (error) { lastError = error; }
    await delay(100);
  }
  throw new Error('api/info 未在限定时间内可访问：' + (lastError?.message || '未知错误'));
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

async function waitForPidExit(pid, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return;
    await delay(100);
  }
  throw new Error('进程 ' + pid + ' 未在限定时间内退出。');
}

function serviceArguments(dataDir, port, name) {
  return ['--background', '--simulate', '--data-dir', dataDir, '--host', '127.0.0.1', '--port', String(port), '--name', name];
}

async function startService(dataDir, port, name) {
  const launcher = spawnLauncher(serviceArguments(dataDir, port, name));
  try {
    const runtime = await waitForRuntime(dataDir, port);
    const info = await fetchInfo(runtime);
    assert.equal(launcher.exitCode, null, '后台启动器在服务启动后不应退出');
    const inspection = spawnSync(inspector, [String(launcher.pid), String(runtime.pid)], { encoding: 'utf8', windowsHide: true });
    assert.equal(inspection.status, 0); assert.equal(Number(inspection.stdout.trim()), 0, '后台启动器和监听服务不应显示窗口');
    return { launcher, runtime, info, dataDir, port };
  } catch (error) {
    const stopper = spawnLauncher(['--stop', '--data-dir', dataDir]);
    await waitForExit(stopper).catch(() => {});
    if (launcher.exitCode === null) launcher.kill();
    throw error;
  }
}

async function stopService(service) {
  if (!service?.runtime) return;
  const stopper = spawnLauncher(['--stop', '--data-dir', service.dataDir]);
  try { assert.equal(await waitForExit(stopper), 0, '--stop 应正常退出'); }
  finally { if (stopper.exitCode === null) stopper.kill(); }
  await waitForPidExit(service.runtime.pid);
  if (service.launcher.exitCode === null) await waitForExit(service.launcher);
}

let tempRoot;
let primary;
let other;
try {
  let result = invoke('status');
  assert.equal(result.status, 0);
  assert.equal(result.body.ok, true);
  passed.push('查询当前用户启动项');

  result = invoke('enable');
  const canWriteRegistry = !registryUnavailable(result);
  if (canWriteRegistry) {
    assert.equal(result.status, 0);
    assert.deepEqual(result.body, { ok: true, enabled: true, currentInstallation: true });
    result = invoke('status');
    assert.deepEqual(result.body, { ok: true, enabled: true, currentInstallation: true });
    passed.push('启用并读取随机测试名称的 Windows 启动项');
    result = invoke('status', valueName, foreignCommand);
    assert.deepEqual(result.body, { ok: true, enabled: true, currentInstallation: false });
    passed.push('识别指向另一份程序的启动项');
    const startup = new WindowsStartup({ valueName, helperPath: startupHelper });
    assert.equal((await startup.setEnabled(true)).currentInstallation, true);
    const restored = new WindowsStartup({ valueName, helperPath: startupHelper });
    assert.equal((await restored.status()).enabled, true);
    assert.equal((await restored.setEnabled(false)).enabled, false);
    passed.push('服务器启动设置适配器保存、独立重新读取与关闭');
  } else skipped.push('当前环境禁止写入当前用户的 Windows 启动项');

  assertFailure('invalid', valueName, registryCommand);
  assertFailure('enable', 'LanTouchpad.Test.invalid_name', registryCommand);
  assertFailure('enable', valueName, '');
  assertFailure('enable', valueName, 'x'.repeat(261));
  assertFailure('enable', valueName, '"C:\\invalid\npath\\轻触启动器.exe"');
  passed.push('拒绝非法操作、名称、空命令、超长命令和换行命令');

  tempRoot = fs.mkdtempSync(path.join(output, 'startup-native-'));
  const primaryDataDir = path.join(tempRoot, '中文 数据 目录');
  const otherDataDir = path.join(tempRoot, 'other service data');
  fs.mkdirSync(primaryDataDir, { recursive: true });
  fs.mkdirSync(otherDataDir, { recursive: true });
  const primaryName = '测试 "设备" \\';
  const otherName = '其他独立服务';

  primary = await startService(primaryDataDir, await freePort(), primaryName);
  assert.equal(primary.info.simulated, true);
  assert.equal(primary.info.port, primary.port);
  assert.equal(primary.info.name, primaryName, '启动器应保留 --name 中的引号和反斜杠');
  assert.ok(fs.existsSync(path.join(primaryDataDir, 'runtime.json')));
  assert.ok(fs.existsSync(path.join(primaryDataDir, '管理界面.url')));
  passed.push('从其他工作目录启动后台服务，检查实际监听且不存在可见窗口');
  passed.push('保留含中文、空格、引号和反斜杠的 --data-dir 与 --name 参数');

  other = await startService(otherDataDir, await freePort(), otherName);
  assert.notEqual(other.info.id, primary.info.id);
  passed.push('启动第二个独立数据目录服务');

  const duplicate = spawnLauncher(serviceArguments(primaryDataDir, primary.port, primaryName));
  assert.equal(await waitForExit(duplicate), 0, '同一数据目录重复后台启动应退出 0');
  assert.equal((await fetchInfo(primary.runtime)).id, primary.info.id, '重复启动不应替换原服务');
  passed.push('同一数据目录重复后台启动退出 0，原服务继续提供 api/info');
  const launcherSource = fs.readFileSync(path.join(root, 'native', 'Launcher.cs'), 'utf8');
  assert.match(launcherSource, /if \(!background \|\| openRequested\)/);
  assert.match(launcherSource, /ShowInTaskbar=!background/);
  assert.ok(!serviceArguments(primaryDataDir, primary.port, primaryName).includes('--open'));
  passed.push('后台自动启动不请求打开网页的分支及参数检查');

  await stopService(primary);
  primary = null;
  assert.equal((await fetchInfo(other.runtime)).id, other.info.id, '--stop 不应影响其他数据目录服务');
  passed.push('--stop 仅关闭自己的服务，其他服务继续运行');

  const identityBeforeRestart = JSON.parse(fs.readFileSync(path.join(tempRoot, '中文 数据 目录', 'identity.dat'), 'utf8'));
  primary = await startService(primaryDataDir, await freePort(), primaryName);
  assert.equal(primary.info.id, identityBeforeRestart.id, '重启后设备 id 应保持不变');
  assert.equal(primary.info.name, primaryName);
  passed.push('重启后保留 identity.dat 中的设备 id 和名称');
} finally {
  for (const service of [primary, other]) {
    try { await stopService(service); } catch { service?.launcher?.kill(); }
  }
  if (tempRoot && fs.existsSync(tempRoot)) {
    const target = fs.realpathSync(tempRoot), parent = fs.realpathSync(output);
    assert.equal(path.dirname(target), parent); assert.ok(path.basename(target).startsWith('startup-native-'));
    fs.rmSync(target, { recursive: true, force: true });
  }
  const cleanup = invoke('disable');
  if (!registryUnavailable(cleanup)) {
    assert.equal(cleanup.status, 0);
    assert.equal(invoke('status').body.enabled, false);
    passed.push('移除且重新确认随机测试启动项已关闭');
  }
}

const report = { platform: process.platform, valueName, passed, skipped, notTested };
fs.writeFileSync(path.join(output, 'startup-native-results.json'), JSON.stringify(report, null, 2));
for (const name of passed) console.log('通过：' + name);
for (const name of skipped) console.log('未执行：' + name);
for (const name of notTested) console.log('未测：' + name);
console.log('Windows 启动项与后台启动器测试已完成。');
