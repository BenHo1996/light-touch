export const defaultSettings = Object.freeze({ sensitivity: 1.4, pointerAcceleration: true, scrollSpeed: 1.5, zoomSpeed: 1, reverseScrollX: false, reverseScrollY: false, tap: true, tapDelayMs: 250, drag: true, edgeMove: false, edgeRangePercent: 10, verticalScroll: 'doubleTap', horizontal: 'navigate', reverseNavigation: false });
export const tapDelayOptions = Object.freeze([150, 200, 250, 300, 350]);

const pointerAccelerationProfile = { slowSpeed: 0.12, fullSpeed: 1.2, maxGain: 2.5, pauseMs: 120, sampleFloorMs: 8, riseMs: 40, fallMs: 24 };
const edgeSteeringProfile = Object.freeze({ threshold: 3, referenceSpeed: 0.18, maxRatio: Math.sqrt(3), sampleWindowMs: 64, smoothingMs: 24, holdMs: 32, settleMs: 96 });
const tapProfile = Object.freeze({ durationMs: 320, range: 48 });

export function normalizeTapDelayMs(value) {
  return tapDelayOptions.includes(value) ? value : defaultSettings.tapDelayMs;
}

export function normalizeGestureSettings(value = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const settings = { ...defaultSettings, ...source };
  for (const [key, minimum, maximum] of [['sensitivity', 0.4, 5], ['scrollSpeed', 0.5, 10], ['zoomSpeed', 0.5, 5]]) {
    settings[key] = Number.isFinite(source[key]) ? Math.max(minimum, Math.min(maximum, source[key])) : defaultSettings[key];
  }
  settings.pointerAcceleration = typeof source.pointerAcceleration === 'boolean' ? source.pointerAcceleration : defaultSettings.pointerAcceleration;
  settings.tapDelayMs = normalizeTapDelayMs(source.tapDelayMs);
  for (const key of ['reverseScrollX', 'reverseScrollY']) {
    settings[key] = typeof source[key] === 'boolean' ? source[key] : source.natural === false;
  }
  delete settings.natural;
  return settings;
}

export function normalizeEdgeRangePercent(value) {
  return Number.isFinite(value) ? Math.max(5, Math.min(30, Math.round(value / 5) * 5)) : defaultSettings.edgeRangePercent;
}

