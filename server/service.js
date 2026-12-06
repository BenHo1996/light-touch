import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import QRCode from 'qrcode';
import { InputController, validateCommand } from './input.js';
import { ClipboardRelay } from './clipboard.js';
import { Diagnostics } from './diagnostics.js';
import { unsupportedStartup } from './startup.js';
import { validClipboardText } from '../public/clipboard-protocol.js';
import { root } from '../scripts/build-native.js';
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const androidName = `lan-touchpad-android-v${version}.apk`;

const secret = (size = 32) => crypto.randomBytes(size).toString('base64url');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const loopback = ip => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
export function isLocalOrigin(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value || url.username || url.password) return false;
    const host = url.hostname;
    if (value === 'https://appassets.androidplatform.net') return true;
    if (['localhost', '127.0.0.1', '[::1]'].includes(host)) return true;
    if (/^\[(?:fd|fc|fe80:)/i.test(host)) return true;
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168) || (parts[0] === 169 && parts[1] === 254);
  } catch { return false; }
}
function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter(n => n?.family === 'IPv4' && !n.internal).map(n => n.address);
}
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
async function body(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new ApiError(415, '请使用 JSON 请求。');
  let value = ''; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 24000) throw new ApiError(413, '请求内容过大。');
    value += chunk;
  }
  try {
    const result = JSON.parse(value);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch { throw new ApiError(400, '请求格式无效。'); }
}

