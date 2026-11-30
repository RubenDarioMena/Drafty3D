import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Mesh, cornerNormals } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';
import { faceCenter } from '../learn/src/ops/geometry.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/modifiers-data-transfer-blender.json', import.meta.url)));
const tolerance = 8 * 2 ** -23; // Eight float32 roundoffs at unit scale.
const vertexModes = ['NEAREST','EDGE_NEAREST','EDGEINTERP_NEAREST','POLY_NEAREST','POLYINTERP_NEAREST','POLYINTERP_VNORPROJ'];
const loopModes = ['NEAREST_NORMAL','NEAREST_POLYNOR','NEAREST_POLY','POLYINTERP_NEAREST','POLYINTERP_LNORPROJ'];

function build(input) {
  const mesh = new Mesh();
  mesh.transform = { matrix: input.matrix };
  input.verts.forEach(p => mesh.addVert(p));
  input.edges.forEach(([a,b]) => mesh.addEdge(a,b));
  input.faces.forEach(face => mesh.addFace(face));
  mesh.seams = new Set(input.seams);
  mesh.smoothFaces = new Set(input.smooth);
  mesh.vertexGroups = [...input.groups];
  mesh.activeVertexGroupIndex = input.active;
  input.weights.forEach((record, id) => {
    for (const [name,value] of Object.entries(record)) mesh.setVertexGroupWeight(id,name,value);
  });
  mesh.activeUVLayer = 'UVMap';
  mesh.uvLayers.set('UVMap', new Map(structuredClone(input.uv).entries()));
  return mesh;
}

function compare(pair, c) {
  const stack = new ModifierStack(build(pair.destination));
  const vertex = c.domain === 'VERT';
  stack.add('DATA_TRANSFER', { object:'source', targets:[{name:'source', mesh:build(pair.source)}],
    use_vert_data:vertex || Boolean(c.options.mix_mode && c.options.mix_mode !== 'REPLACE'),
    data_types_verts:['VGROUP_WEIGHTS'], use_loop_data:!vertex, data_types_loops:['UV'],
    ...(vertex ? {vert_mapping:c.mapping} : {loop_mapping:c.mapping}), ...c.options });
  const actual = stack.evaluate();
  let max = 0, worst;
  function check(value, expected, where) {
    const error = Math.abs(value - expected);
    assert.ok(Number.isFinite(error));
    if (error > max) { max = error; worst = [where, value, expected]; }
  }
  if (vertex) {
    const byPosition = new Map([...actual.verts].map(([id,p]) => [p.join(), actual.vertexWeights.get(id)]));
    assert.equal(byPosition.size,c.values.length);
    for (const [p, weights] of c.values) {
      const got = byPosition.get(p.join());
      assert.deepEqual([...got.keys()].sort(),Object.keys(weights).sort());
      for (const [name,value] of Object.entries(weights)) check(got.get(name), value, [p,name]);
    }
  } else {
    assert.equal(c.values.length,actual.faces.size);
    const centers = [...actual.faces.keys()].map(id => [id,faceCenter(actual,id)]);
    for (const [center,corners] of c.values) {
      const matches = centers.filter(([,p]) => p.every((v,i) => Math.abs(v-center[i]) <= tolerance));
      assert.equal(matches.length,1);
      const id = matches[0][0], face = actual.faces.get(id);
      assert.equal(face.length,corners.length);
      const byVertex = new Map(face.map((v,i) => [actual.verts.get(v).join(),actual.uvLayers.get('UVMap').get(id)[i]]));
      for (const [p,uv] of corners) uv.forEach((v,i) => check(byVertex.get(p.join())[i],v,[center,p,i]));
    }
  }
  assert.ok(max <= tolerance, 'max error '+max+' at '+JSON.stringify(worst));
}

for (const [name,pair] of Object.entries(fixture.pairs)) {
  for (const c of pair.cases) {
    test(name+' '+c.domain+' '+c.mapping+' '+JSON.stringify(c.options), () => compare(pair,c));
  }
}

