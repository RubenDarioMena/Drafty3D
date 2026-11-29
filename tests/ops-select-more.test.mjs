import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromEdit, toEdit } from '../learn/src/mesh.js';
import {
  loopToRegion, markSeam, markSharp, selectFaceBySides, selectInteriorFaces, selectLoose,
  selectNonManifold, selectNth, selectSimilar, shortestPathPick, shortestPathSelect,
} from '../learn/src/ops/select.js';

const fixturePath = new URL('./fixtures/ops-select-more-blender.json', import.meta.url);
const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
const blender = process.env.BLENDER_BIN || '/Applications/Blender.app/Contents/MacOS/Blender';
const script = fileURLToPath(new URL('./fixtures/ops-select-more-blender.py', import.meta.url));

const comparePoint = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};
const point = values => Array.from(values);
const pointSignature = value => JSON.stringify(point(value));
const edgeSignature = (a, b) => JSON.stringify([point(a), point(b)].sort(comparePoint));
const faceSignature = cycle => JSON.stringify(cycle.map(point).sort(comparePoint));

function makeMesh(entry) {
  const source = entry.before;
  const mesh = fromEdit({ verts: source.verts, edges: source.edges, faces: source.faces });
  const signatures = { verts: new Map(), edges: new Map(), faces: new Map() };
  for (const id of mesh.indexMap.verts) signatures.verts.set(pointSignature(mesh.verts.get(id)), id);
  for (const id of mesh.indexMap.edges) {
    const [a, b] = mesh.edges.get(id);
    signatures.edges.set(edgeSignature(mesh.verts.get(a), mesh.verts.get(b)), id);
  }
  for (const id of mesh.indexMap.faces) signatures.faces.set(faceSignature(mesh.faces.get(id).map(vert => mesh.verts.get(vert))), id);
  mesh.selection = Object.fromEntries(['verts', 'edges', 'faces'].map(kind => [kind,
    new Set(source.selection[kind].map(signature => {
      const id = signatures[kind].get(JSON.stringify(signature));
      assert.notEqual(id, undefined, `${entry.name}: missing input ${kind} geometry`);
      return id;
    }))]));
  const active = source.activeElement;
  mesh.activeElement = active ? {
    domain: active.domain,
    id: signatures[active.domain].get(JSON.stringify(active.element)),
  } : null;
  for (const descriptor of source.seams ?? []) {
    const id = signatures.edges.get(JSON.stringify(descriptor));
    assert.notEqual(id, undefined, `${entry.name}: missing seam geometry`);
    mesh.seams.add(id);
  }
  for (const descriptor of source.sharpEdges ?? []) {
    const id = signatures.edges.get(JSON.stringify(descriptor));
    assert.notEqual(id, undefined, `${entry.name}: missing sharp geometry`);
    mesh.sharpEdges.add(id);
  }
  return { mesh, signatures };
}

