import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, socket } from './helpers.js';
import { SharedClipboard } from '../public/clipboard.js';
import { validClipboardText, newerClipboardRevision } from '../public/clipboard-protocol.js';

const pause = () => new Promise(resolve => setImmediate(resolve));
function clientModel() {
  const hub = new EventTarget(); hub.selectedId = 'a';
  const make = id => ({ id, epoch: 1, active: true, allowed: true, status: 'online', calls: [], revision: 0, async clipboard(action, params) { this.calls.push({ action, ...params }); if (action === 'watch') return { revision: String(this.revision) }; return { applied: params.revision === String(this.revision), revision: String(++this.revision) }; } });
  const a = make('a'), b = make('b'); hub.current = a;
  const phone = { revision: 1, text: '手机原有内容', context: '', writes: [], async watch(enabled, context) { if (enabled) this.context = context; return { available: enabled, revision: this.revision, text: this.text }; }, async write(text, context, revision) { if (this.context !== context || revision !== this.revision) return { applied: false, revision: this.revision }; this.writes.push(text); this.text = text; return { applied: true, revision: ++this.revision }; } };
  const sync = new SharedClipboard(hub, phone);
  const settle = async () => { await pause(); await sync.serial; await pause(); };
  const local = text => { phone.text = text; phone.revision++; sync.local({ available: true, text, revision: phone.revision, context: phone.context }); };
  const remote = (text, connection = hub.current) => { const revision = String(++connection.revision); hub.dispatchEvent(new CustomEvent('clipboard', { detail: { id: connection.id, epoch: connection.epoch, text, revision } })); };
  return { hub, a, b, phone, sync, settle, local, remote };
}

test('剪贴板文本范围与序号回绕检查', () => {
  for (const value of ['中文 English 😀\r\n\t标点', 'a'.repeat(4096)]) assert.equal(validClipboardText(value), true);
  for (const value of ['', null, 3, 'a'.repeat(4097), '\u0000', '\u007f', '\ud800']) assert.equal(validClipboardText(value), false);
  assert.equal(newerClipboardRevision('9', '10'), true); assert.equal(newerClipboardRevision('10', '9'), false);
  assert.equal(newerClipboardRevision('4294967295', '0'), true); assert.equal(newerClipboardRevision('7', '7'), false);
});

test('首次开启保留现有内容，电脑与手机新复制自动双向同步并抑制回传', async () => {
  const m = clientModel(); m.sync.configure(true); await m.settle();
  assert.equal(m.a.calls.filter(c => c.action === 'set').length, 0); assert.equal(m.phone.writes.length, 0);
  m.remote('电脑文本\n第二行😀'); await m.settle(); assert.equal(m.phone.text, '电脑文本\n第二行😀');
  m.sync.local({ available: true, text: m.phone.text, revision: m.phone.revision, context: m.phone.context }); await m.settle();
  assert.equal(m.a.calls.filter(c => c.action === 'set').length, 0);
  m.local('手机文本'); await m.settle(); assert.equal(m.a.calls.at(-1).text, '手机文本');
});

test('切换设备不发送既有剪贴板，旧电脑事件隔离，下一次复制仅发送当前电脑', async () => {
  const m = clientModel(); m.sync.configure(true); await m.settle();
  m.hub.selectedId = 'b'; m.hub.current = m.b; m.hub.dispatchEvent(new Event('selectionchange')); await m.settle();
  assert.equal(m.b.calls.filter(c => c.action === 'set').length, 0);
  m.remote('旧电脑文本', m.a); await m.settle(); assert.equal(m.phone.writes.length, 0);
  m.local('只给 B'); await m.settle(); assert.equal(m.b.calls.at(-1).text, '只给 B'); assert.equal(m.a.calls.filter(c => c.action === 'set').length, 0);
});