function reference(pair, domain, mapping, options = {}) {
  const entry = pair.cases.find(c => c.domain === domain && c.mapping === mapping &&
    JSON.stringify(c.options) === JSON.stringify(options));
  assert.ok(entry, `missing ${domain} ${mapping} ${JSON.stringify(options)}`);
  return entry.values;
}

// Compare the transferred data itself. Coordinates are the same in every
// variant and float noise below the comparison tolerance is immaterial.
function different(a, b) {
  if (typeof a === 'number') return Math.abs(a - b) > tolerance;
  return Object.keys(a).length !== Object.keys(b).length ||
    Object.keys(a).some(k => !Object.hasOwn(b, k) || different(a[k], b[k]));
}

for (const name of ['grid', 'sphere']) {
  const pair = fixture.pairs[name];
  test(name + ' distinguishes neighboring mappings and the negative controls in Blender', () => {
    for (const [domain, modes] of [['VERT', vertexModes], ['CORNER', loopModes]]) {
      const ref = (mode, options) => reference(pair, domain, mode, options);
      for (let i = 1; i < modes.length; i++) {
        const options = name === 'sphere' && modes[i] === 'EDGE_NEAREST'
          ? { use_max_distance: true, max_distance: .4 } : {};
        assert.ok(different(ref(modes[i - 1], options), ref(modes[i], options)), modes[i]);
      }
      const interp = 'POLYINTERP_NEAREST';
      assert.ok(different(ref(interp), ref(domain === 'VERT' ? 'NEAREST' : 'NEAREST_POLY')));
      assert.ok(different(ref(interp), ref(interp, { use_object_transform: false })));
      const replace = ref(interp, { mix_mode: 'REPLACE', mix_factor: .37 });
      const mix = ref(interp, { mix_mode: 'MIX', mix_factor: .37 });
      if (domain === 'VERT') assert.ok(different(replace, mix));
      else assert.deepEqual(replace, mix); // UV always interpolates by the mix factor.
    }
  });
}

test('Blender resolves exact vertex, edge midpoint and shared-triangle ties', () => {
  const pair = fixture.pairs.ties;
  const ref = (domain, mode) => reference(pair, domain, mode, { use_object_transform: false });
  const point = pair.destination.verts[0];
  const squared = pair.source.verts.map(v => v.reduce((d, x, i) => d + (x - point[i]) ** 2, 0));
  assert.equal(new Set(squared).size, 1);
  const weights = pair.source.weights.map(w => w.A);
  assert.equal(new Set(weights).size, 4);
  for (const mode of ['NEAREST', 'EDGE_NEAREST']) assert.equal(ref('VERT', mode)[0][1].A, weights[0]);
  assert.equal(ref('VERT', 'EDGEINTERP_NEAREST')[0][1].A, (weights[0] + weights[2]) / 2);

  // The nearest-point and normal-ray walks reach opposite sides of the
  // diagonal first. Verify both against each face's own corner UVs.
  for (const [face, mode] of ['POLYINTERP_NEAREST', 'POLYINTERP_LNORPROJ'].entries()) {
    const actual = ref('CORNER', mode)[0][1][0][1];
    const uv = v => pair.source.uv[face][pair.source.faces[face].indexOf(v)];
    const midpoint = uv(0).map((x, i) => (x + uv(2)[i]) / 2);
    assert.ok(!different(actual, midpoint));
  }
  assert.ok(different(ref('CORNER', 'POLYINTERP_NEAREST'), ref('CORNER', 'POLYINTERP_LNORPROJ')));
});

