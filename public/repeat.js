export class PressRepeat {
  constructor(send, { interval = () => 1000, schedule = (fn, ms) => setTimeout(fn, ms), cancel = id => clearTimeout(id) } = {}) {
    this.send = send; this.interval = interval; this.schedule = schedule; this.cancel = cancel; this.current = null; this.busy = false;
  }
  start(value) {
    this.stop();
    const current = { value, timer: null }; this.current = current;
    this.tick(current);
  }
  run(current) {
    if (this.current !== current || this.busy) return;
    this.busy = true;
    let pending;
    try { pending = this.send(current.value); }
    catch { this.busy = false; if (this.current === current) this.stop(); return; }
    Promise.resolve(pending).catch(() => { if (this.current === current) this.stop(); }).finally(() => { this.busy = false; });
  }
  tick(current) {
    if (this.current !== current) return;
    this.run(current);
    if (this.current === current) current.timer = this.schedule(() => this.tick(current), Math.max(500, this.interval()));
  }
  stop() { if (this.current) this.cancel(this.current.timer); this.current = null; }
  finish() { this.stop(); }
}
