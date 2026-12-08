import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FormaEngine } from '../learn/src/forma/index.js';

const modifiers = [
  { type: 'SUBSURF', name: 'Subdivision', levels: 1 },
  { type: 'MIRROR', name: 'Mirror' },
  { type: 'BEVEL', name: 'Bevel' },
];
const cases = ['cold', 'stack', 'object-translate', 'edit-translate'];
const args = new Map(process.argv.slice(2).map(arg => arg.split('=')));
const selected = args.get('--case');
const worker = args.has('--worker');
const profile = args.has('--profile');
const size = Number(args.get('--size') ?? 224);
const runs = Number(args.get('--runs') ?? 3);
if (!Number.isInteger(size) || size < 1 || !Number.isInteger(runs) || runs < 1 ||
    ((args.has('--case') || worker || profile) && !cases.includes(selected))) {
  throw new Error(`Usage: node scripts/bench-forma.mjs [--size=224] [--runs=3] [--case=${cases.join('|')}] [--profile]`);
}

function benchmark(name) {
  let peakHeap = 0;
  const sampleHeap = () => { peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed); };
  const engine = new FormaEngine();
  engine.execute('mesh.primitive_grid_add', { x_subdivisions: size, y_subdivisions: size });
  if (name === 'stack') engine.state.objects[0].modifiers = modifiers;
  const faces = engine.state.objects[0].mesh.faces.length;
  const translate = { value: [0.001, -0.002, 0.003] };
  const samples = [];
  function measure(operation) {
    const start = performance.now();
    operation();
    samples.push(performance.now() - start);
    sampleHeap();
  }

  if (name === 'cold' || name === 'stack') {
    sampleHeap();
    measure(() => engine.meshes());
  } else {
    if (name === 'edit-translate') {
      engine.execute('object.mode_set', { mode: 'EDIT' });
      engine.selectAll();
      const { edit } = engine.snapshot();
      if (edit.selectedVerts !== edit.verts) throw new Error('Edit benchmark requires all vertices to be selected');
    }
    engine.meshes();
    sampleHeap();
    for (let iteration = 0; iteration < 5; iteration++) {
      measure(() => engine.execute('transform.translate', translate));
      if (name === 'object-translate') {
        engine.meshes();
        engine.snapshot();
        sampleHeap();
      }
      engine.undo();
    }
  }
  return { name, faces, samples, peakHeap };
}

if (worker) {
  console.error(JSON.stringify(benchmark(selected)));
} else if (profile) {
  // Run the workload in this process when invoked with node --cpu-prof.
  console.log(JSON.stringify(benchmark(selected)));
} else {
  const script = fileURLToPath(import.meta.url);
  console.log(`${process.version} ${process.platform}/${process.arch}, ${size * size} input faces`);
  for (const name of selected ? [selected] : cases) {
    const times = [];
    let peakHeap = 0;
    for (let run = 0; run < runs; run++) {
      const child = spawnSync(process.execPath, ['--trace-gc-nvp', script, '--worker', `--case=${name}`, `--size=${size}`],
        { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      if (child.error) throw child.error;
      if (child.status !== 0) throw new Error(`${name} failed (${child.status ?? child.signal})\n${child.stderr}`);
      const result = JSON.parse(child.stderr);
      times.push(...result.samples);
      peakHeap = Math.max(peakHeap, result.peakHeap);
      // Include V8 heap measurements just before GC, even inside synchronous stages.
      for (const line of child.stdout.split('\n')) {
        const beforeGC = line.match(/\btotal_size_before=(\d+)/);
        if (beforeGC) peakHeap = Math.max(peakHeap, Number(beforeGC[1]));
      }
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    console.log(`${name.padEnd(17)} ${median.toFixed(2)} ms median, ${times[0].toFixed(2)} ms min, ` +
      `${(peakHeap / 2 ** 20).toFixed(1)} MiB observed peak JS heap (${times.length} samples)`);
  }
}
