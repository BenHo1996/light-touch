export class PressRepeat {
  constructor(send, { delay = 350, interval = () => 250, schedule = (fn, ms) => setTimeout(fn, ms), cancel = id => clearTimeout(id) } = {}) {
    this.send = send; this.delay = delay; this.interval = interval; this.schedule = schedule; this.cancel = cancel; this.current = null; this.busy = false;
  }
  start(value) {
    this.stop();
    const current = { value, timer: null, started: false }; this.current = current;
    current.timer = this.schedule(() => this.tick(current), this.delay);
  }
  run(current) {
    if (this.current !== current || this.busy) return;
    this.busy = true; current.started = true;
    Promise.resolve().then(() => this.current === current ? this.send(current.value) : undefined).catch(() => this.stop()).finally(() => { this.busy = false; });
  }
  tick(current) {
    if (this.current !== current) return;
    this.run(current);
    current.timer = this.schedule(() => this.tick(current), Math.max(125, this.interval()));
  }
  stop() { if (this.current) this.cancel(this.current.timer); this.current = null; }
  finish() { const current = this.current; this.stop(); return current && !current.started ? current.value : null; }
}