function buildChannels(input) {
  const mesh = build(input), c = input.channels;
  mesh.seams = new Set([...mesh.edges.keys()].filter(id => c.seam[id]));
  mesh.sharpEdges = new Set([...mesh.edges.keys()].filter(id => c.sharp[id]));
  mesh.edgeCreases = new Map(c.crease.entries());
  mesh.edgeBevelWeights = new Map(c.bevel.entries());
  mesh.colorAttributes.set('Point', { domain:'POINT', dataType:'FLOAT_COLOR', data:new Map(c.point.entries()) });
  let offset = 0;
  const bytes = new Map();
  const corners = new Map();
  for (const [id, face] of mesh.faces) {
    corners.set(id, c.corner.slice(offset, offset + face.length));
    bytes.set(id, c.byte.slice(offset, offset + face.length).map(rgba => rgba.map((v,i) =>
      i === 3 ? v : v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4)));
    offset += face.length;
  }
  mesh.colorAttributes.set('Byte', {domain:'CORNER', dataType:'BYTE_COLOR', data:bytes});
  mesh.colorAttributes.set('Corner', {domain:'CORNER', dataType:'FLOAT_COLOR', data:corners});
  return mesh;
}

function compareChannels(c, authored) {
  const pair = fixture.channels;
  const stack = new ModifierStack(buildChannels(pair.destination));
  const plural = {vert:'verts', edge:'edges', loop:'loops', poly:'polys'}[c.domain];
  const source = buildChannels(pair.source);
  if (authored) {
    source.sharpEdges = new Set([...source.edges.keys()].filter(id => authored.sharp[id]));
    let offset = 0;
    for (const [id, face] of source.faces) {
      source.customNormals.set(id, authored.encoded.slice(offset, offset + face.length));
      offset += face.length;
    }
  }
  stack.add('DATA_TRANSFER', { object:{mesh:source}, ['use_'+c.domain+'_data']:true,
    ['data_types_'+plural]:c.types, [c.domain+'_mapping']:c.mapping, ...c.options });
  const mesh = stack.evaluate();
  const values = {
    sharp:[...mesh.edges.keys()].map(id => mesh.sharpEdges.has(id)),
    seam:[...mesh.edges.keys()].map(id => mesh.seams.has(id)),
    crease:[...mesh.edgeCreases.values()], bevel:[...mesh.edgeBevelWeights.values()],
    smooth:[...mesh.faces.keys()].map(id => mesh.smoothFaces.has(id)),
    point:[...mesh.colorAttributes.get('Point').data.values()],
    corner:[...mesh.colorAttributes.get('Corner').data.values()].flat(),
    byte:[...mesh.colorAttributes.get('Byte').data.values()].flat().map(rgba => rgba.map((v,i) =>
      i === 3 ? v : v <= .0031308 ? v*12.92 : 1.055*v**(1/2.4)-.055)),
    normals:[...cornerNormals(mesh).values()].flat(),
  };
  for (const [key, expected] of Object.entries(c.values)) {
    const actual = values[key].flat(), target = expected.flat();
    assert.equal(actual.length, target.length);
    actual.forEach((value, i) => assert.ok(Math.abs(value - target[i]) <= tolerance,
      key+'['+i+'] '+value+' expected '+target[i]));
  }
}

for (const c of fixture.channels.cases) {
  test(c.types.join('+')+' '+c.mapping+' '+JSON.stringify(c.options), () => compareChannels(c));
}

for (const c of fixture.customNormals.cases) {
  const mode = c.options.mix_mode ?? 'REPLACE';
  const name = 'Authored corner normals ' + c.mapping + ' ' + mode;
  // The ADD and MIX directions coincide after normalization. One corner
  // encodes beta as -20539 here and -20540 in Blender's INT16_2D fan space.
  const todo = ['ADD', 'MIX'].includes(mode) && 'Float32 fan-space beta quantization after spherical normal mixing';
  test(name, { todo }, () => compareChannels(c, fixture.customNormals));
}

