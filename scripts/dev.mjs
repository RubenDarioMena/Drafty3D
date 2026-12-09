import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareLearn } from './learn.mjs';
import { prepareSolidcraft } from './solidcraft.mjs';
import { prepareSculptgl } from './sculptgl.mjs';
import { preparePortal } from './portal.mjs';

const staticOnly = process.argv.includes('--static');
const root = path.resolve(fileURLToPath(new URL(staticOnly ? '../dist/' : '../', import.meta.url)));
const generated = path.join(root, '.upstream-cache/portal');
const port = Number(process.env.PORT || (staticOnly ? 4188 : 4187));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.md': 'text/plain', '.txt': 'text/plain', '.ttf': 'font/ttf' };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
    if (['/solidcraft', '/about', '/solidcraft/app', '/workspace', '/svg-edit', '/sculptgl', '/learn'].includes(url.pathname)) { res.writeHead(302, { Location: `${url.pathname}/` }); res.end(); return; }
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    if (!['index.html', 'portal', 'workspace', 'sculptgl', 'svg-edit', 'solidcraft', 'about', 'docs', 'learn', 'deployment.json'].includes(relative.split('/')[0]) || relative.split('/').some(part => part.startsWith('.'))) {
      res.writeHead(404); res.end('No encontrado'); return;
    }
    let target = path.resolve(root, relative);
    if (/^workspace\/(index\.html)?$/.test(relative)) {
      target = path.resolve(root, 'index.html');
    } else if (!staticOnly && relative.startsWith('solidcraft/app/')) {
      target = path.resolve(root, '.upstream-cache/solidcraft-app', relative.slice('solidcraft/app/'.length));
    } else if (!staticOnly && /^(sculptgl\/|svg-edit\/vendor\/|portal\/share\.js$|workspace\/(assets\/|config\.json$)|learn\/)/.test(relative)) {
      target = path.resolve(generated, relative);
    }
    if (!target.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
    if ((await stat(target)).isDirectory()) target = path.join(target, 'index.html');
    const headers = { 'Content-Type': types[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-store' };
    if (relative.startsWith('svg-edit/')) {
      headers['Access-Control-Allow-Origin'] = '*';
      if (target.endsWith('.html')) headers['Content-Security-Policy'] = 'sandbox allow-scripts allow-downloads allow-modals';
    }
    const data = req.method === 'HEAD' ? '' : await readFile(target);
    res.writeHead(200, headers);
    res.end(data);
  } catch { res.writeHead(404); res.end('No encontrado'); }
});
if (!staticOnly) {
  // The upstream editors are downloaded. Without them (offline, a blocked host) the rest of the site
  // still starts for development; only that editor stays unavailable. The build keeps failing instead.
  const optional = (name, task) => task.catch(error => {
    console.warn(`${name} no está disponible en este arranque: ${error.message}`);
  });
  await Promise.all([
    optional('SolidCraft', prepareSolidcraft(root, path.join(root, '.upstream-cache/solidcraft-app'))),
    optional('SculptGL', prepareSculptgl(root, path.join(generated, 'sculptgl'))),
    preparePortal(root, generated),
    prepareLearn(root, path.join(generated, 'learn')),
  ]);
}
server.listen(port, '127.0.0.1', () => console.log(`Drafty3D · http://127.0.0.1:${port}/`));
function close() { server.close(); }
process.once('SIGINT', close);
process.once('SIGTERM', close);
