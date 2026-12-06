import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const folder = path.resolve(process.argv[2]), metadata = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
const sourceVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
assert.equal(metadata.version, sourceVersion);
for (const entry of ['data', '.private', 'config.json']) assert.equal(fs.existsSync(path.join(folder, entry)), false);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-touchpad-media-package-'));
const reserve = net.createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
const base = `http://127.0.0.1:${port}`;
const child = spawn(path.join(folder, 'runtime', 'node.exe'), [path.join(folder, 'server', 'main.js'), '--data-dir', dataDir, '--host', '127.0.0.1', '--port', String(port)], { cwd: folder, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
let errorOutput = ''; child.stderr.on('data', data => { errorOutput += data; });
try {
  let info;
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) throw new Error(errorOutput || '程序包服务提前退出。');
    try { const response = await fetch(`${base}/api/info`, { signal: AbortSignal.timeout(500) }); if (response.ok) { info = await response.json(); break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(info, '随包服务应启动'); assert.equal(info.version, metadata.version); assert.equal(info.media, true); assert.equal(info.videoFullscreen, true); assert.equal(info.desktopControls, true); assert.equal(info.allowed, false); assert.equal(info.simulated, false);
  const page = await (await fetch(base)).text();
  assert.ok(page.includes('id="media-open"')); assert.ok(page.includes('id="video-status"')); assert.ok(!page.includes('id="forward"'));
  assert.ok(page.includes('id="help-dialog"')); assert.ok(page.includes('id="video-fullscreen"'));
  assert.ok(page.includes('id="host-next"')); assert.ok(page.includes('id="window-next"')); assert.ok(page.includes('data-video-key="Space"'));
  const repeat = await fetch(`${base}/repeat.js`); assert.equal(repeat.status, 200); assert.ok((await repeat.text()).includes('PressRepeat'));
  const css = await (await fetch(`${base}/style.css`)).text(); assert.ok(css.includes('body.landscape'));
  const apk = await fetch(`${base}${info.androidDownload.url}`); assert.equal(apk.status, 200);
  assert.ok((await apk.arrayBuffer()).byteLength > 1_000_000);
  fs.writeFileSync(path.resolve('test-results/controls-package-results.json'), JSON.stringify({ version: metadata.version, package: path.basename(folder), passed: ['ZIP 独立解压后使用随包 Node.js 与 Windows 原生输入程序启动', '默认暂停输入且桌面控制能力可用', '主机、窗口、媒体、键盘与说明页面资源可用', '长按模块与版本化 APK 下载可用', '程序包不含用户配对数据、私钥和配置'] }, null, 2));
  console.log(`通过：Windows v${metadata.version} 程序包以随包运行时启动，原生输入程序、媒体与视频全屏能力、离线说明与新版页面可用，APK 下载成功；测试未允许远程输入。`);
} finally {
  if (child.exitCode === null) {
    const exited = once(child, 'exit'); child.stdin.write('quit\n');
    let timer;
    try { await Promise.race([exited, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('测试服务退出超时。')), 6000); })]); }
    finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); }
  }
}
