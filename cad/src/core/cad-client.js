// Promise API over the engine worker. UI code talks only to this class, never to the engine, so
// any of the candidate interface designs can sit on top of the same core.
//
// Events (EventTarget):
//   'ready'  detail: { compileMs, startMs }
//   'change' detail: { state, meshes, snapshotMs }  after every edit, undo, redo or load
//   'error'  detail: { message }                     the engine failed to start
export class CadClient extends EventTarget {
  #worker;
  #next = 1;
  #pending = new Map();
  state = null;
  meshes = [];
  ready;

  constructor() {
    super();
    this.#worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' });
    this.ready = new Promise((resolve, reject) => {
      this.#worker.addEventListener('message', ({ data }) => {
        if (data.type === 'ready') { this.dispatchEvent(new CustomEvent('ready', { detail: data })); resolve(data); return; }
        if (data.type === 'fatal') { this.dispatchEvent(new CustomEvent('error', { detail: { message: data.error } })); reject(new Error(data.error)); return; }
        const request = this.#pending.get(data.id);
        if (!request) return;
        this.#pending.delete(data.id);
        if (data.ok) request.resolve(data.value);
        else request.reject(Object.assign(new Error(data.error), { ran: data.ran }));
      });
      this.#worker.addEventListener('error', event => reject(new Error(event.message || 'engine worker failed')));
    });
  }

  #call(method, ...args) {
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, method, args });
    });
  }

  #publish(value) {
    if (value?.state) {
      this.state = value.state;
      this.meshes = value.meshes;
      this.dispatchEvent(new CustomEvent('change', { detail: value }));
    }
    return value;
  }

  /** Run one engine command. Edits publish a 'change'; reads just return. */
  async run(id, params = {}) {
    const value = this.#publish(await this.#call('run', id, params));
    return value.result;
  }

  /** Run several commands; one 'change' at the end. On failure the steps that ran are undone. */
  async batch(steps) {
    try {
      return this.#publish(await this.#call('batch', steps)).results;
    } catch (error) {
      for (let i = 0; i < (error.ran ?? 0); i++) await this.#call('undo');
      if (error.ran) this.#publish(await this.#call('snapshot'));
      throw error;
    }
  }

  query(id, params = {}) { return this.#call('run', id, params).then(value => value.result); }
  async undo() { return this.#publish(await this.#call('undo')); }
  async redo() { return this.#publish(await this.#call('redo')); }
  async refresh() { return this.#publish(await this.#call('snapshot')); }
  async load(json) { return this.#publish(await this.#call('load', json)); }
  async reset() { return this.#publish(await this.#call('reset')); }
  save() { return this.#call('save'); }
  exportBytes(format, bodies) { return this.#call('exportBytes', format, bodies); }
  listCommands(filter) { return this.#call('listCommands', filter); }

  // Convenience reads over the state snapshot.
  get canUndo() { return (this.state?.undo ?? 0) > 0; }
  get canRedo() { return (this.state?.redo ?? 0) > 0; }
  get timeline() { return this.state?.timeline ?? []; }
  get parameters() { return this.state?.params ?? []; }

  terminate() { this.#worker.terminate(); }
}
