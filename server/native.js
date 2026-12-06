import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';

export class NativeBridge extends EventEmitter {
  constructor(executable, options = {}) {
    super();
    this.executable = executable;
    this.pending = new Map();
    this.sequence = 0;
    this.child = spawn(executable, options.guardPid ? ['--guard-pid', String(options.guardPid)] : [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Windows 输入程序启动超时。')), 5000);
      this.child.once('error', reject);
      this.child.once('exit', () => {
        clearTimeout(timer);
        reject(new Error('Windows 输入程序已退出。'));
        this.dead = true;
        for (const pending of this.pending.values()) pending.reject(new Error('Windows 输入程序已退出。'));
        this.pending.clear();
      });
      createInterface({ input: this.child.stdout }).on('line', line => {
        try {
          const response = JSON.parse(line);
          if (response.ready) { clearTimeout(timer); resolve(); return; }
          if (response.event === 'clipboard') { this.emit('clipboard', { revision: response.revision, text: response.text }); return; }
          if (response.event === 'audio') { this.emit('audio', response); return; }
          if (response.event === 'audioObservation') { this.emit('audioObservation', response); return; }
          const pending = this.pending.get(response.id);
          if (!pending) return;
          this.pending.delete(response.id);
          clearTimeout(pending.timer);
          if (response.ok) pending.resolve(response.result);
          else pending.reject(new Error(response.error));
        } catch { /* Ignore non-protocol output; input and credentials are never logged. */ }
      });
    });
    this.heartbeat = setInterval(() => this.send({ op: 'heartbeat' }).catch(() => {}), 800);
    this.heartbeat.unref();
  }
  send(command) {
    if (this.dead || !this.child.stdin.writable) return Promise.reject(new Error('Windows 输入程序不可用。'));
    if (this.pending.size > 48) return Promise.reject(new Error('输入过于频繁，请稍后重试。'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('系统输入响应超时。')); }, 2500);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ ...command, id })}\n`, 'utf8', error => {
        if (error) { clearTimeout(timer); this.pending.delete(id); reject(new Error('系统输入连接中断。')); }
      });
    });
  }
  protect(value, decrypt = false) {
    const result = spawnSync(this.executable, [decrypt ? '--unprotect' : '--protect'], { input: value, encoding: 'utf8', windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
    if (result.status !== 0) throw new Error('设备配置只能由保存它的 Windows 用户读取。');
    return result.stdout;
  }
  async close() {
    clearInterval(this.heartbeat);
    if (this.clipboardWatching) { try { await this.send({ op: 'clipboardWatch', enabled: false }); } catch {} }
    try { await this.send({ op: 'releaseAll' }); } catch {}
    this.child.stdin.end();
  }
}

export class SimulatedBridge extends EventEmitter {
  constructor() { super(); this.events = []; this.ready = Promise.resolve(); this.simulated = true; this.clipboardRevision = 0; this.clipboardText = null; this.audio = { available: true, muted: false, volume: 50, revision: 1 }; this.foreground = '1'; this.windowOrder = ['1', '2', '3']; }
  async send(command) {
    this.events.push(structuredClone(command));
    if (command.op === 'audioState') return { ...this.audio };
    if (command.op === 'audioMute') {
      if (command.revision !== this.audio.revision) return { ...this.audio, applied: false };
      if (command.muted !== this.audio.muted) { this.audio.muted = command.muted; this.audio.revision++; this.emit('audio', { state: { ...this.audio }, source: 'application', device: 1 }); }
      return { ...this.audio, applied: true };
    }
    if (command.op === 'windowCycle') { this.foreground = this.windowOrder[(this.windowOrder.indexOf(this.foreground) + (command.previous ? -1 : 1) + this.windowOrder.length) % this.windowOrder.length]; return { switched: this.windowOrder.length > 1, count: this.windowOrder.length }; }
    if (command.op === 'videoCapture') return { window: this.foreground, process: 1 };
    if (command.op === 'videoKey' && command.window !== this.foreground) throw new Error('视频窗口已失去焦点，请重新确认。');
    if (command.op === 'clipboardWatch') { this.clipboardWatching = command.enabled; return { revision: String(this.clipboardRevision) }; }
    if (command.op === 'clipboardSet') {
      if (command.revision !== String(this.clipboardRevision)) return { applied: false, revision: String(this.clipboardRevision) };
      this.clipboardText = command.text; return { applied: true, revision: String(++this.clipboardRevision) };
    }
  }
  copyText(text) { this.clipboardText = text; const revision = String(++this.clipboardRevision); if (this.clipboardWatching) this.emit('clipboard', { revision, text }); }
  protect(value) { return value; }
  async close() { await this.send({ op: 'releaseAll' }); }
}
