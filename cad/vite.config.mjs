import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

// The CAD editor: relative paths so the same build works on the web and inside the Android app.
export default defineConfig({
  root,
  base: './',
  cacheDir: fileURLToPath(new URL('../node_modules/.vite-cad', import.meta.url)),
  worker: { format: 'es' },
  server: { host: '0.0.0.0', port: 4190, strictPort: true },
  preview: { host: '0.0.0.0', port: 4191, strictPort: true },
  build: {
    outDir: fileURLToPath(new URL('../dist/cad', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    assetsInlineLimit: 0,
  },
});
