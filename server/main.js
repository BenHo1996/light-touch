import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { buildNative, root } from '../scripts/build-native.js';
import { NativeBridge, SimulatedBridge } from './native.js';
import { createService } from './service.js';
import { WindowsStartup } from './startup.js';

const flags = process.argv.slice(2);
const option = (key, fallback) => { const i = flags.indexOf(key); return i < 0 ? fallback : flags[i + 1]; };
let service;
let bridge;
let stopping = false;
async function stop() {
  if (stopping) return; stopping = true;
  try { await service?.close(); } finally { process.exit(0); }
}
try {
  const configPath = path.resolve(option('--config', path.join(root, 'config.json')));
  const config = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) : {};
  const port = flags.includes('--port') ? Number(option('--port')) : undefined;
  const defaultPort = config.port ?? 8765;
  for (const value of [port, defaultPort].filter(value => value !== undefined)) if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error('端口应为 1024 至 65535 的整数。');
  const dataDir = path.resolve(option('--data-dir', config.dataDirectory || path.join(root, 'data')));
  const certValue = option('--tls-cert', config.tlsCert), keyValue = option('--tls-key', config.tlsKey);
  const cert = certValue ? path.resolve(path.dirname(configPath), certValue) : undefined;
  const key = keyValue ? path.resolve(path.dirname(configPath), keyValue) : undefined;
  if (Boolean(cert) !== Boolean(key)) throw new Error('HTTPS 模式需要同时提供 --tls-cert 和 --tls-key。');
  bridge = flags.includes('--simulate') ? new SimulatedBridge() : new NativeBridge(buildNative());
  const startupArguments = [];
  if (flags.includes('--config')) startupArguments.push('--config', configPath);
  if (flags.includes('--data-dir')) startupArguments.push('--data-dir', dataDir);
  for (const key of ['--host', '--name', '--tls-cert', '--tls-key']) if (flags.includes(key)) startupArguments.push(key, key.startsWith('--tls-') ? path.resolve(path.dirname(configPath), option(key)) : option(key));
  // Explicit command-line overrides also apply to subsequent automatic launches.
  if (port !== undefined) startupArguments.push('--port', String(port));
  if (flags.includes('--simulate')) startupArguments.push('--simulate');
  const startup = new WindowsStartup({ serviceArguments: startupArguments });
  service = createService({ bridge, port, defaultPort, dataDir, host: option('--host', config.host || '0.0.0.0'), name: option('--name', config.deviceName), tls: cert ? { cert, key } : undefined, startup });
  const info = await service.start();
  const adminUrl = `${info.adminOrigin}/admin#${service.adminToken}`;
  fs.writeFileSync(path.join(dataDir, '管理界面.url'), `[InternetShortcut]\r\nURL=${adminUrl}\r\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'runtime.json'), JSON.stringify({ ...info, pid: process.pid }), { mode: 0o600 });
  console.log(`局域网触控板已启动，设备：${info.name}`);
  console.log(`客户端入口：${info.addresses.join('  ')}`);
  console.log(`管理入口：打开 data 文件夹中的“管理界面.url”。${info.allowed ? '当前允许远程输入。' : '远程输入当前暂停，请在管理界面启用。'}`);
  console.log(info.secure ? 'HTTPS 已启用；连接设备需信任所用证书。' : 'HTTP 开发模式：仅用于可信、隔离的局域网；配对凭据和输入内容未经传输加密。');
  if (bridge.simulated) console.log('当前为模拟模式，不会执行系统鼠标键盘输入。');
  if (flags.includes('--open')) {
    const opener = spawn('explorer.exe', [path.join(dataDir, '管理界面.url')], { windowsHide: true, detached: true, stdio: 'ignore' });
    opener.on('error', () => console.error('请手动打开 data 文件夹中的管理界面.url。'));
    opener.unref();
  }
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  process.on('uncaughtException', () => { console.error('服务遇到异常，正在释放输入并退出。'); stop(); });
  process.on('unhandledRejection', () => { console.error('服务遇到异常，正在释放输入并退出。'); stop(); });
  createInterface({ input: process.stdin }).on('line', line => { if (line.trim() === 'quit') stop(); });
} catch (error) {
  console.error(`启动失败：${error.code === 'EADDRINUSE' ? '端口已占用。请关闭已有实例，或使用 --port 指定其他端口。' : error.message}`);
  await bridge?.close();
  process.exitCode = 1;
}