test('后台复制在返回应用后自动同步，普通断线重连不发送离线时的文本', async () => {
  const m = clientModel(); m.sync.configure(true); await m.settle(); m.sync.suspend();
  m.a.active = false; m.phone.text = '其他应用复制'; m.phone.revision++;
  m.sync.resume(); m.a.active = true; m.a.epoch++; m.hub.dispatchEvent(new Event('change')); await m.settle();
  assert.equal(m.a.calls.filter(c => c.action === 'set').at(-1).text, '其他应用复制');
  const before = m.a.calls.filter(c => c.action === 'set').length;
  m.a.active = false; m.a.status = 'offline'; m.hub.dispatchEvent(new Event('change'));
  m.phone.text = '断网期间复制'; m.phone.revision++;
  m.a.active = true; m.a.status = 'online'; m.a.epoch++; m.hub.dispatchEvent(new Event('change')); await m.settle();
  assert.equal(m.a.calls.filter(c => c.action === 'set').length, before);
});

test('返回前台尚无焦点时等待手机快照，获得焦点后同步新复制的内容', async () => {
  const m = clientModel(); const messages = []; m.sync.report = message => messages.push(message);
  m.sync.configure(true); await m.settle(); m.sync.suspend();
  m.phone.text = '其他应用新复制的内容'; m.phone.revision++;
  const watch = m.phone.watch.bind(m.phone);
  m.phone.watch = async (enabled, context) => { const result = await watch(enabled, context); return enabled ? { available: false, context } : result; };
  m.sync.resume(); await m.settle(); assert.equal(m.sync.context.ready, false);
  assert.ok(messages.at(-1).includes('等待应用获得前台焦点'));
  m.sync.local({ available: true, text: m.phone.text, revision: m.phone.revision, context: m.phone.context }); await m.settle();
  assert.equal(m.sync.context.ready, true); assert.equal(m.a.calls.filter(c => c.action === 'set').at(-1).text, '其他应用新复制的内容');
});

test('本地新内容阻止过期电脑写入，较早电脑通知不覆盖已确认的新内容', async () => {
  const m = clientModel(); m.sync.configure(true); await m.settle();
  m.phone.text = '手机刚复制'; m.phone.revision++; m.remote('较早电脑通知'); await m.settle(); assert.equal(m.phone.text, '手机刚复制');
  m.local('手机后续复制'); await m.settle(); const writes = m.phone.writes.length;
  m.hub.dispatchEvent(new CustomEvent('clipboard', { detail: { id: 'a', epoch: 1, revision: '1', text: '旧通知' } })); await m.settle(); assert.equal(m.phone.writes.length, writes);
});

test('关闭共享后取消尚未执行的任务，非文本和超长内容不传输', async () => {
  const m = clientModel(); m.sync.configure(true); await m.settle();
  m.local('不发送'); m.sync.configure(false); await m.settle(); assert.equal(m.a.calls.filter(c => c.action === 'set').length, 0);
  m.sync.configure(true); await m.settle(); m.local('a'.repeat(4097)); m.remote(null); await m.settle();
  assert.equal(m.a.calls.filter(c => c.action === 'set').length, 0); assert.equal(m.phone.writes.length, 0);
});

test('连续复制合并为最新内容，不积累已过期的同步任务', async () => {
  const m = clientModel(); m.sync.configure(true); await m.settle();
  m.local('第一个内容'); m.local('第二个内容'); m.local('当前内容'); await m.settle();
  assert.deepEqual(m.a.calls.filter(c => c.action === 'set').map(c => c.text), ['当前内容']);
  m.remote('第一条通知'); m.remote('第二条通知'); await m.settle();
  assert.equal(m.phone.text, '第二条通知'); assert.equal(m.phone.writes.length, 1);
});

