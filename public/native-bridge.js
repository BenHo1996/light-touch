export const isAndroidApp = Boolean(globalThis.RemotePad?.postMessage);
const requests = new Map(), sockets = new Map();
let sequence = 0;
if (isAndroidApp) globalThis.RemotePad.onmessage = event => {
  let value; try { value = JSON.parse(event.data); } catch { return; }
  if (value.event === 'socket') { sockets.get(value.socketId)?.receive(value); return; }
  if (value.event === 'foreground') { window.dispatchEvent(new Event('appforeground')); return; }
  if (value.event === 'background') { window.dispatchEvent(new Event('appbackground')); return; }
  if (value.event === 'keyboardDelete') { window.dispatchEvent(new CustomEvent('remotekey', { detail: value })); return; }
  if (value.event === 'orientation' && typeof value.landscape === 'boolean') { window.dispatchEvent(new CustomEvent('apporientation', { detail: { landscape: value.landscape } })); return; }
  if (value.event === 'clipboard') { window.dispatchEvent(new CustomEvent('phoneclipboard', { detail: value })); return; }
  const request = requests.get(value.id); if (!request) return;
  clearTimeout(request.timer); requests.delete(value.id);
  if (value.ok) request.resolve(value.result); else request.reject(new Error(value.error || '安卓客户端操作未完成。'));
};
export function nativeCall(method, params = {}, timeout = 10000) {
  if (!isAndroidApp) return Promise.reject(new Error('当前页面未运行在安卓客户端中。'));
  const id = String(++sequence);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { requests.delete(id); reject(new Error('安卓客户端响应超时，请重试。')); }, timeout);
    requests.set(id, { resolve, reject, timer });
    globalThis.RemotePad.postMessage(JSON.stringify({ id, method, params }));
  });
}
export class AndroidWebSocket {
  constructor(url, protocol) {
    this.id = `socket-${++sequence}`; this.readyState = 0; this.bufferedAmount = 0;
    sockets.set(this.id, this);
    nativeCall('socketOpen', { socketId: this.id, url, protocol }).catch(error => this.fail(error.message));
  }
  receive(event) {
    if (event.kind === 'open') { if (this.readyState !== 0) return; this.readyState = 1; this.onopen?.({}); }
    if (event.kind === 'message' && this.readyState === 1) this.onmessage?.({ data: event.data });
    if (event.kind === 'close' && this.readyState !== 3) { this.readyState = 3; sockets.delete(this.id); this.onclose?.({ code: event.code, reason: event.reason || '' }); }
  }
  fail(message) { if (this.readyState === 3) return; this.onerror?.({ message }); this.receive({ kind: 'close', code: 1006, reason: message }); }
  send(data) {
    if (this.readyState !== 1) throw new Error('电脑连接已关闭。');
    const size = new TextEncoder().encode(data).length; this.bufferedAmount += size;
    nativeCall('socketSend', { socketId: this.id, data }).catch(error => this.fail(error.message)).finally(() => { this.bufferedAmount = Math.max(0, this.bufferedAmount - size); });
  }
  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return; this.readyState = 2;
    nativeCall('socketClose', { socketId: this.id, code, reason }).then(() => this.receive({ kind: 'close', code, reason }), () => this.receive({ kind: 'close', code: 1000, reason: '' }));
  }
}
