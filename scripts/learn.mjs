import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Builds Drafty3D Learn with relative paths so the same files work at /learn/,
// on the githack preview branch and inside the Android app (no network needed).
export async function prepareLearn(root, destination) {
  await build({
    configFile: false,
    root: resolve(root, 'learn'),
    base: './',
    cacheDir: resolve(root, 'node_modules/.vite-learn'),
    logLevel: 'warn',
    build: {
      outDir: destination,
      emptyOutDir: true,
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        input: { index: resolve(root, 'learn/index.html'), verify: resolve(root, 'learn/verify.html'), playground: resolve(root, 'learn/playground.html'), forma: resolve(root, 'learn/forma.html'), formaBlender: resolve(root, 'learn/forma-blender.html') },
      },
    },
  });
  keepDefaultVoice(destination);
}

// The repo keeps every narration voice; the app (and the APK) ships only the default one.
function keepDefaultVoice(destination) {
  const narration = resolve(destination, 'narration');
  const list = resolve(narration, 'voices.json');
  if (!existsSync(list)) return;
  const { default: voice } = JSON.parse(readFileSync(list, 'utf8'));
  for (const entry of readdirSync(narration, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== voice) rmSync(resolve(narration, entry.name), { recursive: true });
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const destination = resolve(root, process.argv[2] || 'dist/learn');
  await prepareLearn(root, destination);
  console.log(`Drafty3D Learn preparado en ${destination}`);
}