function clipboardClient(s) {
  let seq = 0;
  return async (action, params = {}, epoch = 1) => { const current = ++seq; s.send({ type: 'clipboard', seq: current, epoch, action, ...params }); return s.next(m => m.type === 'clipboardResult' && m.seq === current); };
}
test('服务端剪贴板必须认证、允许控制并选择设备，订阅不泄露现有文本', async t => {
  const f = await fixture(); t.after(() => f.service.close());
  const unauth = await socket(f.base); unauth.send({ type: 'clipboard', action: 'watch', enabled: true, epoch: 1, seq: 1 }); assert.equal(await unauth.closed, 4001);
  const credentials = await f.pair(); const s = await socket(f.base); await s.auth(credentials); const clip = clipboardClient(s);
  assert.equal((await clip('watch', { enabled: true })).ok, false);
  await f.api('/api/admin/allow', { allowed: true }); await s.select(); f.bridge.copyText('电脑既有文本');
  const watch = await clip('watch', { enabled: true }); assert.equal(watch.ok, true); assert.equal(watch.text, undefined);
  f.bridge.copyText('新复制文本'); const changed = await s.next(m => m.type === 'clipboardChanged'); assert.equal(changed.text, '新复制文本');
  const result = await clip('set', { text: '手机文本', revision: changed.revision }); assert.equal(result.applied, true); assert.equal(f.bridge.clipboardText, '手机文本');
  const stale = await clip('set', { text: '旧文本', revision: changed.revision }); assert.equal(stale.applied, false); assert.equal(f.bridge.clipboardText, '手机文本');
});

test('非法剪贴板消息、旧设备选择、暂停和撤销授权停止同步', async t => {
  const f = await fixture(); t.after(() => f.service.close()); const credentials = await f.pair(); await f.api('/api/admin/allow', { allowed: true });
  const s = await socket(f.base); await s.auth(credentials); await s.select(); const clip = clipboardClient(s);
  for (const value of [{ action: 'exec' }, { action: 'watch', enabled: 1 }, { action: 'watch', enabled: true, script: 'test' }, { action: 'set', text: '\u0000', revision: '0' }, { action: 'set', text: 'x'.repeat(4097), revision: '0' }, { action: 'set', text: 'x', revision: '../' }]) assert.equal((await clip(value.action, value)).ok, false);
  const subscribed = await clip('watch', { enabled: true }); s.send({ type: 'release', epoch: 2 }); await s.next(m => m.type === 'selected');
  assert.equal((await clip('set', { text: '旧目标', revision: subscribed.revision })).ok, false); assert.equal(f.bridge.clipboardText, null);
  await s.select(3); const resumed = await clip('watch', { enabled: true }, 3); await f.api('/api/admin/allow', { allowed: false });
  assert.equal((await clip('set', { text: '暂停后', revision: resumed.revision }, 3)).ok, false);
  await f.api('/api/admin/revoke', { id: credentials.clientId }); assert.equal(await s.closed, 4001);
  await f.service.input.queue; assert.equal(f.bridge.clipboardWatching, false);
});

test('多服务剪贴板隔离与非文本过滤，多个客户端订阅不互相停止', async t => {
  const a = await fixture(), b = await fixture(); t.after(async () => { await a.service.close(); await b.service.close(); });
  const ca = await a.pair(), cb = await b.pair(a.base); await a.api('/api/admin/allow', { allowed: true }); await b.api('/api/admin/allow', { allowed: true });
  const sa = await socket(a.base), sb = await socket(b.base, a.base), extra = await socket(a.base);
  await sa.auth(ca); await sb.auth(cb); await extra.auth(ca); await sa.select(); await sb.select(); await extra.select();
  const ac = clipboardClient(sa), bc = clipboardClient(sb), ec = clipboardClient(extra);
  await ac('watch', { enabled: true }); await bc('watch', { enabled: true }); await ec('watch', { enabled: true }); await ec('watch', { enabled: false });
  a.bridge.copyText('仅 A'); assert.equal((await sa.next(m => m.type === 'clipboardChanged')).text, '仅 A'); assert.equal(b.bridge.clipboardText, null);
  b.bridge.copyText('b'.repeat(4097)); assert.equal((await sb.next(m => m.type === 'clipboardChanged')).text, null);
  assert.equal(a.bridge.clipboardWatching, true); assert.equal((await ac('set', { text: '传到 A', revision: String(a.bridge.clipboardRevision) })).applied, true); assert.equal(b.bridge.clipboardText.length, 4097);
});
