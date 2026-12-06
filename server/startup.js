import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildStartup, root } from '../scripts/build-native.js';

const execute = promisify(execFile);
export const unsupportedStartup = Object.freeze({ supported: false, available: false, enabled: false, currentInstallation: false, message: '此启动方式未提供 Windows 开机自启设置，请使用完整的 Windows 程序包。' });

export function quoteWindowsArgument(value) {
  const text = String(value);
  if (/[\r\n\0]/.test(text)) throw new Error('启动参数包含无效字符。');
  return `"${text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1')}"`;
}

export class WindowsStartup {
  constructor({ folder = root, serviceArguments = [], valueName = 'LanTouchpad', helperPath, platform = process.platform } = {}) {
    this.launcher = path.join(folder, '轻触启动器.exe');
    this.command = [this.launcher, '--background', ...serviceArguments].map(quoteWindowsArgument).join(' ');
    this.valueName = valueName;
    this.helperPath = helperPath;
    this.supported = platform === 'win32';
    this.queue = Promise.resolve();
  }

  async invoke(action) {
    let result;
    try {
      this.helperPath ||= buildStartup();
      const { stdout } = await execute(this.helperPath, [action, this.valueName, this.command], { windowsHide: true, encoding: 'utf8', timeout: 5000, maxBuffer: 8192 });
      result = JSON.parse(stdout.replace(/^\uFEFF/, ''));
    } catch (error) {
      try { result = JSON.parse(error.stdout?.replace(/^\uFEFF/, '')); } catch {}
      if (!result?.error) throw new Error('无法访问 Windows 开机自启设置，请检查程序文件和当前用户权限。');
    }
    if (!result.ok) throw new Error(result.error);
    return { enabled: result.enabled === true, currentInstallation: result.currentInstallation === true };
  }

  availability() {
    if (this.command.length > 260) return '启动路径和参数超过 Windows 自启动长度限制，请将程序放在较短的目录，并使用 config.json 保存设置。';
    if (!fs.existsSync(this.launcher)) return '未找到轻触启动器.exe，请使用完整的 Windows 程序包，或先重新生成启动器。';
    return '';
  }

  async status(refresh = false) {
    if (!this.supported) return { ...unsupportedStartup };
    if (!refresh && this.cached && Date.now() - this.cachedAt < 10000) return { ...this.cached };
    try {
      const value = await this.invoke('status');
      const unavailable = this.availability();
      const message = unavailable || (value.enabled ? value.currentInstallation ? '已启用。当前用户登录 Windows 后在后台运行，不打开窗口或网页。' : '自启动当前指向另一份轻触程序。保存启用后，将改为从当前目录启动。' : '未启用。服务仅在手动启动后运行。');
      this.cached = { supported: true, available: !unavailable, ...value, message };
    } catch (error) {
      this.cached = { supported: true, available: false, enabled: false, currentInstallation: false, message: error.message };
    }
    this.cachedAt = Date.now();
    return { ...this.cached };
  }

  setEnabled(enabled) {
    const operation = this.queue.then(async () => {
      if (typeof enabled !== 'boolean') throw new Error('开机自启状态无效。');
      if (!this.supported) throw new Error(unsupportedStartup.message);
      const unavailable = this.availability();
      if (enabled && unavailable) throw new Error(unavailable);
      await this.invoke(enabled ? 'enable' : 'disable');
      return this.status(true);
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
}
