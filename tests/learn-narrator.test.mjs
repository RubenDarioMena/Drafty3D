import assert from 'node:assert/strict';
import test from 'node:test';

// The narrator runs in the browser: stand in for Audio, fetch, localStorage and document.
const played = [];
class FakeAudio {
  constructor() {
    this.listeners = {};
    FakeAudio.last = this;
  }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  play() {
    played.push(this.src.split('/').pop());
    return Promise.resolve();
  }
  pause() {}
  end() { this.listeners.ended?.(); }
}
globalThis.Audio = FakeAudio;
globalThis.document = { baseURI: 'http://localhost/learn/' };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
globalThis.fetch = async url => ({
  ok: true,
  json: async () => (String(url).endsWith('voices.json')
    ? { default: 'voice' }
    : { texts: { 'Add a cube.': 'step.mp3', 'Scale it.': 'last.mp3', 'Well done.': 'outro.mp3' } }),
});

const { Narrator } = await import('../learn/src/narrator.js');

async function narrator() {
  const value = new Narrator(null);
  await value.ready;
  played.length = 0;
  return value;
}

test('the last Watch step adds the outro after its clip instead of replaying it', async () => {
  const voice = await narrator();
  await voice.say('Scale it.');
  // The step's animation ends while its clip still plays: the bar shows "<step> <outro>".
  await voice.say('Scale it. Well done.');
  assert.deepEqual(played, ['last.mp3']);
  FakeAudio.last.end();
  assert.deepEqual(played, ['last.mp3', 'outro.mp3']);
  FakeAudio.last.end();
  await voice.idle();
});

test('the outro alone plays when the step clip already ended', async () => {
  const voice = await narrator();
  await voice.say('Scale it.');
  FakeAudio.last.end();
  await voice.say('Scale it. Well done.');
  assert.deepEqual(played, ['last.mp3', 'outro.mp3']);
});

test('jumping straight to the last step plays both clips', async () => {
  const voice = await narrator();
  await voice.say('Add a cube.');
  await voice.say('Scale it. Well done.');
  assert.deepEqual(played, ['step.mp3', 'last.mp3']);
  FakeAudio.last.end();
  assert.deepEqual(played, ['step.mp3', 'last.mp3', 'outro.mp3']);
});

test('turning the voice back on replays the whole text', async () => {
  const voice = await narrator();
  await voice.say('Scale it.');
  await voice.say('Scale it. Well done.');
  voice.setEnabled(false);
  voice.setEnabled(true);
  await voice.ready;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(played, ['last.mp3', 'last.mp3']);
  FakeAudio.last.end();
  assert.deepEqual(played, ['last.mp3', 'last.mp3', 'outro.mp3']);
});
