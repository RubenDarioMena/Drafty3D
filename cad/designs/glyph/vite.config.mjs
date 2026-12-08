import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
const root = fileURLToPath(new URL('.', import.meta.url));
// Design prototype "Glyph": standalone, relative paths so it can be published as an artifact.
export default defineConfig({
  root,
  base: './',
  cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-glyph', import.meta.url)),
  server: { host: '0.0.0.0', port: 4192, strictPort: true },
  build: { outDir: fileURLToPath(new URL('./dist', import.meta.url)), emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 },
});
