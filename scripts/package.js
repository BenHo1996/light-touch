import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { root, buildNative, buildStartup, compile } from './build-native.js';

buildNative();
buildStartup();
const launcher = path.join(root, 'build', '轻触启动器.exe');
compile(path.join(root, 'native', 'Launcher.cs'), launcher, ['System.Windows.Forms.dll', 'System.Drawing.dll', 'System.Web.Extensions.dll'], 'winexe', { icon: path.join(root, 'public', 'favicon.ico') });
if (process.argv.includes('--launcher-only')) { fs.copyFileSync(launcher, path.join(root, '轻触启动器.exe')); console.log('一键启动程序已生成。'); process.exit(0); }
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('程序版本格式无效。');
const destination = path.join(root, 'dist', `轻触-Windows-x64-v${version}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
fs.mkdirSync(destination, { recursive: true });
const license = path.join(root, 'docs', 'Node-LICENSE.txt');
if (!fs.existsSync(license)) throw new Error('分发 Node.js 运行时前，请先准备 docs/Node-LICENSE.txt 官方许可文件。');
const archive = `${destination}.zip`;
const result = spawnSync('pwsh', ['-NoProfile', '-File', path.join(root, 'scripts', 'package-copy.ps1'), '-SourceRoot', root, '-Destination', destination, '-NodePath', process.execPath, '-LauncherPath', launcher], { encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
if (result.status !== 0) throw new Error(`无法生成 ZIP 文件：${result.stderr}`);
console.log(`Windows 程序包目录：${destination}`);
console.log(`Windows ZIP 程序包：${archive}`);
