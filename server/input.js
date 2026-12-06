import Ajv from 'ajv';

export const KEYS = Object.freeze({
  Escape: 27, Tab: 9, Enter: 13, Backspace: 8, Delete: 46, Space: 32, f: 70,
  ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
  Home: 36, End: 35, PageUp: 33, PageDown: 34,
  Control: 17, Alt: 18, Shift: 16,
  BrowserBack: 166, BrowserForward: 167, BrowserRefresh: 168,
  a: 65, c: 67, v: 86, x: 88, z: 90, y: 89
});
export const MEDIA_KEYS = Object.freeze({ playPause: 0xB3, previous: 0xB1, next: 0xB0, stop: 0xB2, mute: 0xAD, volumeDown: 0xAE, volumeUp: 0xAF });
const SHORTCUTS = Object.freeze({
  copy: ['Control', 'c'], paste: ['Control', 'v'], cut: ['Control', 'x'],
  selectAll: ['Control', 'a'], undo: ['Control', 'z'], redo: ['Control', 'y'],
  switchWindow: ['Alt', 'Tab'], previousWindow: ['Alt', 'Shift', 'Tab'],
  back: ['BrowserBack'], forward: ['BrowserForward'], refresh: ['BrowserRefresh']
});
const shape = (op, properties = {}) => ({ type: 'object', properties: { op: { const: op }, ...properties }, required: ['op', ...Object.keys(properties)], additionalProperties: false });
const choices = values => ({ type: 'string', enum: values });
const button = choices(['left', 'right']);
const generation = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const schema = new Ajv({ strict: true }).compile({ oneOf: [
  ...['move', 'scroll'].map(op => shape(op, Object.fromEntries(['x', 'y'].map(axis => [axis, { type: 'integer', minimum: op === 'move' ? -2000 : -2400, maximum: op === 'move' ? 2000 : 2400 }])))),
  shape('click', { button }), shape('button', { button, down: { type: 'boolean' } }),
  shape('zoom', { steps: { type: 'integer', minimum: -6, maximum: 6, not: { const: 0 } } }),
  shape('modifier', { key: choices(['Control', 'Alt', 'Shift']), down: { type: 'boolean' } }),
  shape('key', { key: choices(Object.keys(KEYS).filter(key => !['Control', 'Alt', 'Shift', 'a', 'c', 'v', 'x', 'z', 'y'].includes(key))) }),
  shape('shortcut', { name: choices(Object.keys(SHORTCUTS)) }),
  shape('media', { action: choices(Object.keys(MEDIA_KEYS)) }),
  shape('audioState'), shape('audioMute', { muted: { type: 'boolean' }, revision: { type: 'integer', minimum: 0, maximum: 2147483647 } }),
  shape('window', { previous: { type: 'boolean' } }),
  shape('videoConfirm', { generation, click: { type: 'boolean' } }),
  shape('video', { generation, key: choices(['ArrowLeft', 'ArrowRight', 'Space', 'f']) }),
  shape('text', { text: { type: 'string', minLength: 1, maxLength: 4096, pattern: '^[^\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]*$' } })
] });
export function validateCommand(command) {
  return Boolean(schema(command)) && (command.op !== 'text' || (command.text.length <= 4096 && command.text.isWellFormed()));
}

