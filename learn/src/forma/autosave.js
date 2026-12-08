import { sameValue } from './history.js';
import { hasOpenTransform, onTransformEnd } from './transform-session.js';

/** Start a persistence step only after the engine has finished any modal preview. */
export async function afterTransform(engine, task) {
  while (hasOpenTransform(engine)) {
    await new Promise(resolve => {
      const unsubscribe = onTransformEnd(engine, () => { unsubscribe(); resolve(); });
    });
  }
  return task();
}

/** Debounce document edits and serialize calls to the project's persistence function. */
export class FormaAutosave {
  constructor({ engine, persist, delayMs = 750, maxEdits = Infinity,
    setTimer = setTimeout, clearTimer = clearTimeout }) {
    if (!Number.isFinite(delayMs) || delayMs < 0) throw new RangeError('Autosave delay must be non-negative');
    if (maxEdits !== Infinity && (!Number.isInteger(maxEdits) || maxEdits < 1)) {
      throw new RangeError('Autosave edit limit must be a positive integer');
    }
    this.engine = engine;
    this.persist = persist;
    this.delayMs = delayMs;
    this.maxEdits = maxEdits;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.status = Object.freeze({ status: 'idle', error: null });
    this.listeners = new Set();
    this.timer = null;
    this.inFlight = null;
    this.revision = 0;
    this.savedRevision = 0;
    this.disposed = false;
    let beforeTransform = null;
    this.unsubscribe = engine.onChange(({ type, changes }) => {
      if (type === 'view') return;
      if (type === 'transform') {
        if (hasOpenTransform(engine)) {
          beforeTransform = engine._transformSession?.beforeState ?? beforeTransform;
          return;
        }
        const before = beforeTransform;
        beforeTransform = null;
        // A confirmed transform can change the design even when history is disabled.
        if (!changes.has('history') && (!before || sameValue(before, engine.document))) return;
      }
      this.markEdited();
    });
    this.unsubscribeTransform = onTransformEnd(engine, () => this._schedule());
  }

  get editCount() { return this.revision - this.savedRevision; }

  onStatus(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  markEdited() {
    if (this.disposed) return 0;
    this.revision++;
    if (!this.inFlight) this._setStatus('pending');
    this._schedule();
    return this.editCount;
  }

  async flush({ force = false } = {}) {
    if (force && !this.editCount) this.markEdited();
    this._cancelTimer();
    while (!this.disposed && !hasOpenTransform(this.engine)) {
      if (!this.inFlight && !this.editCount) return true;
      await (this.inFlight ?? this._startSave());
      this._cancelTimer();
    }
    return false;
  }

  dispose() {
    this.disposed = true;
    this._cancelTimer();
    this.unsubscribe();
    this.unsubscribeTransform();
    this.listeners.clear();
  }

  _cancelTimer() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  _schedule() {
    this._cancelTimer();
    if (this.disposed || this.inFlight || !this.editCount || hasOpenTransform(this.engine)) return;
    const atLimit = this.editCount >= this.maxEdits;
    if (!atLimit && !this.delayMs) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (!this.disposed && !this.inFlight && !hasOpenTransform(this.engine)) {
        return this._startSave().catch(() => {});
      }
    }, atLimit ? 0 : this.delayMs);
    this.timer?.unref?.();
  }

  _startSave() {
    const revision = this.revision;
    this.inFlight = Promise.resolve().then(async () => {
      if (this.disposed || hasOpenTransform(this.engine)) return;
      this._setStatus('saving');
      await afterTransform(this.engine, this.persist);
      this.savedRevision = revision;
      this._setStatus(this.editCount ? 'pending' : 'saved');
    }).catch(error => {
      this._setStatus('error', error);
      throw error;
    }).finally(() => {
      this.inFlight = null;
      if (this.revision !== revision || this.status.status !== 'error') this._schedule();
    });
    return this.inFlight;
  }

  _setStatus(status, error = null) {
    if (this.status.status === status && this.status.error === error) return;
    const event = Object.freeze({ status, error });
    this.status = event;
    for (const listener of [...this.listeners]) {
      try { listener(event); } catch {}
    }
  }
}
