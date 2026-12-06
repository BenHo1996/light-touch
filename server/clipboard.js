import { validClipboardText } from '../public/clipboard-protocol.js';

export class ClipboardRelay {
  constructor(bridge, input, permitted, send) {
    this.bridge = bridge; this.input = input; this.permitted = permitted; this.send = send;
    this.watchers = new Map(); this.monitoring = false;
    this.changed = value => {
      if (typeof value.revision !== 'string' || !/^\d{1,10}$/.test(value.revision)) return;
      this.broadcast(value.revision, validClipboardText(value.text) ? value.text : null);
    };
    bridge.on('clipboard', this.changed);
  }
  broadcast(revision, text, except) {
    for (const [session, watch] of this.watchers) {
      if (watch.revision === revision) continue;
      watch.revision = revision;
      if (session !== except && this.permitted(session, watch.epoch) && session.ws.bufferedAmount < 24000) this.send(session, { type: 'clipboardChanged', epoch: watch.epoch, revision, text });
    }
  }
  async monitor(enabled = this.watchers.size > 0) {
    const result = await this.bridge.send({ op: 'clipboardWatch', enabled });
    this.monitoring = enabled; this.bridge.clipboardWatching = enabled;
    return result;
  }
  unwatch(session) {
    if (!this.watchers.delete(session)) return;
    this.input.serial(async () => { if (!this.watchers.size && this.monitoring) await this.monitor(); }).catch(() => {});
  }
  watch(session, epoch, enabled) {
    return this.input.serial(async () => {
      if (!this.permitted(session, epoch)) throw new Error('剪贴板同步已停止，请重新选择电脑。');
      if (!enabled) this.watchers.delete(session);
      try {
        const result = await this.monitor(enabled || this.watchers.size > 0);
        if (enabled && this.permitted(session, epoch)) this.watchers.set(session, { epoch, revision: result.revision });
        else if (enabled) { if (!this.watchers.size) await this.monitor(false); throw new Error('剪贴板同步已停止。'); }
        return result;
      }
      catch (error) { this.watchers.delete(session); throw error; }
    });
  }
  set(session, epoch, text, revision) {
    const expires = Date.now() + 1000;
    return this.input.serial(async () => {
      if (!this.permitted(session, epoch) || this.watchers.get(session)?.epoch !== epoch || Date.now() > expires) throw new Error('剪贴板同步已停止，文本未写入电脑。');
      if (typeof revision !== 'string' || !/^\d{1,10}$/.test(revision)) throw new Error('剪贴板版本无效。');
      const result = await this.bridge.send({ op: 'clipboardSet', text, revision });
      if (!this.permitted(session, epoch)) return { applied: false, revision: result.revision };
      if (result.applied) this.broadcast(result.revision, text, session);
      return result;
    });
  }
  async close() {
    this.bridge.off('clipboard', this.changed); this.watchers.clear();
    await this.input.serial(async () => { if (this.monitoring) await this.monitor(); });
  }
}