export class InputController {
  constructor(bridge, diagnostics) { this.bridge = bridge; this.diagnostics = diagnostics; this.owners = new Map(); this.queue = Promise.resolve(); this.requestId = 0; }
  serial(task) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }
  async hold(session, resource, down) {
    const owners = this.owners.get(resource) || new Set();
    const [kind, value] = resource.split(':');
    const command = kind === 'key' ? { op: 'key', code: KEYS[value], down } : { op: 'button', button: value, down };
    if (down && !owners.has(session.id)) {
      if (owners.size === 0) await this.bridge.send(command);
      owners.add(session.id); session.held.add(resource); this.owners.set(resource, owners);
    } else if (!down && owners.has(session.id)) {
      if (owners.size === 1) await this.bridge.send(command);
      owners.delete(session.id); session.held.delete(resource);
      if (!owners.size) this.owners.delete(resource);
    }
  }
  release(session) {
    session.video = null;
    return this.serial(async () => {
      for (const resource of [...session.held]) {
        try { await this.hold(session, resource, false); } catch {
          this.owners.get(resource)?.delete(session.id); session.held.delete(resource);
        }
      }
    });
  }
  execute(session, command, permitted) {
    const expires = Date.now() + 250;
    return this.serial(async () => {
      if (!permitted()) throw new Error('控制权限已失效，请重新选择设备。');
      if (['move', 'scroll', 'zoom'].includes(command.op) && Date.now() > expires) return;
      const { op } = command;
      if (['video', 'videoConfirm'].includes(op) && Date.now() > expires) return { cancelled: true };
      if (['window', 'audioMute'].includes(op) && Date.now() > expires) throw new Error('操作已过期，请重新操作。');
      if (op === 'audioState') return this.bridge.send({ op: 'audioState' });
      if (op === 'audioMute') {
        const request = ++this.requestId;
        this.diagnostics?.write('muteRequest', { request, requested: command.muted, revision: command.revision });
        try {
          const before = await this.bridge.send({ op: 'audioState' });
          if (!permitted() || Date.now() > expires) throw new Error('静音操作已取消，请重新操作。');
          const result = await this.bridge.send({ op: 'audioMute', muted: command.muted, revision: command.revision });
          this.diagnostics?.write('muteResult', { request, requested: command.muted, beforeMuted: before.muted, ...result });
          return result;
        } catch (error) { this.diagnostics?.write('audioFailure', { request, source: 'request' }); throw error; }
      }
      if (op === 'window' || op === 'shortcut' && ['switchWindow', 'previousWindow'].includes(command.name)) {
        session.video = null;
        for (const resource of [...session.held]) await this.hold(session, resource, false);
        if (!permitted()) throw new Error('控制权限已失效。');
        return this.bridge.send({ op: 'windowCycle', previous: op === 'window' ? command.previous : command.name === 'previousWindow' });
      }
      if (op === 'videoConfirm') {
        if (session.videoGeneration !== command.generation) return { cancelled: true };
        if (this.owners.size) throw new Error('请先释放按键与鼠标按钮，再确认视频焦点。');
        if (command.click) {
          await this.hold(session, 'button:left', true);
          await this.hold(session, 'button:left', false);
        }
        if (!permitted() || session.videoGeneration !== command.generation) return { cancelled: true };
        let target;
        try { target = await this.bridge.send({ op: 'videoCapture' }); }
        catch (error) { session.video = null; return { cancelled: true, error: error.message }; }
        if (!permitted() || session.videoGeneration !== command.generation) return { cancelled: true };
        session.video = { ...target, generation: command.generation };
        return { confirmed: true };
      }
      if (op === 'video') {
        if (session.videoGeneration !== command.generation) return { cancelled: true };
        if (!session.video || session.video.generation !== command.generation) return { cancelled: true };
        if (this.owners.size) throw new Error('视频操作前请释放修饰键与鼠标按钮。');
        try { return await this.bridge.send({ op: 'videoKey', code: KEYS[command.key], window: session.video.window, process: session.video.process }); }
        catch (error) { session.video = null; return { cancelled: true, error: error.message }; }
      }
      if (op === 'media') {
        if (Date.now() > expires) throw new Error('媒体操作已过期，请重新点击。');
        if (command.action === 'mute') {
          const before = await this.bridge.send({ op: 'audioState' });
          if (!permitted() || Date.now() > expires) throw new Error('静音操作已取消。');
          this.diagnostics?.write('muteRequest', { request: ++this.requestId, requested: !before.muted, revision: before.revision, source: 'legacy' });
          const result = await this.bridge.send({ op: 'audioMute', muted: !before.muted, revision: before.revision });
          this.diagnostics?.write('muteResult', { request: this.requestId, beforeMuted: before.muted, ...result, source: 'legacy' });
          return result;
        }
        return this.bridge.send({ op: 'media', code: MEDIA_KEYS[command.action] });
      }
      if (op === 'button') return this.hold(session, `button:${command.button}`, command.down);
      if (op === 'modifier') return this.hold(session, `key:${command.key}`, command.down);
      if (op === 'click') {
        if (this.owners.get(`button:${command.button}`)?.size) throw new Error('请先结束拖动，再点击鼠标按钮。');
        await this.hold(session, `button:${command.button}`, true);
        await this.hold(session, `button:${command.button}`, false);
      } else if (op === 'key' || op === 'shortcut') {
        const keys = op === 'key' ? [command.key] : SHORTCUTS[command.name];
        const added = keys.filter(key => !session.held.has(`key:${key}`));
        try { for (const key of added) await this.hold(session, `key:${key}`, true); }
        finally { for (const key of added.toReversed()) await this.hold(session, `key:${key}`, false); }
      } else if (op === 'zoom') {
        if (session.held.has('key:Alt') || session.held.has('key:Shift')) throw new Error('缩放前请释放 Alt 和 Shift。');
        const held = session.held.has('key:Control');
        try { await this.hold(session, 'key:Control', true); if (!permitted()) throw new Error('控制权限已失效，请重新选择设备。'); await this.bridge.send({ op: 'scroll', x: 0, y: command.steps * 120 }); }
        finally { if (!held) await this.hold(session, 'key:Control', false); }
      } else if (op === 'text') {
        if ([...session.held].some(resource => resource.startsWith('key:'))) throw new Error('发送文字前，请释放 Ctrl、Alt 和 Shift。');
        await this.bridge.send({ op: 'text', text: command.text.replace(/\r\n?/g, '\n') });
      } else await this.bridge.send(command);
    });
  }
}
