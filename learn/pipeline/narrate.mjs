// Voice narration for every text the lesson bar shows (Watch and Your turn).
//
// Needs audio-lab running locally (http://127.0.0.1:8100, Kokoro TTS on Apple Silicon)
// and ffmpeg. Each voice gets its own folder, learn/public/narration/<voice>/, with one MP3
// per distinct text and manifest.json ({ text → file }). narration/voices.json lists the
// voices made so far; the app plays "default". Files are named by a hash of the text and
// voice, so re-running only synthesizes texts that changed.
//
//   node learn/pipeline/narrate.mjs [--voice am_echo] [--speed 1] [--default] [--force]

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = join(ROOT, 'public/examples');
const NARRATION = join(ROOT, 'public/narration');
const GATEWAY = process.env.AUDIO_LAB_URL ?? 'http://127.0.0.1:8100';
const MODEL = 'mlx-community/Kokoro-82M-bf16';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const voice = arg('voice', 'am_echo');
const OUT = join(NARRATION, voice);
const speed = Number(arg('speed', '1'));
const force = process.argv.includes('--force');
const makeDefault = process.argv.includes('--default');

/** Every text LessonBar.show() can receive. The last Watch step is "<step> <outro>": played as two clips. */
function lessonTexts() {
  const index = JSON.parse(readFileSync(join(EXAMPLES, 'index.json'), 'utf8'));
  const texts = new Set();
  for (const lesson of index.lessons) {
    const timeline = JSON.parse(readFileSync(join(EXAMPLES, lesson.timeline), 'utf8'));
    if (timeline.initial?.text) texts.add(timeline.initial.text);
    for (const step of timeline.steps) if (step.text) texts.add(step.text);
    if (timeline.outro) texts.add(timeline.outro);
  }
  return [...texts];
}

/** What the voice reads: menu paths, units and symbols spelled out. The screen text is unchanged. */
export function spoken(text) {
  return text
    .replace(/\s*▸\s*/g, ', ')
    .replace(/\s*→\s*/g, ', then ')
    .replace(/−/g, 'minus ')
    .replace(/(\d)\s*°/g, '$1 degrees')
    .replace(/(\d)\s*m\b/g, (_, d) => `${d} meters`)
    .replace(/\b1 meters\b/g, '1 meter')
    .replace(/(\w)\/(\w)/g, '$1 or $2')
    .replace(/\bUV\b/g, 'U V')
    .replace(/(\d)\s*W\b/g, '$1 watts')
    .replace(/\bH ([\d.]+), S ([\d.]+), V ([\d.]+)/g, 'Hue $1, Saturation $2, Value $3')
    .replace(/([A-Za-z])\.(\d{3})\b/g, (_, a, n) => `${a} dot ${n.split('').join(' ')}`)
    .replace(/(\w*)\.(png|stl|glb|blend)\b/gi, (_, name, ext) =>
      `${name ? `${name} ` : ''}dot ${ext.toLowerCase() === 'blend' ? 'blend' : ext.toUpperCase().split('').join(' ')}`)
    .replace(/\bglTF\b/g, 'G L T F')
    .replace(/\bSTL\b/g, 'S T L')
    .replace(/\bEEVEE\b/g, 'Eevee')
    .replace(/\s+/g, ' ')
    .trim();
}

const fileFor = text => `${createHash('sha1').update(`${voice}|${speed}|${text}`).digest('hex').slice(0, 12)}.mp3`;

async function synth(text, file) {
  const res = await fetch(`${GATEWAY}/api/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: spoken(text), model: MODEL, voice, speed, format: 'wav' }),
  });
  if (!res.ok) throw new Error(`TTS ${res.status}: ${await res.text()}`);
  const item = await res.json();
  // Mono 48 kb/s MP3 plays everywhere (Android WebView, iOS Safari) and keeps the APK small.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', item.paths.wav, '-ac', '1', '-ar', '24000',
    '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse',
    '-c:a', 'libmp3lame', '-b:a', '48k', join(OUT, file)]);
  return item.duration;
}

async function main() {
  try {
    await fetch(`${GATEWAY}/api/health`);
  } catch {
    throw new Error(`audio-lab is not running at ${GATEWAY} (start it with ./start.sh)`);
  }
  mkdirSync(OUT, { recursive: true });
  const texts = lessonTexts();
  const manifest = { voice, model: MODEL, speed, texts: {} };
  let made = 0;
  const started = Date.now();
  for (const [i, text] of texts.entries()) {
    const file = fileFor(text);
    manifest.texts[text] = file;
    if (!force && existsSync(join(OUT, file))) continue;
    await synth(text, file);
    made++;
    process.stdout.write(`\r${i + 1}/${texts.length} · ${made} new`);
  }
  // Drop clips no text points to any more.
  const keep = new Set(Object.values(manifest.texts));
  for (const name of readdirSync(OUT)) if (name.endsWith('.mp3') && !keep.has(name)) rmSync(join(OUT, name));
  writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  // voices.json: every voice folder with a manifest; the first one made stays default unless --default.
  const listPath = join(NARRATION, 'voices.json');
  const list = existsSync(listPath) ? JSON.parse(readFileSync(listPath, 'utf8')) : {};
  const voices = readdirSync(NARRATION).filter(name => existsSync(join(NARRATION, name, 'manifest.json'))).sort();
  const fallback = voices.includes(list.default) ? list.default : voice;
  writeFileSync(listPath, `${JSON.stringify({ default: makeDefault ? voice : fallback, voices }, null, 1)}\n`);
  console.log(`\n${texts.length} texts, ${made} synthesized in ${((Date.now() - started) / 1000).toFixed(0)} s → ${OUT}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
