import { isAndroidApp, nativeCall, AndroidWebSocket } from './native-bridge.js';

export function normalizeAddress(value) {
  const url = new URL(value.includes('://') ? value.trim() : `http://${value.trim()}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) throw new Error('请输入电脑显示的完整接入地址，例如 http://192.168.1.10:8765。');
  const host = url.hostname;
  const parts = host.split('.').map(Number);
  const ipv4 = parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255) && (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 169 && parts[1] === 254));
  if (!ipv4 && !['localhost', '127.0.0.1', '[::1]'].includes(host) && !/^\[(?:fc|fd|fe80:)/i.test(host)) throw new Error('请输入局域网 IP 地址，不接受公网地址。');
  if (!isAndroidApp && globalThis.location?.protocol === 'https:' && url.protocol !== 'https:') throw new Error('当前客户端使用 HTTPS，请为目标电脑配置 HTTPS，并使用 HTTPS 接入地址。');
  return url.origin;
}
export async function pairRequest(address, route, data) {
  const target = normalizeAddress(address);
  if (isAndroidApp) return nativeCall('pairRequest', { address: target, route, data });
  let response;
  try {
    response = await fetch(`${target}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Trackpad-Client': '1' }, body: JSON.stringify(data), credentials: 'omit', signal: AbortSignal.timeout(8000) });
  } catch { throw new Error('无法连接电脑。请检查同一局域网、接入地址、防火墙提示、证书以及浏览器的本地网络访问权限。'); }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '配对请求失败。');
  return result;
}

