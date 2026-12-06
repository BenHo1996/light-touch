import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { compile } from '../scripts/build-native.js';

const inspector = path.resolve('build', 'LauncherInspection.exe');
compile(path.resolve('tests', 'LauncherInspection.cs'), inspector);

const folder = process.argv[2];
assert.ok(folder && fs.existsSync(path.join(folder, '轻触启动器.exe')));
assert.ok(!fs.existsSync(path.join(folder, 'data')));
assert.ok(!fs.existsSync(path.join(folder, 'config.json')));
assert.ok(!fs.existsSync(path.join(folder, 'node_modules', 'playwright-core')));
assert.ok(fs.existsSync(path.join(folder, 'runtime', 'LICENSE.txt')));
for (const file of ['LICENSE.md', 'NOTICE', 'THIRD-PARTY.md', 'public/icon.svg', 'public/icon.png', 'public/favicon.ico']) {
  assert.deepEqual(fs.readFileSync(path.join(folder, file)), fs.readFileSync(path.resolve(file)), `程序包资源应与源码一致：${file}`);
}
assert.ok(fs.existsSync(path.join(folder, 'build', 'Startup.exe')));
assert.ok(fs.existsSync(path.join(folder, 'downloads', 'lan-touchpad-android.apk')));
assert.ok(!fs.existsSync(path.join(folder, '.private')));
assert.ok(!fs.existsSync(path.join(folder, '.tools')));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-touchpad-package-test-'));
const free = net.createServer(); await new Promise(resolve => free.listen(0, '127.0.0.1', resolve)); const port = free.address().port; await new Promise(resolve => free.close(resolve));
const origin = `http://127.0.0.1:${port}`;
fs.writeFileSync(path.join(folder, 'config.json'), JSON.stringify({ host: '127.0.0.1', port, dataDirectory: dataDir }));
let processHandle, backgroundLauncher;
async function start() {
  processHandle = spawn(path.join(folder, 'runtime', 'node.exe'), [path.join(folder, 'server', 'main.js')], { cwd: folder, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  processHandle.stdout.on('data', data => { output += data; }); processHandle.stderr.on('data', data => { output += data; });
  for (let i = 0; i < 80; i++) {
    try { const response = await fetch(`${origin}/api/info`); if (response.ok) return { info: await response.json(), output: () => output }; } catch {}
    if (processHandle.exitCode !== null) throw new Error('程序包服务未能启动。');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('程序包启动超时。');
}
async function stop() { if (processHandle && processHandle.exitCode === null) { const exit = once(processHandle, 'exit'); processHandle.stdin.write('quit\n'); const [code] = await exit; assert.equal(code, 0); } }
async function stopLauncher() {
  if (!backgroundLauncher || backgroundLauncher.exitCode !== null) return;
  const stopResult = spawnSync(path.join(folder, '轻触启动器.exe'), ['--stop'], { cwd: folder, windowsHide: true, timeout: 5000 });
  assert.equal(stopResult.status, 0);
  if (backgroundLauncher.exitCode === null) {
    let timer;
    try { await Promise.race([once(backgroundLauncher, 'exit'), new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('程序包后台启动器退出超时。')), 10000); })]); }
    finally { clearTimeout(timer); }
  }
}
try {
  const first = await start(); assert.equal(first.info.simulated, false); assert.equal(first.info.allowed, false);
  const expectedVersion = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')).version;
  assert.deepEqual(fs.readdirSync(path.join(folder, 'downloads')).sort(), [`lan-touchpad-android-v${expectedVersion}.apk`, 'lan-touchpad-android.apk'].sort());
  assert.equal(first.info.version, expectedVersion);
  const download = await fetch(`${origin}${first.info.androidDownload.url}`); assert.equal(download.status, 200);
  assert.match(download.headers.get('Content-Disposition'), new RegExp(`v${expectedVersion.replaceAll('.', '\\.')}\\.apk`));
  const downloadedApk = path.resolve('test-results', `served-client-v${expectedVersion}.apk`);
  const apkBytes = Buffer.from(await download.arrayBuffer());
  fs.writeFileSync(downloadedApk, apkBytes);
  const compatibleDownload = await fetch(`${origin}/downloads/lan-touchpad-android.apk`);
  assert.equal(compatibleDownload.status, 200); assert.ok(apkBytes.equals(Buffer.from(await compatibleDownload.arrayBuffer())));
  const apkCheck = spawnSync('pwsh', ['-NoProfile', '-File', path.resolve('tests', 'apk.ps1'), '-ApkPath', downloadedApk], { encoding: 'utf8', windowsHide: true });
  assert.equal(apkCheck.status, 0, apkCheck.stdout + apkCheck.stderr); console.log(apkCheck.stdout.trim());
  const management = fs.readFileSync(path.join(dataDir, '管理界面.url'), 'utf8').split('URL=')[1].trim();
  const token = new URL(management).hash.slice(1);
  const admin = await fetch(`${origin}/api/admin/status`, { headers: { Origin: origin, Authorization: `Bearer ${token}` } }); assert.equal(admin.status, 200);
  const adminState = await admin.json();
  assert.equal(adminState.startup.supported, true); assert.equal(adminState.startup.available, true);
  const managementPage = await (await fetch(`${origin}/admin`)).text();
  assert.ok(managementPage.includes('id="startup-enabled"')); assert.ok(managementPage.includes('id="startup-save"'));
  assert.ok(!first.output().includes(token));
  for (const route of ['/', '/admin', '/app.js', '/native-bridge.js', '/storage.js', '/clipboard.js', '/clipboard-protocol.js', '/release.js', '/icon.svg', '/icon.png', '/favicon.ico', '/vendor/jsqr.js', '/downloads/lan-touchpad-android.apk']) assert.equal((await fetch(`${origin}${route}`)).status, 200);
  assert.throws(() => JSON.parse(fs.readFileSync(path.join(dataDir, 'identity.dat'), 'utf8')));
  await stop(); const second = await start(); assert.equal(second.info.id, first.info.id); await stop();
  backgroundLauncher = spawn(path.join(folder, '轻触启动器.exe'), ['--background'], { cwd: os.tmpdir(), windowsHide: true, stdio: 'ignore' });
  let backgroundReady = false;
  for (let index = 0; index < 100; index++) {
    try {
      const response = await fetch(`${origin}/api/info`, { signal: AbortSignal.timeout(800) });
      if (response.ok) { const info = await response.json(); assert.equal(info.id, first.info.id); assert.equal(info.simulated, false); backgroundReady = true; break; }
    } catch {}
    if (backgroundLauncher.exitCode !== null) throw new Error('程序包后台启动器提前退出。');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(backgroundReady, true, '程序包后台启动器应使用随包运行时开始监听');
  const runtime = JSON.parse(fs.readFileSync(path.join(dataDir, 'runtime.json'), 'utf8'));
  const inspection = spawnSync(inspector, [String(backgroundLauncher.pid), String(runtime.pid)], { windowsHide: true, encoding: 'utf8' });
  assert.equal(inspection.status, 0); assert.equal(Number(inspection.stdout.trim()), 0);
  await stopLauncher();
  const passed = ['ZIP 独立解压', '随包 Node.js 运行时冷启动', '原生输入程序与 DPAPI 配置保存', '管理授权与全部本地网页资源', '自启动辅助程序与管理页面开关可用', '实际 HTTP 下载的 APK 安装版本与页面资源', '退出及重新启动', '使用随包运行时后台监听且不显示窗口', '不含配对数据、私钥或浏览器测试依赖'];
  for (const name of passed) console.log(`通过：${name}`);
  fs.writeFileSync(path.resolve('test-results', 'package-results.json'), JSON.stringify({ passed, archiveFolder: path.basename(folder) }, null, 2));
} finally { await stopLauncher(); await stop(); fs.unlinkSync(path.join(folder, 'config.json')); }
