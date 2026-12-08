// Reads each step's text aloud with clips made offline by learn/pipeline/narrate.mjs
// (Kokoro TTS via audio-lab). Works without a network: the MP3s ship with the app.

const STORAGE_KEY = 'drafty3d-learn.voice';

export class Narrator {
  constructor(button) {
    this.button = button;
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.clips = {};
    this.queue = [];
    this.current = '';
    this.started = '';
    this.ended = Promise.resolve();
    this.resolveEnded = null;
    this.enabled = localStorage.getItem(STORAGE_KEY) !== 'off';
    this.root = new URL('./narration/', document.baseURI);
    this.ready = fetch(new URL('voices.json', this.root))
      .then(response => (response.ok ? response.json() : {}))
      .then(list => this.setVoice(list.default))
      .catch(() => {});
    this.audio.addEventListener('ended', () => this.playNext());
    this.audio.addEventListener('error', () => this.playNext());
    this.button?.addEventListener('click', () => this.setEnabled(!this.enabled));
    this.render();
  }

  /** Each voice lives in narration/<voice>/ with its own manifest (see learn/pipeline/narrate.mjs). */
  async setVoice(voice) {
    if (!voice) return;
    this.voice = voice;
    this.base = new URL(`${voice}/`, this.root);
    const response = await fetch(new URL('manifest.json', this.base));
    this.clips = response.ok ? (await response.json()).texts ?? {} : {};
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
    this.render();
    if (enabled) this.say(this.current, { again: true });
    else this.stop();
  }

  render() {
    if (!this.button) return;
    this.button.setAttribute('aria-pressed', String(this.enabled));
    this.button.textContent = this.enabled ? '🔊' : '🔇';
    this.button.title = this.enabled ? 'Voice on (tap to mute)' : 'Voice off (tap to listen)';
  }

  /** The clips for a text: itself, or "<step> <outro>" split into the two clips it is made of. */
  partsOf(text) {
    if (this.clips[text]) return [this.clips[text]];
    for (const [known, file] of Object.entries(this.clips)) {
      if (text.startsWith(`${known} `) && this.clips[text.slice(known.length + 1)]) {
        return [file, this.clips[text.slice(known.length + 1)]];
      }
    }
    return [];
  }

  /**
   * Speak a text once; the same text shown again (a re-render) is not repeated. A text that
   * extends the one just spoken (the last Watch step, "<step>" then "<step> <outro>" once its
   * animation ends) only adds the new clip, after the step's clip if it is still playing.
   */
  async say(text, { again = false } = {}) {
    if (!text || (text === this.current && !again)) return;
    const spoken = this.started;
    const follows = !again && spoken && spoken === this.current && text.startsWith(`${spoken} `);
    this.current = text;
    if (!follows) this.stop();
    if (!this.enabled) return;
    await this.ready;
    if (text !== this.current) return;
    let files = this.partsOf(text);
    if (follows && files.length > 1 && files[0] === this.clips[spoken]) files = files.slice(1);
    const urls = files.map(file => new URL(file, this.base).href);
    if (!urls.length) return;
    this.started = text;
    if (follows && this.resolveEnded) {
      this.queue.push(...urls);
      return;
    }
    this.queue = urls;
    this.ended = new Promise(resolve => { this.resolveEnded = resolve; });
    this.playNext();
  }

  playNext() {
    const next = this.queue.shift();
    if (!next) {
      this.finish();
      return;
    }
    this.audio.src = next;
    // Browsers block sound before the first tap; the text is still on screen.
    this.audio.play().catch(() => this.finish());
  }

  finish() {
    this.queue = [];
    this.resolveEnded?.();
    this.resolveEnded = null;
  }

  stop() {
    this.audio.pause();
    this.started = '';
    this.finish();
  }

  /** Resolves when the current narration ends (or right away when silent). */
  idle() {
    return this.ended;
  }

  /** Leaving a lesson: stop and forget, so the same text speaks again next time. */
  reset() {
    this.stop();
    this.current = '';
  }
}