export class DeviceConnection extends EventTarget {
  constructor(device, environment = {}) {
    super(); this.device = device;
    this.WebSocket = environment.WebSocket || (isAndroidApp ? AndroidWebSocket : globalThis.WebSocket);
    this.scheduleFrame = environment.requestAnimationFrame || (fn => globalThis.requestAnimationFrame ? globalThis.requestAnimationFrame(fn) : setTimeout(fn, 16));
    this.cancelFrame = environment.cancelAnimationFrame || (id => globalThis.cancelAnimationFrame ? globalThis.cancelAnimationFrame(id) : clearTimeout(id));
    this.clock = environment.now || (() => performance.now()); this.lastMotionAt = -Infinity;
    this.status = 'offline'; this.allowed = false; this.active = false; this.wanted = false; this.epoch = 0; this.seq = 0;
    this.pending = new Map(); this.motion = null; this.motionRemainder = null; this.frame = null; this.retryCount = 0; this.manual = false;
    this.clipboardPending = new Map(); this.clipboardSeq = 0; this.clipboardSupported = false;
    this.serverVersion = null; this.mediaSupported = false; this.videoFullscreenSupported = false; this.desktopControls = false; this.videoGeneration = 0; this.audioState = null;
  }
  notify(error = '') { if (error) this.problem = error; this.dispatchEvent(new CustomEvent('change', { detail: { error } })); }
  connect() {
    if (this.suspended) return;
    clearTimeout(this.retryTimer); clearInterval(this.heartbeat);
    if (this.ws) { const prior = this.ws; this.ws = null; prior.close(); }
    this.clearInput('正在重新连接，尚未确认的文字已保留。'); this.seq = 0; this.epoch = 0;
    this.clipboardSeq = 0; this.clipboardSupported = false;
    this.serverVersion = null; this.mediaSupported = false; this.videoFullscreenSupported = false; this.desktopControls = false; this.videoGeneration = 0; this.audioState = null;
    this.manual = false; this.status = 'connecting'; this.active = false; this.notify();
    let address;
    try { address = normalizeAddress(this.device.address); }
    catch (error) { this.status = 'offline'; this.notify(error.message); return; }
    const ws = new this.WebSocket(`${address.replace(/^http/, 'ws')}/control`, 'lan-touchpad.v1'); this.ws = ws;
    const connectTimer = setTimeout(() => { if (this.ws === ws && this.status === 'connecting') ws.close(); }, 7000);
    ws.onopen = () => { if (this.ws === ws) ws.send(JSON.stringify({ type: 'auth', clientId: this.device.clientId, token: this.device.token })); };
    ws.onmessage = event => {
      if (this.ws !== ws) return;
      let msg; try { msg = JSON.parse(event.data); } catch { return; }
      this.lastResponse = Date.now();
      if (msg.type === 'ready') {
        clearTimeout(connectTimer);
        if (msg.id !== this.device.id) { this.manual = true; this.status = 'invalid'; ws.close(); this.notify('此地址的电脑身份已改变，请重新配对。'); return; }
        this.status = 'online'; this.allowed = msg.allowed; this.clipboardSupported = msg.clipboard === true; this.mediaSupported = msg.media === true; this.videoFullscreenSupported = msg.videoFullscreen === true; this.desktopControls = msg.desktopControls === true; this.serverVersion = typeof msg.version === 'string' ? msg.version : null; this.retryCount = 0; this.device.name = msg.name; this.problem = '';
        if (this.wanted && this.allowed) this.activate();
        this.heartbeat = setInterval(() => {
          if (this.ws !== ws) return;
          if (Date.now() - this.lastResponse > 6000) { ws.close(); return; }
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'heartbeat' }));
        }, 1200);
        this.notify();
      } else if (msg.type === 'status') {
        if (Number.isSafeInteger(msg.epoch) && msg.epoch > this.epoch) this.epoch = msg.epoch;
        this.allowed = msg.allowed;
        if (!msg.allowed) this.release();
        else if (this.wanted) this.activate();
        this.notify();
      } else if (msg.type === 'selected') {
        if (msg.epoch === this.epoch) { this.active = msg.active; this.allowed = msg.allowed; this.notify(); }
      } else if (msg.type === 'audioState') {
        if (this.active && msg.epoch === this.epoch) { this.audioState = msg; this.notify(); }
      } else if (msg.type === 'clipboardResult') {
        const task = this.clipboardPending.get(msg.seq);
        if (task) { this.clipboardPending.delete(msg.seq); clearTimeout(task.timer); if (msg.ok) task.resolve(msg); else task.reject(new Error(msg.error || '剪贴板同步未完成。')); }
      } else if (msg.type === 'clipboardChanged') {
        if (this.active && msg.epoch === this.epoch) this.dispatchEvent(new CustomEvent('clipboard', { detail: msg }));
      } else if (msg.type === 'ack' || msg.type === 'error') {
        const task = this.pending.get(msg.seq);
        if (task) { this.pending.delete(msg.seq); clearTimeout(task.timer); if (msg.ok) task.resolve(msg.result); else task.reject(new Error(msg.error || '输入未完成。')); }
        if ((msg.ok === false || msg.type === 'error') && (!Number.isSafeInteger(msg.epoch) || msg.epoch >= this.epoch)) {
          if (Number.isSafeInteger(msg.epoch) && msg.epoch > this.epoch) this.epoch = msg.epoch;
          this.release(); this.notify(msg.error);
        }
      }
    };
    ws.onerror = event => { this.problem = event.message || '无法连接电脑，请检查服务地址、网络与防火墙。'; };
    ws.onclose = event => {
      clearTimeout(connectTimer);
      if (this.ws !== ws) return;
      clearInterval(this.heartbeat); this.clearInput('连接中断。未确认的文字已保留，请先检查电脑上的内容。'); this.active = false;
      if (event.code === 4001 || this.status === 'invalid') this.status = 'invalid';
      else this.status = 'offline';
      if (event.code === 4003 || event.code === 4008) this.manual = true;
      this.notify(event.code === 4001 ? '授权已失效，请重新配对。' : event.code === 4003 ? '电脑已断开此连接，点击重新连接可再次接入。' : event.reason || this.problem || '连接已断开，正在等待重新连接。');
      if (!this.suspended && !this.manual && this.status !== 'invalid') this.retryTimer = setTimeout(() => this.connect(), Math.min(12000, 800 * 2 ** this.retryCount++) + Math.random() * 300);
    };
  }
  activate() {
    this.wanted = true; this.active = false; this.clearMotion();
    if (this.status === 'online' && this.allowed && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: 'select', epoch: ++this.epoch }));
    this.notify();
  }
  release() {
    this.active = false; this.clearInput('操作已取消，未确认的文字已保留。');
    if (this.status === 'online' && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: 'release', epoch: ++this.epoch }));
    this.notify();
  }
  deselect() { this.wanted = false; this.release(); }
  cancelVideo() {
    if (this.desktopControls && this.active && this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: 'videoCancel', epoch: this.epoch, generation: ++this.videoGeneration }));
  }
  clearMotion() { if (this.frame !== null) this.cancelFrame(this.frame); this.frame = null; this.motion = null; this.motionRemainder = null; }
  clearInput(message) {
    this.clearMotion();
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(message)); }
    this.pending.clear();
    for (const p of this.clipboardPending.values()) { clearTimeout(p.timer); p.reject(new Error('剪贴板同步已停止。')); }
    this.clipboardPending.clear();
  }
  clipboard(action, params = {}) {
    if (!this.clipboardSupported) return Promise.reject(new Error('请更新此电脑的被控端，以启用共享剪贴板。'));
    if (!this.active || !this.allowed || this.status !== 'online' || this.ws?.readyState !== 1 || this.ws.bufferedAmount > 16000) return Promise.reject(new Error('剪贴板同步暂不可用，请检查连接与控制状态。'));
    if (this.clipboardPending.size >= 8) return Promise.reject(new Error('剪贴板请求过于频繁。'));
    const seq = ++this.clipboardSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.clipboardPending.delete(seq); reject(new Error('剪贴板同步超时，旧内容不会自动重发。')); }, 3500);
      this.clipboardPending.set(seq, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ ...params, type: 'clipboard', action, seq, epoch: this.epoch }));
    });
  }
  packet(command, acknowledged) {
    if (!this.active || !this.allowed || this.status !== 'online' || this.ws?.readyState !== 1) return acknowledged ? Promise.reject(new Error('电脑未连接或已暂停控制。文字已保留。')) : undefined;
    if (this.ws.bufferedAmount > 16000) { this.release(); this.notify('网络发送拥堵，已清理待发送操作。请重新选择电脑。'); return acknowledged ? Promise.reject(new Error('网络发送拥堵，文字已保留。')) : undefined; }
    const seq = ++this.seq;
    let result;
    if (acknowledged) result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(seq); reject(new Error('发送结果未确认。文字已保留，请检查电脑后决定是否重发。')); }, 3500);
      this.pending.set(seq, { resolve, reject, timer });
    });
    this.ws.send(JSON.stringify({ type: 'input', epoch: this.epoch, seq, command }));
    return result;
  }
  flush() {
    if (this.frame !== null) this.cancelFrame(this.frame); this.frame = null;
    const motion = this.motion; this.motion = null;
    if (!motion) return;
    const now = Date.now();
    if (now - motion.at > 180 || !this.active || !this.allowed || this.status !== 'online' || this.ws?.readyState !== 1) { this.motionRemainder = null; return; }
    const remainder = this.motionRemainder;
    const retain = remainder?.op === motion.op && now - remainder.at <= 180;
    const exactX = motion.x + (retain ? remainder.x : 0), exactY = motion.y + (retain ? remainder.y : 0);
    const maximum = motion.op === 'move' ? 2000 : 2400;
    const integer = (value, delta) => delta ? Math.max(-maximum, Math.min(maximum, Math.round(value))) : 0;
    const x = integer(exactX, motion.x), y = integer(exactY, motion.y);
    const fraction = (value, sent) => Math.abs(value) > maximum ? 0 : value - sent;
    this.motionRemainder = { op: motion.op, x: fraction(exactX, x), y: fraction(exactY, y), at: now };
    if (x || y) { this.lastMotionAt = this.clock(); this.packet({ op: motion.op, x, y }, false); }
  }
  drainFrame() {
    this.frame = null;
    if (!this.motion) return;
    if (this.clock() - this.lastMotionAt < 8) { this.frame = this.scheduleFrame(() => this.drainFrame()); return; }
    this.flush();
  }
  command(command, acknowledged = false) {
    if (['window', 'audioState', 'audioMute', 'videoConfirm', 'video'].includes(command.op) && !this.desktopControls) return acknowledged ? Promise.reject(new Error('请更新这台电脑的 Windows 服务至 v1.5.0。')) : undefined;
    if (command.op === 'media' && !this.mediaSupported) return acknowledged ? Promise.reject(new Error('请更新此电脑的 Windows 被控端至 v1.4.0 或以上，以启用媒体控制。')) : undefined;
    if (command.op === 'key' && command.key === 'f' && !this.videoFullscreenSupported) return acknowledged ? Promise.reject(new Error('请更新电脑服务至 v1.4.1，以启用视频全屏。')) : undefined;
    if (command.op === 'move' || command.op === 'scroll') {
      if (!this.active) return;
      if (this.motion && (this.motion.op !== command.op || Date.now() - this.motion.at > 180)) this.flush();
      this.motion ||= { op: command.op, x: 0, y: 0, at: Date.now() };
      this.motion.x += command.x; this.motion.y += command.y;
      if (this.frame === null) this.frame = this.scheduleFrame(() => this.drainFrame());
      return;
    }
    this.flush(); return this.packet(command, acknowledged);
  }
  disconnect() {
    this.manual = true; this.wanted = false; this.release();
    clearTimeout(this.retryTimer); clearInterval(this.heartbeat);
    const ws = this.ws; this.ws = null; ws?.close(); this.status = 'offline'; this.notify();
  }
  suspend() {
    if (this.suspended) return;
    this.suspended = true; this.release();
    clearTimeout(this.retryTimer); clearInterval(this.heartbeat);
    const ws = this.ws; this.ws = null; ws?.close();
    if (this.status !== 'invalid') this.status = 'offline';
    this.notify();
  }
  resume() {
    this.suspended = false;
    if (!this.manual && this.status !== 'invalid' && this.status !== 'online' && this.status !== 'connecting') this.connect();
  }
}