export class GestureMachine {
  constructor(emit, settings = {}, timers = {}) {
    this.emit = emit;
    this.settings = normalizeGestureSettings(settings);
    this.now = timers.now || (() => performance.now());
    this.schedule = timers.setTimeout || ((fn, delay) => setTimeout(fn, delay));
    this.unschedule = timers.clearTimeout || (id => clearTimeout(id));
    this.points = new Map();
    this.mode = 'idle'; this.timer = null;
    this.pendingTap = null; this.tapTimer = null;
    this.bounds = null; this.edge = null; this.edgeTimer = null; this.edgeState = 'idle'; this.edgeLatched = false; this.history = [];
    this.resetPointerMotion();
  }
  clearTimer() { if (this.timer !== null) this.unschedule(this.timer); this.timer = null; }
  clearPendingTap() {
    if (this.tapTimer !== null) this.unschedule(this.tapTimer);
    this.tapTimer = null; this.pendingTap = null;
  }
  sendPendingTap() {
    const tap = this.pendingTap;
    this.clearPendingTap();
    if (tap && this.settings.tap) this.emit({ op: 'click', button: 'left' });
  }
  deferTap(x, y) {
    this.clearPendingTap();
    const tap = { at: this.now(), x, y, intervalMs: normalizeTapDelayMs(this.settings.tapDelayMs) };
    this.pendingTap = tap;
    this.tapTimer = this.schedule(() => {
      if (this.pendingTap !== tap) return;
      if (this.mode !== 'idle' || this.points.size) { this.clearPendingTap(); return; }
      this.sendPendingTap();
    }, tap.intervalMs);
  }
  resetPointerMotion(at = this.now()) { this.pointerMotion = { at, x: 0, y: 0, gain: 1 }; }
  pointerMultiplier(dx, dy, at) {
    if (!dx && !dy) return 1;
    const motion = this.pointerMotion;
    const profile = pointerAccelerationProfile;
    const elapsed = at - motion.at;
    const reversed = dx * motion.x + dy * motion.y < 0;
    motion.at = at; motion.x = dx; motion.y = dy;
    if (!this.settings.pointerAcceleration || !['move', 'drag'].includes(this.mode) || this.edgeState === 'active' || elapsed <= 0 || elapsed >= profile.pauseMs || reversed) {
      motion.gain = 1; return 1;
    }
    const speed = Math.hypot(dx, dy) / Math.max(profile.sampleFloorMs, elapsed);
    if (speed <= profile.slowSpeed) { motion.gain = 1; return 1; }
    const target = 1 + (profile.maxGain - 1) * Math.min(1, (speed - profile.slowSpeed) / (profile.fullSpeed - profile.slowSpeed));
    const duration = target > motion.gain ? profile.riseMs : profile.fallMs;
    const response = -Math.expm1(-elapsed / duration);
    // Applying the average gain over the sample keeps steady swipes consistent across sample rates.
    const average = target + (motion.gain - target) * duration * response / elapsed;
    motion.gain += (target - motion.gain) * response;
    return Math.max(1, Math.min(profile.maxGain, average));
  }
  scrollDirection(axis) { return this.settings[axis === 'x' ? 'reverseScrollX' : 'reverseScrollY'] ? -1 : 1; }
  scrollCommand(dx, dy) {
    const speed = this.settings.scrollSpeed;
    return {
      op: 'scroll',
      x: this.mode === 'scrollX' ? -dx * speed * this.scrollDirection('x') : 0,
      y: this.mode === 'scrollY' ? dy * speed * this.scrollDirection('y') : 0
    };
  }
  setBounds(bounds) {
    const next = bounds && ['left', 'top', 'width', 'height'].every(key => Number.isFinite(bounds[key])) && bounds.width > 0 && bounds.height > 0
      ? { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height } : null;
    if (JSON.stringify(next) === JSON.stringify(this.bounds)) return;
    this.cancel(); this.bounds = next;
  }
  edgePosition(x, y, margin = 0) {
    if (!this.bounds) return null;
    const { left, top, width, height } = this.bounds;
    const band = Math.min(width, height) * normalizeEdgeRangePercent(this.settings.edgeRangePercent) / 100 + margin;
    return { outside: x < left || y < top || x > left + width || y > top + height, left: x <= left + band, right: x >= left + width - band, top: y <= top + band, bottom: y >= top + height - band };
  }
  edgeReturnTolerance() {
    const shortSide = this.bounds ? Math.min(this.bounds.width, this.bounds.height) : 0;
    return Math.max(24, Math.min(48, shortSide * 0.06));
  }
  edgeProjection(side, point) {
    return side === 'left' ? -point.x : side === 'right' ? point.x : side === 'top' ? -point.y : point.y;
  }
  setEdgeState(state) {
    if (state === this.edgeState) return;
    if (state === 'active' || this.edgeState === 'active') this.resetPointerMotion();
    this.edgeState = state; this.onEdgeState?.(state);
  }
  stopEdge(state = 'idle', latch = false) {
    if (this.edgeTimer !== null) this.unschedule(this.edgeTimer);
    this.edgeTimer = null; this.edge = null;
    if (latch) this.edgeLatched = true;
    this.setEdgeState(state);
  }
  edgeValid(edge) {
    return this.edge === edge && this.settings.edgeMove === true && ['move', 'drag', 'scrollX', 'scrollY'].includes(this.mode) && this.points.size === 1 && this.points.has(edge.id);
  }
  updateEdgeSteering(edge, point, at) {
    const profile = edgeSteeringProfile, now = this.now();
    const position = point[edge.steerAxis], previous = edge.steerSamples.at(-1);
    if (!Number.isFinite(at)) at = now;
    if (at < previous.at || now - at > profile.settleMs) {
      edge.steerSamples = [{ at: now, position }]; edge.steerOrigin = position;
      edge.steerEngaged = false; edge.steerTarget = 0; edge.steerRatio = 0;
      edge.steerLastDelta = 0; edge.steerMovedAt = -Infinity;
      return;
    }
    if (at === previous.at) return;
    const delta = position - previous.position;
    const reversed = delta * edge.steerLastDelta < 0 && Math.abs(delta) >= profile.threshold;
    if (reversed) edge.steerSamples = [previous];
    edge.steerSamples.push({ at, position });
    const cutoff = at - profile.sampleWindowMs;
    while (edge.steerSamples.length > 2 && edge.steerSamples[1].at <= cutoff) edge.steerSamples.shift();
    if (!delta) return;
    if (!edge.steerEngaged) {
      if (Math.abs(position - edge.steerOrigin) < profile.threshold) return;
      if (!edge.steering) {
        const normal = edge.steerAxis === 'y' ? edge.x : edge.y;
        edge.steerRatio = Math.max(-profile.maxRatio, Math.min(profile.maxRatio, edge[edge.steerAxis] / Math.abs(normal)));
      }
      edge.steering = true; edge.steerEngaged = true;
    }
    let first = edge.steerSamples[0];
    if (first.at < cutoff) {
      const next = edge.steerSamples[1];
      first = { at: cutoff, position: first.position + (next.position - first.position) * (cutoff - first.at) / (next.at - first.at) };
    }
    const velocity = (position - first.position) / (at - first.at);
    edge.steerTarget = Math.max(-profile.maxRatio, Math.min(profile.maxRatio, velocity / profile.referenceSpeed));
    edge.steerLastDelta = delta; edge.steerMovedAt = Math.min(now, at);
  }
  edgeDirection(edge, now, gap) {
    if (!edge.steering) return edge;
    const profile = edgeSteeringProfile, age = now - edge.steerMovedAt;
    if (age >= profile.settleMs) {
      if (edge.steerEngaged) {
        const position = this.points.get(edge.id)[edge.steerAxis];
        edge.steerSamples = [{ at: now, position }]; edge.steerOrigin = position;
        edge.steerEngaged = false; edge.steerLastDelta = 0;
      }
      edge.steerTarget = 0; edge.steerRatio = 0;
    } else {
      const fade = Math.min(1, (profile.settleMs - age) / (profile.settleMs - profile.holdMs));
      const target = edge.steerTarget * fade;
      edge.steerRatio += (target - edge.steerRatio) * -Math.expm1(-gap / profile.smoothingMs);
    }
    if (!edge.steerRatio) edge[edge.steerAxis === 'x' ? 'remainderX' : 'remainderY'] = 0;
    const length = Math.hypot(1, edge.steerRatio);
    // Normalize both axes together so steering preserves the configured travel speed.
    const normal = (edge.side === 'left' || edge.side === 'top' ? -1 : 1) / length;
    const tangent = edge.steerRatio / length;
    return edge.steerAxis === 'y' ? { x: normal, y: tangent } : { x: tangent, y: normal };
  }
  edgeTick(edge) {
    this.edgeTimer = null;
    if (!this.edgeValid(edge)) { this.stopEdge(); return; }
    const now = this.now(), elapsed = now - edge.started, gap = now - edge.lastTick;
    if (gap > 250 || gap < 0) { this.stopEdge('limited', true); return; }
    const sensitivity = Math.max(0.4, Math.min(5, Number(this.settings.sensitivity) || 1.4));
    const scrolling = edge.operation === 'scroll';
    const multiplier = scrolling ? Math.max(0.5, Math.min(10, Number(this.settings.scrollSpeed) || 1.5)) : sensitivity;
    const speed = Math.min(scrolling ? 5000 : 900, (150 + 350 * Math.min(1, elapsed / 500)) * multiplier);
    const step = Math.min(32, gap) * speed / 1000;
    const direction = edge.operation === 'move' ? this.edgeDirection(edge, now, gap) : edge;
    edge.remainderX += direction.x * step; edge.remainderY += direction.y * step;
    const x = Math.trunc(edge.remainderX), y = Math.trunc(edge.remainderY);
    edge.remainderX -= x; edge.remainderY -= y; edge.lastTick = now;
    if (x || y) {
      if (edge.operation === 'scroll') {
        this.emit({ op: 'scroll', x: edge.axis === 'x' ? -x * this.scrollDirection('x') : 0, y: edge.axis === 'y' ? y * this.scrollDirection('y') : 0 });
      }
      else this.emit({ op: 'move', x, y });
    }
    if (this.edgeValid(edge)) this.edgeTimer = this.schedule(() => this.edgeTick(edge), 16);
  }
  waitForEdge(edge) {
    if (this.edgeTimer !== null) this.unschedule(this.edgeTimer);
    edge.requested = this.now();
    this.edge = edge; this.setEdgeState('waiting');
    this.edgeTimer = this.schedule(() => {
      this.edgeTimer = null;
      if (!this.edgeValid(edge)) { this.stopEdge(); return; }
      if (this.now() - edge.requested > 400) { this.stopEdge('limited', true); return; }
      edge.started = this.now(); edge.lastTick = edge.started;
      if (edge.operation === 'move') {
        edge.steerAxis = edge.side === 'left' || edge.side === 'right' ? 'y' : 'x';
        edge.steerOrigin = this.points.get(edge.id)[edge.steerAxis];
        edge.steerSamples = [{ at: edge.started, position: edge.steerOrigin }];
        edge.steering = false; edge.steerEngaged = false; edge.steerRatio = 0; edge.steerTarget = 0;
        edge.steerLastDelta = 0; edge.steerMovedAt = -Infinity;
      }
      this.setEdgeState('active');
      if (this.edgeValid(edge)) this.edgeTimer = this.schedule(() => this.edgeTick(edge), 16);
    }, 150);
  }
  updateEdge(id, point, dx, dy, at) {
    if (!this.settings.edgeMove || !['move', 'drag', 'scrollX', 'scrollY'].includes(this.mode) || !this.bounds) { this.stopEdge(); return; }
    const tolerance = this.edgeReturnTolerance();
    const position = this.edgePosition(point.x, point.y, this.edge ? tolerance : 0);
    if (position.outside) { this.stopEdge('idle', true); return; }
    if (this.edge) {
      const edge = this.edge;
      const projection = this.edgeProjection(edge.side, point);
      edge.peak = Math.max(edge.peak, projection);
      if (!position[edge.side] || edge.peak - projection > tolerance) {
        this.stopEdge('idle', true); this.history = [];
        const triggerPosition = this.edgePosition(point.x, point.y);
        this.edgeLatched = triggerPosition.left || triggerPosition.right || triggerPosition.top || triggerPosition.bottom;
      } else if (this.edgeState === 'active' && edge.operation === 'move') {
        this.updateEdgeSteering(edge, point, at);
      }
      return;
    }
    if (!(position.left || position.right || position.top || position.bottom)) {
      this.edgeLatched = false; this.stopEdge(); return;
    }
    if (this.edgeLatched || (!dx && !dy)) return;
    const now = this.now();
    const recent = this.history.filter(sample => now - sample.at <= 600);
    const totalX = recent.reduce((sum, sample) => sum + sample.x, 0), totalY = recent.reduce((sum, sample) => sum + sample.y, 0);
    const length = Math.hypot(totalX, totalY);
    if (length < 8) return;
    const x = totalX / length, y = totalY / length;
    const axis = this.mode === 'scrollY' ? 'y' : this.mode === 'scrollX' ? 'x' : null;
    const candidates = [['left', -x, 'x'], ['right', x, 'x'], ['top', -y, 'y'], ['bottom', y, 'y']]
      .filter(([side, outward, sideAxis]) => position[side] && outward > 0.25 && (!axis || sideAxis === axis))
      .sort((a, b) => b[1] - a[1]);
    if (!candidates.length) return;
    const side = candidates[0][0];
    this.waitForEdge({ id, x: axis === 'y' ? 0 : x, y: axis === 'x' ? 0 : y, axis, side, peak: this.edgeProjection(side, point), operation: axis ? 'scroll' : 'move', remainderX: 0, remainderY: 0 });
  }
  down(id, x, y, at = this.now()) {
    if (this.points.has(id)) return;
    this.stopEdge();
    this.resetPointerMotion(at);
    this.points.set(id, { x, y, startX: x, startY: y });
    if (this.points.size === 1 && this.mode === 'idle') {
      this.history = []; this.edgeLatched = false;
      const now = this.now(), previousTap = this.pendingTap;
      const canScrollFromTap = this.settings.tap && this.settings.verticalScroll !== 'twoFinger' && previousTap && now - previousTap.at < previousTap.intervalMs && Math.hypot(x - previousTap.x, y - previousTap.y) <= tapProfile.range;
      if (canScrollFromTap) this.clearPendingTap(); else this.sendPendingTap();
      this.mode = canScrollFromTap ? 'doubleTapPending' : 'pending'; this.started = now;
      if (this.settings.drag && !canScrollFromTap) this.timer = this.schedule(() => {
        this.timer = null;
        if (this.mode === 'pending' && this.points.size === 1) {
          this.mode = 'drag'; this.emit({ op: 'button', button: 'left', down: true });
        }
      }, 480);
    } else if (this.points.size === 2 && this.mode !== 'blocked') {
      this.clearPendingTap();
      this.clearTimer();
      this.multiTapAllowed = this.mode === 'pending';
      if (this.mode === 'drag') this.emit({ op: 'button', button: 'left', down: false });
      this.mode = 'multiPending'; this.multiStarted = this.now();
      for (const p of this.points.values()) { p.startX = p.x; p.startY = p.y; }
      this.multiStart = this.centroid(); this.last = this.multiStart; this.multiMotion = 0;
      this.startDistance = this.distance(); this.lastDistance = this.startDistance; this.zoomRemainder = 0; this.firstMultiMotionAt = null;
    } else if (this.points.size > 2) {
      this.clearPendingTap();
      this.clearTimer();
      if (this.mode === 'drag') this.emit({ op: 'button', button: 'left', down: false });
      this.mode = 'blocked';
    }
  }
  centroid() {
    const values = [...this.points.values()];
    return { x: values.reduce((sum, p) => sum + p.x, 0) / values.length, y: values.reduce((sum, p) => sum + p.y, 0) / values.length };
  }
  distance() { const [a, b] = this.points.values(); return Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)); }
  move(id, x, y, at = this.now()) {
    const point = this.points.get(id);
    if (!point) return;
    const dx = x - point.x, dy = y - point.y;
    point.x = x; point.y = y;
    if (this.mode === 'blocked') return;
    if (this.points.size === 1) {
      const now = this.now();
      this.history = this.history.filter(sample => now - sample.at <= 600);
      const previous = this.history.at(-1);
      if (previous && Math.hypot(dx, dy) >= 12 && dx * previous.x + dy * previous.y < 0) this.history = [];
      if (dx || dy) this.history.push({ x: dx, y: dy, at: now });
      let movement;
      if (this.mode === 'doubleTapPending') {
        const totalX = x - point.startX, totalY = y - point.startY;
        const ax = Math.abs(totalX), ay = Math.abs(totalY);
        let axis = ay >= 12 && ay >= ax * 1.35 ? 'y' : ax >= 12 && ax >= ay * 1.35 ? 'x' : null;
        if (!axis && Math.hypot(totalX, totalY) >= 16) axis = ay >= ax ? 'y' : 'x';
        if (axis) {
          this.clearTimer(); this.mode = axis === 'y' ? 'scrollY' : 'scrollX'; this.last = { x, y };
          this.onScrollStart?.(axis === 'y' ? 'vertical' : 'horizontal');
          movement = this.scrollCommand(totalX, totalY);
        }
      } else if (this.mode === 'scrollY' || this.mode === 'scrollX') {
        movement = this.scrollCommand(dx, dy);
      }
      if (this.mode === 'pending' && Math.hypot(x - point.startX, y - point.startY) >= 5) {
        this.clearTimer(); this.mode = 'move';
        movement = { op: 'move', x: (x - point.startX) * this.settings.sensitivity, y: (y - point.startY) * this.settings.sensitivity };
      } else if (!movement && (this.mode === 'move' || this.mode === 'drag')) {
        movement = { op: 'move', x: dx * this.settings.sensitivity, y: dy * this.settings.sensitivity };
      }
      this.updateEdge(id, point, dx, dy, at);
      const multiplier = this.pointerMultiplier(dx, dy, at);
      if (this.edgeState === 'active') movement = null;
      else if (movement?.op === 'move') { movement.x *= multiplier; movement.y *= multiplier; }
      if (movement) this.emit(movement);
      return;
    }
    if (this.points.size !== 2) return;
    this.multiMotion = Math.max(this.multiMotion, ...[...this.points.values()].map(p => Math.hypot(p.x - p.startX, p.y - p.startY)));
    const center = this.centroid();
    const distance = this.distance();
    const totalX = center.x - this.multiStart.x, totalY = center.y - this.multiStart.y;
    if (this.mode === 'multiPending') {
      const ax = Math.abs(totalX), ay = Math.abs(totalY);
      if (this.multiMotion >= 3) this.firstMultiMotionAt ??= this.now();
      const bothMoved = [...this.points.values()].every(p => Math.hypot(p.x - p.startX, p.y - p.startY) >= 3);
      if (!bothMoved && (this.firstMultiMotionAt === null || this.now() - this.firstMultiMotionAt < 40)) return;
      if (Math.abs(distance - this.startDistance) >= Math.max(12, this.startDistance * 0.12) && Math.abs(distance - this.startDistance) > Math.hypot(totalX, totalY) * 1.6) {
        this.mode = 'zoom'; this.lastDistance = this.startDistance;
      } else if (Math.max(ax, ay) >= 8 && (Math.max(ax, ay) > Math.min(ax, ay) * 1.4 || Math.max(ax, ay) > 18)) {
        this.mode = ax > ay ? (this.settings.horizontal === 'navigate' ? 'navigate' : 'scrollX') : this.settings.verticalScroll === 'doubleTap' ? 'blocked' : 'scrollY';
        this.last = this.multiStart;
        if (this.mode === 'scrollY' || this.mode === 'scrollX') this.onScrollStart?.(this.mode === 'scrollY' ? 'vertical' : 'horizontal');
      }
    }
    if (this.mode === 'zoom') {
      this.zoomRemainder += Math.log(distance / this.lastDistance) * this.settings.zoomSpeed;
      this.lastDistance = distance;
      const steps = Math.max(-6, Math.min(6, Math.trunc(this.zoomRemainder / 0.12)));
      if (steps) { this.zoomRemainder -= steps * 0.12; this.emit({ op: 'zoom', steps }); }
    }
    if (this.mode === 'scrollY' || this.mode === 'scrollX') {
      this.emit(this.scrollCommand(center.x - this.last.x, center.y - this.last.y));
    }
    if (this.mode !== 'multiPending') this.last = center;
  }
  up(id, x, y, at = this.now()) {
    if (!this.points.has(id)) return;
    this.move(id, x, y, at);
    this.stopEdge();
    this.clearTimer();
    if (this.points.size === 2) {
      if (this.mode === 'multiPending' && this.multiTapAllowed && this.now() - this.multiStarted < 320 && this.multiMotion < 8 && this.settings.tap) this.emit({ op: 'click', button: 'right' });
      if (this.mode === 'navigate') {
        const center = this.centroid();
        const dx = center.x - this.multiStart.x, dy = center.y - this.multiStart.y;
        if (Math.abs(dx) >= 65 && Math.abs(dy) <= Math.max(24, Math.abs(dx) * 0.4)) {
          const back = this.settings.reverseNavigation ? dx > 0 : dx < 0;
          this.emit({ op: 'shortcut', name: back ? 'back' : 'forward' });
        }
      }
      this.mode = 'blocked';
    } else if (this.points.size === 1) {
      if (this.mode === 'drag') this.emit({ op: 'button', button: 'left', down: false });
      if (['pending', 'doubleTapPending'].includes(this.mode) && this.now() - this.started < tapProfile.durationMs && this.settings.tap) {
        if (this.mode === 'doubleTapPending') {
          this.emit({ op: 'click', button: 'left' });
          this.emit({ op: 'click', button: 'left' });
        } else if (this.settings.verticalScroll !== 'twoFinger') this.deferTap(x, y);
        else this.emit({ op: 'click', button: 'left' });
      }
    }
    this.points.delete(id);
    if (!this.points.size) { this.mode = 'idle'; this.resetPointerMotion(); }
  }
  cancel() {
    this.clearPendingTap();
    this.clearTimer();
    this.stopEdge(); this.resetPointerMotion(); this.history = []; this.edgeLatched = false;
    if (this.mode === 'drag') this.emit({ op: 'button', button: 'left', down: false });
    this.points.clear(); this.mode = 'idle';
  }
}
