import fs from 'node:fs';
import path from 'node:path';

const events = new Set(['muteRequest', 'muteResult', 'audioState', 'audioObservation', 'audioFailure']);
const fields = ['request', 'muted', 'requested', 'beforeMuted', 'revision', 'volume', 'applied', 'available', 'source', 'device', 'code'];
export class Diagnostics {
  constructor(dataDir) { this.directory = path.join(dataDir, 'diagnostics'); this.file = path.join(this.directory, 'audio.jsonl'); this.failed = false; }
  write(event, details = {}) {
    if (!events.has(event)) return;
    const entry = { at: new Date().toISOString(), event };
    for (const key of fields) if (['string', 'number', 'boolean'].includes(typeof details[key])) entry[key] = typeof details[key] === 'string' ? details[key].slice(0, 50) : details[key];
    try {
      fs.mkdirSync(this.directory, { recursive: true });
      for (const name of fs.readdirSync(this.directory)) if (/^audio(?:\.[12])?\.jsonl$/.test(name)) {
        const file = path.join(this.directory, name);
        if (Date.now() - fs.statSync(file).mtimeMs > 7 * 86400000) fs.unlinkSync(file);
      }
      if (fs.existsSync(this.file) && fs.statSync(this.file).size > 256 * 1024) {
        const oldest = path.join(this.directory, 'audio.2.jsonl'), prior = path.join(this.directory, 'audio.1.jsonl');
        if (fs.existsSync(oldest)) fs.unlinkSync(oldest);
        if (fs.existsSync(prior)) fs.renameSync(prior, oldest);
        fs.renameSync(this.file, prior);
      }
      fs.appendFileSync(this.file, `${JSON.stringify(entry)}\n`, { mode: 0o600 }); this.failed = false;
    } catch { this.failed = true; }
  }
  read() {
    const entries = [];
    for (const name of ['audio.2.jsonl', 'audio.1.jsonl', 'audio.jsonl']) {
      const file = path.join(this.directory, name);
      try {
        if (Date.now() - fs.statSync(file).mtimeMs <= 7 * 86400000) for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
          if (!line) continue;
          const value = JSON.parse(line);
          if (events.has(value.event)) entries.push(value);
        }
      } catch {}
    }
    return { entries: entries.slice(-300), failed: this.failed };
  }
  clear() {
    for (const name of ['audio.jsonl', 'audio.1.jsonl', 'audio.2.jsonl']) {
      const file = path.join(this.directory, name);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    this.failed = false;
  }
}