export class ConnectionHub extends EventTarget {
  constructor(devices = [], environment) {
    super(); this.connections = new Map(); this.selectedId = null; this.environment = environment;
    for (const device of devices) this.add(device);
  }
  add(device) {
    this.connections.get(device.id)?.disconnect();
    const connection = new DeviceConnection(device, this.environment); this.connections.set(device.id, connection);
    connection.addEventListener('change', event => this.dispatchEvent(new CustomEvent('change', { detail: { id: device.id, error: event.detail.error } })));
    connection.addEventListener('clipboard', event => this.dispatchEvent(new CustomEvent('clipboard', { detail: { id: device.id, ...event.detail } })));
    connection.connect(); return connection;
  }
  get current() { return this.connections.get(this.selectedId); }
  select(id) {
    this.current?.deselect(); this.selectedId = id;
    this.current?.activate(); this.dispatchEvent(new Event('selectionchange'));
  }
  remove(id) { this.connections.get(id)?.disconnect(); this.connections.delete(id); if (this.selectedId === id) this.select(this.connections.keys().next().value || null); }
  nextControllable() {
    const entries = [...this.connections.values()], start = entries.indexOf(this.current);
    for (let offset = 1; offset <= entries.length; offset++) {
      const candidate = entries[(Math.max(-1, start) + offset) % entries.length];
      if (candidate?.status === 'online' && candidate.allowed && !candidate.manual && !candidate.suspended && candidate !== this.current) return candidate.device.id;
    }
    return null;
  }
  reconnect(id) { const connection = this.connections.get(id); if (connection) { connection.wanted = id === this.selectedId; connection.connect(); } }
  suspend() { for (const connection of this.connections.values()) connection.suspend(); }
  resume() { for (const connection of this.connections.values()) connection.resume(); }
  close() { for (const connection of this.connections.values()) connection.disconnect(); }
}