export function createService(options) {
  const { bridge, dataDir, host = '0.0.0.0', tls, pairingTtl = 120000, now = Date.now } = options;
  fs.mkdirSync(dataDir, { recursive: true });
  const statePath = path.join(dataDir, 'identity.dat');
  const simulated = Boolean(bridge.simulated);
  let state;
  if (fs.existsSync(statePath)) state = JSON.parse(bridge.protect(fs.readFileSync(statePath, 'utf8'), true));
  else state = { id: crypto.randomUUID(), name: options.name || os.hostname(), clients: [] };
  if (!state.id || !Array.isArray(state.clients)) throw new Error('设备配置格式无效，请保留原文件并检查当前 Windows 用户。');
  const port = options.port ?? state.listenPort ?? options.defaultPort ?? 8765;
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port > 0 && port < 1024)) throw new Error('端口应为 1024 至 65535 的整数。');
  const save = () => {
    const destination = `${statePath}.tmp`;
    fs.writeFileSync(destination, bridge.protect(JSON.stringify(state)), { mode: 0o600 });
    fs.renameSync(destination, statePath);
  };
  save();
  const diagnostics = new Diagnostics(dataDir);
  const input = new InputController(bridge, diagnostics);
  const sessions = new Set();
  const pending = new Map();
  const limits = new Map();
  const adminToken = secret();
  let ticket = null, allowed = state.remoteInputAllowed === true, closing = false, actualPort = port;
  let addresses = [], origins = [], adminOrigin = '';
  const refreshAddresses = () => {
    if (!adminOrigin) return;
    const scheme = tls ? 'https' : 'http';
    addresses = (options.addresses || lanAddresses()).map(address => `${scheme}://${address}:${actualPort}`);
    if (!addresses.length) addresses = [adminOrigin];
    origins = [...new Set([...addresses, adminOrigin, `${scheme}://localhost:${actualPort}`, `${scheme}://[::1]:${actualPort}`])];
  };
  let lastError = '';
  const rate = (key, maximum, window = 60000) => {
    const time = now(); const entry = limits.get(key) || { start: time, count: 0 };
    if (time - entry.start >= window) { entry.start = time; entry.count = 0; }
    entry.count++; limits.set(key, entry); return entry.count <= maximum;
  };
  const clientFor = s => state.clients.find(c => c.id === s.clientId && equal(c.token, s.token) && c.origin === s.origin);
  const send = (s, message) => {
    if (['status', 'ack', 'error'].includes(message.type)) message = { ...message, epoch: message.epoch ?? s.epoch };
    if (s.ws.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify(message));
  };
  const publicInfo = () => ({ id: state.id, name: state.name, version, androidDownload: { version, url: `/downloads/${androidName}` }, allowed, simulated, addresses, port: actualPort, secure: Boolean(tls), clipboard: true, media: true, videoFullscreen: true, desktopControls: true, lastError });
  const audioChanged = event => {
    diagnostics.write('audioState', { ...event.state, source: event.source, device: event.device });
    for (const s of sessions) if (s.authenticated && s.active && !s.dead) send(s, { type: 'audioState', epoch: s.epoch, ...event.state });
  };
  const audioObservation = event => diagnostics.write('audioObservation', event);
  bridge.on('audio', audioChanged); bridge.on('audioObservation', audioObservation);
  const clipboard = new ClipboardRelay(bridge, input, (s, epoch) => !closing && !s.dead && allowed && s.active && s.epoch === epoch && Boolean(clientFor(s)), send);
  const currentClient = c => ({ id: c.id, name: c.name, origin: c.origin, createdAt: c.createdAt, connected: [...sessions].filter(s => s.authenticated && s.clientId === c.id && !s.dead).length });
  const release = s => {
    clipboard.unwatch(s);
    s.active = false; s.epoch++;
    return input.release(s);
  };
  const disconnect = async (s, code, reason) => {
    s.dead = true; await release(s);
    if (s.ws.readyState === WebSocket.OPEN) s.ws.close(code, reason);
  };
  const setAllowed = async (value, persist = true) => {
    if (persist) { state.remoteInputAllowed = value; save(); }
    allowed = value;
    if (value) lastError = '';
    if (!value) await Promise.all([...sessions].map(release));
    for (const s of sessions) if (s.authenticated) send(s, { type: 'status', ...publicInfo() });
  };
  const ensureAdmin = req => {
    const validOrigin = req.headers.origin === adminOrigin || (!req.headers.origin && req.method === 'GET');
    if (!loopback(req.socket.remoteAddress) || !validOrigin || !equal(req.headers.authorization, `Bearer ${adminToken}`)) throw new ApiError(403, '管理操作仅允许通过本机授权入口进行。');
  };
  const staticFiles = new Map([
    ['/', ['public/index.html', 'text/html; charset=utf-8']],
    ['/admin', ['public/admin.html', 'text/html; charset=utf-8']],
    ...['app.js', 'connection.js', 'gestures.js', 'qr.js', 'admin.js', 'native-bridge.js', 'storage.js', 'clipboard.js', 'clipboard-protocol.js', 'release.js'].map(name => [`/${name}`, [`public/${name}`, 'text/javascript; charset=utf-8']]),
    ['/style.css', ['public/style.css', 'text/css; charset=utf-8']],
    ['/icon.svg', ['public/icon.svg', 'image/svg+xml']],
    ['/icon.png', ['public/icon.png', 'image/png']],
    ['/favicon.ico', ['public/favicon.ico', 'image/x-icon']],
    ['/downloads/lan-touchpad-android.apk', ['downloads/lan-touchpad-android.apk', 'application/vnd.android.package-archive']],
    [`/downloads/${androidName}`, [`downloads/${androidName}`, 'application/vnd.android.package-archive']],
    ['/vendor/jsqr.js', ['node_modules/jsqr/dist/jsQR.js', 'text/javascript; charset=utf-8']]
  ]);
  staticFiles.set('/repeat.js', ['public/repeat.js', 'text/javascript; charset=utf-8']);
  const handler = async (req, res) => {
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' http: https: ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    try {
      refreshAddresses();
      if (!origins.some(origin => new URL(origin).host === req.headers.host)) throw new ApiError(403, '访问地址无效，请使用电脑显示的局域网地址。');
      const url = new URL(req.url, `${tls ? 'https' : 'http'}://${req.headers.host}`);
      const origin = req.headers.origin;
      const admin = url.pathname.startsWith('/api/admin/');
      if (origin) {
        if (!isLocalOrigin(origin) || (admin && origin !== adminOrigin)) throw new ApiError(403, '此页面来源未获允许。请从固定的局域网客户端入口打开。');
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        if (!origin || (admin && !loopback(req.socket.remoteAddress))) throw new ApiError(403, '此来源不可访问管理接口。');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Trackpad-Client, Authorization');
        if (req.headers['access-control-request-private-network'] === 'true') res.setHeader('Access-Control-Allow-Private-Network', 'true');
        res.writeHead(204); res.end(); return;
      }
      if (req.method === 'GET' && url.pathname === '/api/info') { json(200, publicInfo()); return; }
      if (admin) {
        ensureAdmin(req);
        if (req.method === 'GET' && url.pathname === '/api/admin/status') {
          let startup;
          try { startup = options.startup ? await options.startup.status() : unsupportedStartup; }
          catch { startup = { ...unsupportedStartup, message: '无法读取开机自启设置，请稍后重试。' }; }
          json(200, { ...publicInfo(), startup, configuredPort: state.listenPort ?? actualPort, ticket: ticket ? { used: ticket.used, expiresAt: ticket.expiresAt } : null, clients: state.clients.map(currentClient), requests: [...pending.values()].filter(p => p.status === 'pending' && p.expiresAt > now()).map(p => ({ id: p.id, name: p.name, origin: p.origin, expiresAt: p.expiresAt })) }); return;
        }
        if (req.method === 'GET' && url.pathname === '/api/admin/diagnostics') { json(200, diagnostics.read()); return; }
        if (req.method !== 'POST') throw new ApiError(405, '不支持此请求方式。');
        const data = await body(req);
        if (url.pathname === '/api/admin/diagnostics/clear') {
          if (Object.keys(data).length || !rate('admin:diagnostics', 12)) throw new ApiError(400, '日志清理请求无效或过于频繁。');
          diagnostics.clear(); json(200, { ok: true }); return;
        }
        if (url.pathname === '/api/admin/startup') {
          if (Object.keys(data).length !== 1 || typeof data.enabled !== 'boolean') throw new ApiError(400, '请选择是否启用开机自启。');
          if (!rate('admin:startup', 12)) throw new ApiError(429, '启动设置保存过于频繁，请一分钟后重试。');
          if (!options.startup) throw new ApiError(409, unsupportedStartup.message);
          try { json(200, await options.startup.setEnabled(data.enabled)); }
          catch (error) { throw new ApiError(409, error.message); }
          return;
        }
        if (url.pathname === '/api/admin/ticket') {
          const address = addresses.includes(data.address) ? data.address : addresses[0];
          ticket = { code: crypto.randomBytes(6).toString('hex').toUpperCase(), expiresAt: now() + pairingTtl, used: false };
          const payload = { v: 1, id: state.id, name: state.name, address, code: ticket.code, expiresAt: ticket.expiresAt };
          const pairingUrl = `${address}/#pair=${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
          json(200, { ...payload, qr: await QRCode.toDataURL(pairingUrl, { errorCorrectionLevel: 'M', width: 360, margin: 2 }) }); return;
        }
        if (url.pathname === '/api/admin/decision') {
          const request = pending.get(data.id);
          if (!request || request.status !== 'pending' || request.expiresAt <= now()) throw new ApiError(409, '配对请求已过期或已处理。请刷新二维码后重试。');
          if (typeof data.approve !== 'boolean') throw new ApiError(400, '请选择允许或拒绝。');
          if (data.approve) {
            if (state.clients.length >= 64) throw new ApiError(409, '已达到配对设备数量上限，请先撤销不再使用的设备。');
            request.client = { id: crypto.randomUUID(), token: secret(), origin: request.origin, name: request.name, createdAt: now() };
            state.clients.push(request.client); save(); request.status = 'approved';
          } else request.status = 'rejected';
          json(200, { ok: true }); return;
        }
        if (url.pathname === '/api/admin/allow') {
          if (typeof data.allowed !== 'boolean') throw new ApiError(400, '控制状态无效。');
          await setAllowed(data.allowed); json(200, { allowed }); return;
        }
        if (url.pathname === '/api/admin/name') {
          if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 60) throw new ApiError(400, '电脑名称需为 1 至 60 个字符。');
          state.name = data.name.trim(); save(); json(200, { name: state.name }); return;
        }
        if (url.pathname === '/api/admin/port') {
          if (!Number.isInteger(data.port) || data.port < 1024 || data.port > 65535) throw new ApiError(400, '端口应为 1024 至 65535 的整数。');
          state.listenPort = data.port; save(); json(200, { configuredPort: data.port, restartRequired: data.port !== actualPort }); return;
        }
        if (url.pathname === '/api/admin/revoke' || url.pathname === '/api/admin/disconnect') {
          const client = state.clients.find(c => c.id === data.id);
          if (!client) throw new ApiError(404, '设备不存在。');
          const revoke = url.pathname.endsWith('/revoke');
          if (revoke) {
            state.clients = state.clients.filter(c => c.id !== client.id); save();
            for (const p of pending.values()) if (p.client?.id === client.id) { p.client = null; p.status = 'rejected'; }
            ticket = null;
          }
          await Promise.all([...sessions].filter(s => s.clientId === client.id).map(s => disconnect(s, revoke ? 4001 : 4003, revoke ? '授权已撤销' : '电脑已断开连接')));
          json(200, { ok: true }); return;
        }
        throw new ApiError(404, '管理操作不存在。');
      }
      if (req.method === 'POST' && ['/api/pair/request', '/api/pair/poll'].includes(url.pathname)) {
        if (!origin || !isLocalOrigin(origin) || req.headers['x-trackpad-client'] !== '1') throw new ApiError(403, '请通过局域网客户端提交配对。');
        if (!rate(`pair:${req.socket.remoteAddress}:${url.pathname}`, url.pathname.endsWith('/poll') ? 180 : 12)) throw new ApiError(429, '配对请求过于频繁，请一分钟后重试。');
        const data = await body(req);
        if (url.pathname.endsWith('/request')) {
          if (!ticket || ticket.used || ticket.expiresAt <= now() || !equal(ticket.code, data.code)) throw new ApiError(400, '配对码无效、已使用或已过期。请在电脑端刷新二维码。');
          if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 60) throw new ApiError(400, '请输入 1 至 60 个字符的客户端名称。');
          ticket.used = true;
          const request = { id: crypto.randomUUID(), pollToken: secret(), origin, name: data.name.trim(), status: 'pending', expiresAt: Math.min(ticket.expiresAt, now() + 90000) };
          pending.set(request.id, request);
          json(200, { id: request.id, pollToken: request.pollToken, name: state.name, deviceId: state.id, expiresAt: request.expiresAt }); return;
        }
        const request = pending.get(data.id);
        if (!request || request.origin !== origin || !equal(request.pollToken, data.pollToken)) throw new ApiError(403, '配对请求无效。');
        if (request.expiresAt <= now()) { json(200, { status: 'expired' }); return; }
        if (request.status === 'approved' && request.client) {
          const client = request.client; request.client = null; request.status = 'delivered';
          json(200, { status: 'approved', clientId: client.id, token: client.token, deviceId: state.id, name: state.name }); return;
        }
        json(200, { status: request.status }); return;
      }
      const file = staticFiles.get(url.pathname);
      if (req.method === 'GET' && file) {
        if ((url.pathname === '/admin' || url.pathname === '/admin.js') && !loopback(req.socket.remoteAddress)) throw new ApiError(403, '电脑管理页面仅允许本机访问。');
        if (!fs.existsSync(path.join(root, file[0]))) throw new ApiError(404, '客户端安装包尚未构建，请先执行构建安卓客户端.ps1。');
        if (file[1] === 'application/vnd.android.package-archive') res.setHeader('Content-Disposition', `attachment; filename="${androidName}"`);
        res.writeHead(200, { 'Content-Type': file[1] }); fs.createReadStream(path.join(root, file[0])).pipe(res); return;
      }
      throw new ApiError(404, '请求的页面或操作不存在。');
    } catch (error) {
      if (!res.headersSent) json(error.status || 500, { error: error.status ? error.message : '本地服务处理失败，请检查配置目录和系统输入程序。' });
      else res.end();
    }
  };
  const server = tls ? https.createServer({ cert: fs.readFileSync(tls.cert), key: fs.readFileSync(tls.key), minVersion: 'TLSv1.2' }, handler) : http.createServer(handler);
  server.headersTimeout = 10000; server.requestTimeout = 12000;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 24000, perMessageDeflate: false, handleProtocols: protocols => protocols.has('lan-touchpad.v1') ? 'lan-touchpad.v1' : false });
  server.on('upgrade', (req, socket, head) => {
    refreshAddresses();
    if (closing || req.url !== '/control' || !origins.some(origin => new URL(origin).host === req.headers.host) || !isLocalOrigin(req.headers.origin) || !rate(`ws:${req.socket.remoteAddress}`, 60)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  wss.on('connection', (ws, req) => {
    const s = { id: crypto.randomUUID(), ws, origin: req.headers.origin, authenticated: false, active: false, epoch: 0, lastSeq: 0, clipboardSeq: 0, videoGeneration: 0, video: null, held: new Set(), lastSeen: now(), count: 0, rateStart: now(), queued: 0, dead: false };
    sessions.add(s);
    const authTimer = setTimeout(() => { if (!s.authenticated) ws.close(4001, '请先完成身份验证'); }, 4000);
    ws.on('error', () => {});
    ws.on('close', () => { clearTimeout(authTimer); s.dead = true; sessions.delete(s); release(s).catch(() => {}); });
    ws.on('message', async raw => {
      try {
        let message;
        try { message = JSON.parse(raw.toString('utf8')); } catch { ws.close(4002, '消息格式无效'); return; }
        if (!message || typeof message !== 'object' || Array.isArray(message)) { ws.close(4002, '消息格式无效'); return; }
        if (!s.authenticated) {
          if (message.type !== 'auth' || !rate(`auth:${req.socket.remoteAddress}`, 30)) { ws.close(4001, '身份验证失败'); return; }
          const client = state.clients.find(c => c.id === message.clientId && c.origin === s.origin && equal(c.token, message.token));
          if (!client) { ws.close(4001, '授权已失效，请重新配对'); return; }
          s.clientId = client.id; s.token = client.token; s.authenticated = true; clearTimeout(authTimer);
          send(s, { type: 'ready', ...publicInfo() }); return;
        }
        if (!clientFor(s) || s.dead) { await disconnect(s, 4001, '授权已失效'); return; }
        if (now() - s.rateStart >= 1000) { s.rateStart = now(); s.count = 0; }
        if (++s.count > 240) { await disconnect(s, 4008, '发送频率过高'); return; }
        s.lastSeen = now();
        if (message.type === 'heartbeat') { send(s, { type: 'heartbeat', at: now() }); return; }
        if (message.type === 'videoCancel') {
          if (Object.keys(message).length !== 3 || !Number.isSafeInteger(message.generation) || message.generation <= s.videoGeneration || message.epoch !== s.epoch) return;
          s.videoGeneration = message.generation;
          if (s.video) s.video.generation = message.generation;
          return;
        }
        if (['select', 'release'].includes(message.type)) {
          if (!Number.isSafeInteger(message.epoch) || message.epoch <= s.epoch) { send(s, { type: 'error', error: '设备操作已过期。' }); return; }
          clipboard.unwatch(s); s.active = false; s.epoch = message.epoch;
          await input.release(s);
          if (s.dead || s.epoch !== message.epoch) return;
          s.active = message.type === 'select' && allowed;
          send(s, { type: 'selected', epoch: s.epoch, active: s.active, allowed }); return;
        }
        if (message.type === 'clipboard') {
          const fields = message.action === 'watch' ? ['type', 'action', 'seq', 'epoch', 'enabled'] : ['type', 'action', 'seq', 'epoch', 'text', 'revision'];
          const valid = Object.keys(message).every(key => fields.includes(key)) && Number.isSafeInteger(message.seq) && message.seq > s.clipboardSeq && message.seq <= s.clipboardSeq + 10000 && Number.isSafeInteger(message.epoch) &&
            (message.action === 'watch' && typeof message.enabled === 'boolean' || message.action === 'set' && validClipboardText(message.text) && typeof message.revision === 'string' && /^\d{1,10}$/.test(message.revision));
          if (!valid || !rate(`clipboard:${s.id}`, 12, 1000) || s.queued >= 8) { send(s, { type: 'clipboardResult', seq: message.seq, ok: false, error: '剪贴板请求无效或过于频繁。' }); return; }
          s.clipboardSeq = message.seq; s.queued++;
          try {
            const result = message.action === 'watch' ? await clipboard.watch(s, message.epoch, message.enabled) : await clipboard.set(s, message.epoch, message.text, message.revision);
            send(s, { type: 'clipboardResult', seq: message.seq, epoch: message.epoch, ok: true, ...result });
          } catch { send(s, { type: 'clipboardResult', seq: message.seq, epoch: message.epoch, ok: false, error: '剪贴板同步未完成，请检查电脑控制状态与剪贴板占用。' }); }
          finally { s.queued--; }
          return;
        }
        if (message.type !== 'input' || !Number.isSafeInteger(message.seq) || message.seq <= s.lastSeq || message.seq > s.lastSeq + 10000 || !validateCommand(message.command)) {
          send(s, { type: 'error', seq: message.seq, error: '输入指令或消息顺序无效。' }); return;
        }
        s.lastSeq = message.seq;
        const epoch = message.epoch;
        if (!allowed || !s.active || epoch !== s.epoch) { send(s, { type: 'ack', seq: message.seq, epoch: Number.isSafeInteger(epoch) && epoch < s.epoch ? epoch : s.epoch, ok: false, error: allowed ? '请重新选择电脑。' : '电脑已暂停远程输入。' }); return; }
        if (s.queued >= 32) { await release(s); send(s, { type: 'ack', seq: message.seq, ok: false, error: '输入过多，已清理待发送操作。请重新选择电脑。' }); return; }
        if (message.command.op === 'text' && !rate(`text:${s.id}`, 10, 1000)) { send(s, { type: 'ack', seq: message.seq, ok: false, error: '文字发送过于频繁，请稍后重试。' }); return; }
        if (['media', 'video', 'videoConfirm', 'audioMute', 'audioState', 'window'].includes(message.command.op) && !rate(`media:${s.id}`, 12, 1000)) { send(s, { type: 'ack', seq: message.seq, ok: false, error: '媒体操作过于频繁，请稍后重试。' }); return; }
        if (message.command.op === 'videoConfirm') {
          if (message.command.generation <= s.videoGeneration) { send(s, { type: 'ack', seq: message.seq, ok: false, error: '视频确认已过期。' }); return; }
          s.videoGeneration = message.command.generation; s.video = null;
        }
        s.queued++;
        try {
          const result = await input.execute(s, message.command, () => !s.dead && allowed && s.active && s.epoch === epoch && Boolean(clientFor(s)));
          lastError = '';
          send(s, { type: 'ack', seq: message.seq, epoch, ok: true, result });
        } catch (error) {
          if (s.dead || epoch !== s.epoch) { send(s, { type: 'ack', seq: message.seq, epoch, ok: false, error: '操作已取消。' }); return; }
          lastError = error.message;
          const releasing = release(s), failureEpoch = s.epoch;
          await releasing;
          send(s, { type: 'ack', seq: message.seq, epoch: failureEpoch, ok: false, error: error.message });
        } finally { s.queued--; }
      } catch {
        await release(s).catch(() => {});
        send(s, { type: 'error', error: '输入操作未完成，请重新选择电脑。' });
      }
    });
  });
  const maintenance = setInterval(() => {
    for (const s of sessions) {
      if (now() - s.lastSeen > 5000) { disconnect(s, 4000, '连接超时，已释放输入').catch(() => {}); }
    }
    for (const [id, request] of pending) if (now() > request.expiresAt + 60000) pending.delete(id);
    for (const [key, entry] of limits) if (now() - entry.start > 120000) limits.delete(key);
  }, 1000);
  maintenance.unref();
  return {
    adminToken, state, input, sessions, bridge,
    get info() { return publicInfo(); },
    async start() {
      await bridge.ready;
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
      actualPort = server.address().port;
      const scheme = tls ? 'https' : 'http';
      adminOrigin = `${scheme}://127.0.0.1:${actualPort}`;
      refreshAddresses();
      return { ...publicInfo(), port: actualPort, adminOrigin };
    },
    async close() {
      if (closing) return; closing = true; clearInterval(maintenance);
      await setAllowed(false, false);
      for (const s of sessions) { s.dead = true; s.ws.terminate(); }
      await input.queue;
      await clipboard.close();
      bridge.off('audio', audioChanged); bridge.off('audioObservation', audioObservation);
      await bridge.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      wss.close();
    }
  };
}