function actualSelection(mesh, signatures, value = mesh.selection) {
  const result = {};
  for (const kind of ['verts', 'edges', 'faces']) {
    result[kind] = [...value[kind]].map(id => {
      if (kind === 'verts') return JSON.parse([...signatures.verts].find(([, valueId]) => valueId === id)[0]);
      if (kind === 'edges') return JSON.parse([...signatures.edges].find(([, valueId]) => valueId === id)[0]);
      return JSON.parse([...signatures.faces].find(([, valueId]) => valueId === id)[0]);
    }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return result;
}

function expectedSelection(entry) {
  return Object.fromEntries(['verts', 'edges', 'faces'].map(kind => [kind,
    entry.afterSelect[kind].slice().sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]));
}
function actualActive(mesh, result, signatures) {
  const active = result?.activeElement !== undefined ? result.activeElement : mesh.activeElement;
  if (!active) return null;
  const map = signatures[active.domain];
  const key = [...map].find(([, id]) => id === active.id)?.[0];
  assert.notEqual(key, undefined, 'active element must exist in the fixture geometry');
  return { domain: active.domain, element: JSON.parse(key) };
}
function marks(mesh, signatures, kind) {
  const edges = kind === 'seams' ? mesh.seams : mesh.sharpEdges;
  return [...edges].map(id => JSON.parse([...signatures.edges].find(([, value]) => value === id)[0]))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
function run(entry, mesh) {
  const p = entry.params ?? {};
  switch (entry.operator) {
    case 'mesh.loop_to_region': return loopToRegion(mesh, entry.selectMode, p);
    case 'mesh.shortest_path_select': return shortestPathSelect(mesh, entry.selectMode, p);
    case 'mesh.shortest_path_pick': return shortestPathPick(mesh, entry.selectMode, p);
    case 'mesh.select_nth': return selectNth(mesh, entry.selectMode, p);
    case 'mesh.select_similar': return selectSimilar(mesh, entry.selectMode, p);
    case 'mesh.select_face_by_sides': return selectFaceBySides(mesh, entry.selectMode, p);
    case 'mesh.select_non_manifold': return selectNonManifold(mesh, entry.selectMode, p);
    case 'mesh.select_loose': return selectLoose(mesh, entry.selectMode, p);
    case 'mesh.select_interior_faces': return selectInteriorFaces(mesh, entry.selectMode);
    case 'mesh.mark_seam': return markSeam(mesh, p);
    case 'mesh.mark_sharp': return markSharp(mesh, p);
    default: assert.fail(`Unknown operator ${entry.operator}`);
  }
}

function assertCase(entry, { compareActive = true } = {}) {
  const { mesh, signatures } = makeMesh(entry);
  const result = run(entry, mesh);
  const selection = result && result.verts instanceof Set ? result : mesh.selection;
  assert.deepEqual(actualSelection(mesh, signatures, selection), expectedSelection(entry), `${entry.name}: selected geometry`);
  if (compareActive) assert.deepEqual(actualActive(mesh, result, signatures), entry.activeElement ?? null, `${entry.name}: active element`);
  if (entry.operator === 'mesh.mark_seam') assert.deepEqual(marks(mesh, signatures, 'seams'), entry.afterMarks.slice().sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), `${entry.name}: seam flags`);
  if (entry.operator === 'mesh.mark_sharp') assert.deepEqual(marks(mesh, signatures, 'sharpEdges'), entry.afterMarks.slice().sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), `${entry.name}: sharp flags`);
  return { mesh, signatures, result };
}

for (const entry of fixture.cases) {
  if (entry.error) {
    test.todo(`${entry.name} matches Blender 5.3 (${entry.error})`);
    continue;
  }
  test(`${entry.name} matches Blender 5.3`, () => assertCase(entry));
}

const byName = name => fixture.cases.find(entry => entry.name === name);
function mismatches(entry, replacement) {
  const { mesh, signatures } = makeMesh(entry);
  const result = replacement(mesh, entry);
  const selection = result && result.verts instanceof Set ? result : mesh.selection;
  try { assert.deepEqual(actualSelection(mesh, signatures, selection), expectedSelection(entry)); return false; }
  catch { return true; }
}

test('loop to region negative control: opposite region size differs', () => {
  const entry = byName('loop-to-region-grid-smaller');
  assert.ok(mismatches(entry, mesh => loopToRegion(mesh, entry.selectMode, { select_bigger: true })));
});
test('shortest path negative controls: geometric and topology distance choose different routes', () => {
  for (const domain of ['vertices', 'faces']) {
    const topology = byName(`shortest-${domain}-topology`);
    const geometric = byName(`shortest-${domain}-distance`);
    assert.ok(mismatches(topology, (mesh, entry) => shortestPathSelect(mesh, entry.selectMode,
      { ...entry.params, use_topology_distance: false })), `${domain}: geometric distance must fail on the topology case`);
    assert.ok(mismatches(geometric, (mesh, entry) => shortestPathSelect(mesh, entry.selectMode,
      { ...entry.params, use_topology_distance: true })), `${domain}: topology distance must fail on the geometric case`);
  }
});
test('select nth negative control: nth 3 differs from nth 2', () => {
  const entry = byName('nth-grid-edge-loop-nth2');
  assert.ok(mismatches(entry, mesh => selectNth(mesh, entry.selectMode, { ...entry.params, nth: 3 })));
});
test('select similar negative control: GREATER differs from EQUAL', () => {
  const entry = byName('similar-face-area-equal');
  assert.ok(mismatches(entry, mesh => selectSimilar(mesh, entry.selectMode, { ...entry.params, compare: 'GREATER' })));
});
test('face by sides negative control: GREATER differs from EQUAL', () => {
  const entry = byName('sides-equal-cube');
  assert.ok(mismatches(entry, mesh => selectFaceBySides(mesh, entry.selectMode, { ...entry.params, type: 'GREATER' })));
});
test('non-manifold negative control: ignoring wire edges changes the result', () => {
  const entry = byName('nonmanifold-all-hole-wire');
  assert.ok(mismatches(entry, mesh => selectNonManifold(mesh, entry.selectMode, { ...entry.params, use_wire: false })));
});
test('loose geometry negative control: vertex mode omits the isolated point', () => {
  const entry = byName('loose-verts-wire-and-point');
  assert.ok(mismatches(entry, () => ({ verts: new Set(), edges: new Set(), faces: new Set() })));
});
test('interior faces negative control: selecting every face on a more-than-two-face edge differs', () => {
  const entry = byName('interior-multiface-edge');
  assert.ok(mismatches(entry, mesh => {
    const faces = new Set();
    for (const [face, cycle] of mesh.faces) {
      for (let i = 0; i < cycle.length; i++) {
        const edge = mesh.edgeBetween(cycle[i], cycle[(i + 1) % cycle.length]);
        if (mesh.facesOfEdge(edge).size > 2) {
          faces.add(face);
          break;
        }
      }
    }
    return { verts: new Set(), edges: new Set(), faces };
  }));
});
test('mark seam negative control: clear removes marks instead of setting them', () => {
  const entry = byName('mark_seam-set');
  const { mesh, signatures } = makeMesh(entry);
  markSeam(mesh, { clear: true });
  assert.notDeepEqual(marks(mesh, signatures, 'seams'), entry.afterMarks);
});
test('mark sharp negative control: clear removes sharp flags instead of setting them', () => {
  const entry = byName('mark_sharp-set');
  const { mesh, signatures } = makeMesh(entry);
  markSharp(mesh, { clear: true });
  assert.notDeepEqual(marks(mesh, signatures, 'sharpEdges'), entry.afterMarks);
});

test('sharp edge flags survive copies and edit conversion', () => {
  const entry = byName('mark_sharp-set');
  const { mesh, signatures } = assertCase(entry);
  const expected = marks(mesh, signatures, 'sharpEdges');
  const copied = mesh.copy();
  const edit = toEdit(copied);
  assert.ok(edit.sharpEdges?.length);
  const roundTrip = fromEdit(edit);
  assert.deepEqual(marks(copied, signatures, 'sharpEdges'), expected);
  assert.deepEqual(marks(roundTrip, signatures, 'sharpEdges'), expected);
  assert.deepEqual(actualActive(roundTrip, null, signatures), actualActive(mesh, null, signatures));
});

test('Blender fixture generation is byte deterministic', { skip: !existsSync(blender) }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ops-select-more-'));
  try {
    const outputs = [join(directory, 'first.json'), join(directory, 'second.json')];
    for (const output of outputs) {
      const result = spawnSync(blender, ['--background', '--factory-startup', '--python', script], {
        encoding: 'utf8', env: { ...process.env, OPS_SELECT_MORE_OUTPUT: output }, maxBuffer: 4 * 1024 * 1024,
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    }
    assert.deepEqual(await readFile(outputs[0]), await readFile(outputs[1]));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
