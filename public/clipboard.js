import { validClipboardText, newerClipboardRevision } from './clipboard-protocol.js';

export class SharedClipboard {
  constructor(hub, phone, report = () => {}) {
    this.hub = hub; this.phone = phone; this.report = report;
    this.enabled = false; this.foreground = true; this.context = null; this.serial = Promise.resolve(); this.generation = 0;
    this.deviceId = null; this.phoneBaseline = null; this.resumeRead = false;
    hub.addEventListener('change', () => this.refresh());
    hub.addEventListener('selectionchange', () => this.refresh());
    hub.addEventListener('clipboard', event => this.remote(event.detail));
  }
  configure(enabled) { this.enabled = enabled; if (!enabled) { this.phoneBaseline = null; this.resumeRead = false; } this.refresh(); }
  suspend() { this.foreground = false; this.resumeRead = this.enabled; this.refresh(); }
  resume() { this.foreground = true; this.refresh(); }
  current(context) { return this.context === context && this.foreground && this.enabled && this.hub.current === context.connection && context.connection.active && context.connection.epoch === context.epoch; }
  enqueue(context, task) {
    const job = this.serial.catch(() => {}).then(async () => { if (this.current(context)) await task(); });
    this.serial = job.catch(error => { if (this.current(context)) this.report(error.message); });
    return this.serial;
  }
  refresh() {
    const connection = this.hub.current;
    if (this.deviceId !== this.hub.selectedId) { this.deviceId = this.hub.selectedId; this.phoneBaseline = null; this.resumeRead = false; }
    const usable = this.enabled && this.foreground && connection?.active && connection.allowed && connection.status === 'online';
    if (usable && this.context?.connection === connection && this.context.epoch === connection.epoch) return;
    const old = this.context; this.context = null;
    if (old) {
      if (old.connection.active && old.connection.epoch === old.epoch) old.connection.clipboard('watch', { enabled: false }).catch(() => {});
      this.phone.watch(false, old.id).catch(() => {});
    }
    if (!usable) { this.report(this.enabled ? '连接当前电脑后自动同步，手机返回应用时读取新复制的文本。' : '共享剪贴板已关闭，请在设置中开启。'); return; }
    const context = { connection, epoch: connection.epoch, id: String(++this.generation), ready: false, revision: '', phoneRevision: null };
    this.context = context;
    this.report('正在准备共享剪贴板…');
    this.enqueue(context, async () => {
      const watched = await connection.clipboard('watch', { enabled: true });
      if (!this.current(context)) return;
      context.revision = watched.revision;
      const snapshot = await this.phone.watch(true, context.id);
      if (!this.current(context)) return;
      if (!snapshot.available) { this.report('等待应用获得前台焦点，以读取手机剪贴板。'); return; }
      await this.ready(context, snapshot);
    });
  }
  async ready(context, snapshot) {
    const previous = this.phoneBaseline;
    context.phoneRevision = snapshot.revision; this.phoneBaseline = snapshot; context.ready = true;
    const resume = this.resumeRead; this.resumeRead = false;
    this.report('正在与当前电脑共享文本剪贴板。');
    if (resume && previous && snapshot.revision !== previous.revision && validClipboardText(snapshot.text)) await this.publish(context, snapshot.text);
  }
  local(snapshot) {
    const context = this.context;
    if (!context || snapshot.context !== context.id || !this.current(context) || !snapshot.available) return;
    context.latestLocal = snapshot; const received = Date.now();
    this.enqueue(context, async () => {
      if (context.latestLocal !== snapshot || Date.now() - received > 1000) return;
      if (!context.ready) { await this.ready(context, snapshot); return; }
      const previous = this.phoneBaseline;
      context.phoneRevision = snapshot.revision; this.phoneBaseline = snapshot;
      if (!context.ready || !previous || previous.revision === snapshot.revision) return;
      if (validClipboardText(snapshot.text)) await this.publish(context, snapshot.text);
      else this.report('仅同步 1 至 4096 个字符的纯文本，当前内容未发送。');
    });
  }
  async publish(context, text) {
    const result = await context.connection.clipboard('set', { text, revision: context.revision });
    if (!this.current(context)) return;
    context.revision = result.revision;
    this.report(result.applied ? '手机文本已同步到当前电脑。' : '电脑剪贴板已有更新，本次手机文本未覆盖电脑内容。');
  }
  remote(message) {
    const context = this.context;
    if (!context || message.id !== this.hub.selectedId || message.epoch !== context.epoch || !this.current(context)) return;
    context.latestRemote = message; const received = Date.now();
    this.enqueue(context, async () => {
      if (context.latestRemote !== message || Date.now() - received > 1000) return;
      if (!newerClipboardRevision(context.revision, message.revision)) return;
      context.revision = message.revision;
      if (!context.ready || context.phoneRevision === null || !validClipboardText(message.text)) return;
      const result = await this.phone.write(message.text, context.id, context.phoneRevision);
      if (!this.current(context)) return;
      if (result.applied) { context.phoneRevision = result.revision; this.phoneBaseline = { available: true, revision: result.revision, text: message.text }; this.report('电脑文本已同步到手机，可切换应用后粘贴。'); }
      else this.report('手机剪贴板已有更新，保留手机当前内容。');
    });
  }
}