// Blender's modifier RNA omits these FlashCraft channels. Use dyadic inputs
// so the expected edge interpolation, space conversion and mix are exact.
test('positions, shape keys and typed point attributes share one edge remap', () => {
  const src = new Mesh(), dst = new Mesh();
  const [a, b] = [[0,0,0], [4,0,0]].map(p => src.addVert(p));
  src.addEdge(a,b);
  src.transform = {location:[2,0,0]};
  const id = dst.addVert([3,2,0]);
  const missed = dst.addVert([3,4,0]);
  function layer(mesh, name, dataType, values) {
    mesh.attributes ??= new Map();
    mesh.attributes.set(name, {domain:'POINT', dataType, data:new Map(
      [...mesh.verts.keys()].map((v,i) => [v,values[i]]))});
  }
  for (const [mesh, dz] of [[src,4], [dst,0]]) {
    mesh.shapeKeys = ['Basis','Raised'].map((name, i) => ({
      name, value:0, coordinates:new Map([...mesh.verts].map(([v,p]) =>
        [v, new Float64Array([p[0],p[1],p[2] + i*dz])])),
    }));
  }
  layer(src, 'density', 'FLOAT', [4,12]);
  layer(dst, 'density', 'FLOAT', [0,9]);
  layer(src, 'flow', 'FLOAT_VECTOR', [[1,2,3],[5,6,7]]);
  layer(dst, 'flow', 'FLOAT_VECTOR', [[0,0,0],[9,9,9]]);
  layer(src, 'ordinal', 'INT', [1,3]);
  layer(dst, 'ordinal', 'INT', [0,0]);
  layer(src, 'selected', 'BOOLEAN', [true,false]);
  layer(dst, 'selected', 'BOOLEAN', [true,false]);
  const before = dst.copy();
  const stack = new ModifierStack(dst);
  stack.add('DATA_TRANSFER', { object:{mesh:src}, use_vert_data:true,
    data_types_verts:['POSITION','SHAPEKEY','CUSTOM_ATTRIBUTE'], vert_mapping:'EDGEINTERP_NEAREST',
    mix_factor:.5, use_max_distance:true, max_distance:3 });
  const result = stack.evaluate();
  assert.deepEqual([...result.verts.get(id)], [3,1,0]);
  assert.deepEqual([...result.shapeKeys[1].coordinates.get(id)], [3,1,2]);
  assert.equal(result.attributes.get('density').data.get(id), 3);
  assert.deepEqual(result.attributes.get('flow').data.get(id), [1,1.5,2]);
  assert.equal(result.attributes.get('ordinal').data.get(id), 1);
  assert.equal(result.attributes.get('selected').data.get(id), true);
  assert.deepEqual(result.verts.get(missed), dst.verts.get(missed));
  assert.deepEqual(result.shapeKeys[1].coordinates.get(missed), dst.verts.get(missed));
  assert.equal(result.attributes.get('density').data.get(missed), 9);
  assert.deepEqual(dst, before);
});

test('topology pairs material slots by face order across sparse mesh IDs', () => {
  const source = new Mesh(), dest = new Mesh();
  for (const mesh of [source, dest]) {
    for (const p of [[0,0,0],[1,0,0],[1,1,0],[0,1,0]]) mesh.addVert(p);
  }
  const deleted = source.addFace([0,1,2]);
  source.removeFace(deleted);
  source.addFace([0,1,2], 2);
  source.addFace([0,2,3], 1);
  dest.addFace([0,1,2], 1);
  dest.addFace([0,2,3], 2);
  const stack = new ModifierStack(dest);
  const mod = stack.add('DATA_TRANSFER', {object:{mesh:source}, use_poly_data:true,
    data_types_polys:['MATERIAL'], poly_mapping:'TOPOLOGY'});
  assert.deepEqual([...stack.evaluate().materialIndices.values()], [2,1]);
  mod.mix_factor = 0;
  assert.deepEqual([...stack.evaluate().materialIndices.values()], [1,2]);
  source.removeFace(source.faces.keys().next().value);
  mod.mix_factor = 1;
  assert.deepEqual([...stack.evaluate().materialIndices.values()], [1,2]);
});
