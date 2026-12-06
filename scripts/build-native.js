import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const nativePath = path.join(root, 'build', 'InputBridge.exe');
export function buildStartup() {
  if (process.platform !== 'win32') throw new Error('开机自启需要 Windows。');
  const source = path.join(root, 'native', 'Startup.cs');
  const output = path.join(root, 'build', 'Startup.exe');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  if (!fs.existsSync(output) || fs.statSync(output).mtimeMs < fs.statSync(source).mtimeMs) compile(source, output, ['System.Web.Extensions.dll']);
  return output;
}
export function buildNative() {
  if (process.platform !== 'win32') throw new Error('系统输入功能需要 Windows 10/11。');
  const sources = ['InputBridge.cs', 'AudioControl.cs', 'WindowControl.cs'].map(name => path.join(root, 'native', name));
  fs.mkdirSync(path.dirname(nativePath), { recursive: true });
  if (fs.existsSync(nativePath) && sources.every(source => fs.statSync(nativePath).mtimeMs >= fs.statSync(source).mtimeMs)) return nativePath;
  compile(sources, nativePath, ['System.Web.Extensions.dll', 'System.Security.dll', 'System.Windows.Forms.dll']);
  return nativePath;
}
export function compile(source, output, references = [], target = 'exe', options = {}) {
  const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(compiler)) throw new Error('未找到 Windows .NET Framework 4 编译器。请安装 Windows 的 .NET Framework 4.8 组件。');
  const result = spawnSync(compiler, ['/nologo', '/optimize+', `/target:${target}`, `/out:${output}`, ...(options.icon ? [`/win32icon:${options.icon}`] : []), ...references.map(r => `/reference:${r}`), ...[source].flat()], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`无法编译本地输入程序：${result.stdout || result.stderr}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildNative();
  console.log('Windows 输入程序已准备完成。');
}
