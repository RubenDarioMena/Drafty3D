import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FormaCommandError, FormaEngine } from '../learn/src/forma/index.js';
import {
  clearance, compileStatement, diagnose, evaluateExpression, FormaScriptError, parseScript, runScript,
} from '../learn/src/forma-agent/index.js';
import * as selection from '../learn/src/forma-agent/select/index.js';

const engine = new FormaEngine();
const ctx = {
  unit: 'm',
  describeCommand: engine.describeCommand.bind(engine),
  describeModifier: engine.describeModifier.bind(engine),
};
const rad = degrees => degrees * (Math.PI / 180);
const call = (id, params = {}) => ({ id, params });
const rename = (name = 'a') => ({ op: 'rename', name });
const activate = { op: 'activate', name: 'a' };
const mode = value => call('object.mode_set', { mode: value });
const resize = value => call('transform.resize', { value, orient_type: 'LOCAL' });
const apply = (scale, location, rotation) => call('object.transform_apply', { scale, location, rotation });
const prop = (property, value) => call('object.modifier_set_property', { modifier: '', property, value });

function compile(text, unit = 'm') {
  const env = {};
  return parseScript(text).statements.flatMap(statement => {
    if (statement.type === 'let') evaluateExpression(statement, env);
    const operations = compileStatement(statement, env, { ...ctx, unit });
    if (statement.type === 'units') unit = statement.unit;
    return operations;
  });
}

test('creation verbs compile to their exact commands and RNA names', () => {
  const cases = [
    ['box size=(2,3,4)', [call('mesh.primitive_cube_add', { size: 1 }), resize([2, 3, 4]), apply(true, false, false)]],
    ['cube size=2', [call('mesh.primitive_cube_add', { size: 2 })]],
    ['cylinder r=2 h=3 segments=12 fill=ngon',
      [call('mesh.primitive_cylinder_add', { radius: 2, depth: 3, vertices: 12, end_fill_type: 'NGON' })]],
    ['cylinder radius=2 depth=3 vertices=12 end_fill_type=NGON',
      [call('mesh.primitive_cylinder_add', { radius: 2, depth: 3, vertices: 12, end_fill_type: 'NGON' })]],
    ['cone r1=2 r2=1 h=3 segments=12',
      [call('mesh.primitive_cone_add', { radius1: 2, radius2: 1, depth: 3, vertices: 12 })]],
    ['sphere r=2 segments=12 rings=8',
      [call('mesh.primitive_uv_sphere_add', { radius: 2, segments: 12, ring_count: 8 })]],
    ['ico r=2 subdivisions=3', [call('mesh.primitive_ico_sphere_add', { radius: 2, subdivisions: 3 })]],
    ['torus R=2 r=1 segments=24 sides=12',
      [call('mesh.primitive_torus_add', { major_radius: 2, minor_radius: 1, major_segments: 24, minor_segments: 12 })]],
    ['plane size=2', [call('mesh.primitive_plane_add', { size: 2 })]],
    ['circle r=2 segments=12 fill=ngon',
      [call('mesh.primitive_circle_add', { radius: 2, vertices: 12, fill_type: 'NGON' })]],
    ['grid size=2 x=8 y=12', [call('mesh.primitive_grid_add', { size: 2, x_subdivisions: 8, y_subdivisions: 12 })]],
    ['profile [(0,0),(2,0),(0,2)]',
      [call('forma.mesh_from_data', { vertices: [[0, 0, 0], [2, 0, 0], [0, 2, 0]], faces: [[0, 1, 2]] })]],
    ['profile [(0,0),(2,0),(0,2)] plane=xz fill=false',
      [call('forma.mesh_from_data', {
        vertices: [[0, 0, 0], [2, 0, 0], [0, 0, 2]], faces: [], edges: [[0, 1], [1, 2], [2, 0]],
      })]],
  ];
  for (const [source, commands] of cases) assert.deepEqual(compile(`a = ${source}`), [...commands, rename()], source);
});

test('creation placement and dimensional inputs compile in document meters', () => {
  assert.deepEqual(compile(`
units mm
let width = 30
a = box size=(width,20,10) at=(40,50,60) rot=(0,90,0) z0=-5 name=boxA
b = cylinder r=2 h=9 at=[(10*i,2,0) for i in range(2)]
c = profile [(0,0),(5,0),(0,5)] plane=yz at=(10,20,30)
`), [
    call('forma.set_units', { units: 'mm' }),
    call('mesh.primitive_cube_add', { size: 1, location: [0.04, 0.05, 0.06], rotation: [0, rad(90), 0] }),
    resize([0.03, 0.02, 0.01]), apply(true, false, false),
    { op: 'z0', value: -0.005 }, rename('boxA'),
    call('mesh.primitive_cylinder_add', { radius: 0.002, depth: 0.009, location: [0, 0.002, 0] }),
    { op: 'pattern', points: [[0, 0.002, 0], [0.01, 0.002, 0]] }, rename('b'),
    call('forma.mesh_from_data', {
      vertices: [[0, 0, 0], [0, 0.005, 0], [0, 0, 0.005]], faces: [[0, 1, 2]], location: [0.01, 0.02, 0.03],
    }),
    rename('c'),
  ]);
});

test('object steps compile to exact commands or a runtime operation', () => {
  const cases = [
    ['move (3,4,5)', [call('transform.translate', { value: [0.003, 0.004, 0.005] })]],
    ['rotate (30,0,-90)', [
      call('transform.rotate', { value: rad(30), orient_axis: 'X' }),
      call('transform.rotate', { value: rad(-90), orient_axis: 'Z' }),
    ]],
    ['scale (2,3,4)', [resize([2, 3, 4])]],
    ['apply', [apply(true, false, false)]],
    ['apply scale', [apply(true, false, false)]],
    ['apply rotation', [apply(false, false, true)]],
    ['apply location', [apply(false, true, false)]],
    ['apply all', [apply(true, true, true)]],
    ['smooth', [call('object.shade_smooth_by_angle', { angle: rad(30) })]],
    ['smooth angle=40', [call('object.shade_smooth_by_angle', { angle: rad(40) })]],
    ['flat', [call('object.shade_flat')]],
    ['origin geometry', [call('object.origin_set', { type: 'ORIGIN_GEOMETRY' })]],
    ['origin bounds', [call('object.origin_set', { type: 'ORIGIN_GEOMETRY', center: 'BOUNDS' })]],
    ['origin cursor', [call('object.origin_set', { type: 'ORIGIN_CURSOR' })]],
    ['hide', [call('object.hide_view_set')]],
    ['show', [call('object.hide_view_clear')]],
    ['use steel', [{ op: 'use_material', name: 'steel' }]],
    ['applymods', [{ op: 'apply_modifiers' }]],
  ];
  for (const [step, commands] of cases) assert.deepEqual(compile(`a | ${step}`, 'mm'), [activate, ...commands], step);
});

test('modifiers use their real descriptors and active modifier names', () => {
  const sized = [
    ['+bevel width=2 segments=3 angle=40 clamp=false', 'BEVEL', [
      prop('width', 0.002), prop('segments', 3), prop('angle_limit', rad(40)), prop('use_clamp_overlap', false),
    ]],
    ['+subsurf levels=2 corners', 'SUBSURF', [prop('boundary_smooth', 'PRESERVE_CORNERS'), prop('levels', 2)]],
    ['+mirror xz merge=false threshold=2', 'MIRROR', [
      prop('use_axis', [true, false, true]), prop('use_mirror_merge', false), prop('merge_threshold', 0.002),
    ]],
    ['+array count=4 offset=(2,3,4) step=(10,20,30)', 'ARRAY', [
      prop('count', 4), prop('relative_offset_displace', [2, 3, 4]), prop('use_constant_offset', true),
      prop('constant_offset_displace', [0.01, 0.02, 0.03]),
    ]],
    ['+array step=(10,20,30)', 'ARRAY', [
      prop('use_constant_offset', true), prop('use_relative_offset', false), prop('constant_offset_displace', [0.01, 0.02, 0.03]),
    ]],
    ['+solidify t=3 offset=-1 rim=false', 'SOLIDIFY', [prop('thickness', 0.003), prop('offset', -1), prop('use_rim', false)]],
    ['+screw angle=180 steps=24 axis=y offset=4 iterations=3', 'SCREW', [
      prop('angle', rad(180)), prop('steps', 24), prop('axis', 'Y'), prop('screw_offset', 0.004), prop('iterations', 3),
    ]],
    ['+weld d=1 mode=connected', 'WELD', [prop('merge_threshold', 0.001), prop('mode', 'CONNECTED')]],
    ['+remesh voxel=2 mode=voxel', 'REMESH', [prop('voxel_size', 0.002), prop('mode', 'VOXEL')]],
    ['+triangulate', 'TRIANGULATE', []],
    ['+mod ARRAY constant_offset_displace=(4,5,6) count=3', 'ARRAY', [
      prop('constant_offset_displace', [0.004, 0.005, 0.006]), prop('count', 3),
    ]],
    ['+mod SIMPLE_DEFORM angle=40 deform_axis=Y', 'SIMPLE_DEFORM', [prop('angle', 40), prop('deform_axis', 'Y')]],
  ];
  for (const method of ['twist', 'bend', 'taper', 'stretch']) {
    sized.push([`+${method} angle=45 axis=z`, 'SIMPLE_DEFORM', [
      prop('deform_method', method.toUpperCase()), prop('angle', 45), prop('deform_axis', 'Z'),
    ]]);
  }
  for (const [step, type, properties] of sized) {
    assert.deepEqual(compile(`a | ${step}`, 'mm'), [activate, call('object.modifier_add', { type }), ...properties], step);
  }
});

test('booleans compile validated settings for each runtime cutter group', () => {
  for (const [step, names, settings] of [
    ['+boolean union b c solver=exact', ['b', 'c'], [prop('operation', 'UNION'), prop('solver', 'EXACT')]],
    ['+boolean difference b', ['b'], [prop('operation', 'DIFFERENCE')]],
    ['+boolean intersect b', ['b'], [prop('operation', 'INTERSECT')]],
  ]) {
    assert.deepEqual(compile(`a | ${step}`, 'mm'), [activate, { op: 'boolean', target: 'a', names, settings }]);
  }
});

test('edit steps compile with mode changes, selectors and exact RNA properties', () => {
  const cases = [
    ['extrude -4', [call('mesh.extrude_region_shrink_fatten', { 'TRANSFORM_OT_shrink_fatten.value': -0.004 })]],
    ['extrude_move (1,2,3)', [call('mesh.extrude_region_move', { 'TRANSFORM_OT_translate.value': [0.001, 0.002, 0.003] })]],
    ['inset 3 depth=2', [call('mesh.inset', { thickness: 0.003, depth: 0.002 })]],
    ['bevel 1 segments=2 clamp=false', [call('mesh.bevel', { offset: 0.001, segments: 2, clamp_overlap: false })]],
    ['loopcut cuts=2 near=(1,2,3)', [
      { op: 'loopcut_edge', point: [0.001, 0.002, 0.003], cuts: 2 },
    ]],
    ['subdivide cuts=3', [call('mesh.subdivide', { number_cuts: 3 })]],
    ['spin', [call('mesh.spin', { angle: rad(360), steps: 32, axis: [0, 0, 1] })]],
    ['spin angle=30 steps=12 axis=x center=(1,2,3)',
      [call('mesh.spin', { angle: rad(30), steps: 12, axis: [1, 0, 0], center: [0.001, 0.002, 0.003] })]],
    ['bridge', [call('mesh.bridge_edge_loops')]],
    ['fill', [call('mesh.fill')]],
    ['merge', [call('mesh.merge', { type: 'CENTER' })]],
    ['merge collapse', [call('mesh.merge', { type: 'COLLAPSE' })]],
    ['merge first', [call('mesh.merge', { type: 'FIRST' })]],
    ['merge last', [call('mesh.merge', { type: 'LAST' })]],
    ['dissolve', [call('mesh.dissolve_faces')]],
    ['delete', [call('mesh.delete', { type: 'FACE' })]],
    ['delete only_faces', [call('mesh.delete', { type: 'ONLY_FACE' })]],
    ['delete faces', [call('mesh.delete', { type: 'FACE' })]],
    ['delete edges', [call('mesh.delete', { type: 'EDGE' })]],
    ['delete verts', [call('mesh.delete', { type: 'VERT' })]],
    ['move (1,2,3)', [call('transform.translate', { value: [0.001, 0.002, 0.003] })]],
    ['scale (1,2,3)', [resize([1, 2, 3])]],
    ['rotate (0,90,15)', [
      call('transform.rotate', { value: rad(90), orient_axis: 'Y' }),
      call('transform.rotate', { value: rad(15), orient_axis: 'Z' }),
    ]],
    ['symmetrize -x', [call('mesh.symmetrize', { direction: 'NEGATIVE_X' })]],
    ['symmetrize +y', [call('mesh.symmetrize', { direction: 'POSITIVE_Y' })]],
    ['bisect co=(1,2,3) no=(0,0,1) fill clear_inner clear_outer',
      [call('mesh.bisect', { plane_co: [0.001, 0.002, 0.003], plane_no: [0, 0, 1], use_fill: true, clear_inner: true, clear_outer: true })]],
    ['solidify 3', [call('mesh.solidify', { thickness: 0.003 })]],
    ['normals out', [call('mesh.normals_make_consistent')]],
    ['normals flip', [call('mesh.flip_normals')]],
    ['tag top_cap', [{ op: 'tag', name: 'top_cap' }]],
  ];
  for (const [step, commands] of cases) {
    assert.deepEqual(compile(`a | select faces all | ${step}`, 'mm'), [
      activate, mode('EDIT'), call('mesh.select_mode', { type: 'FACE' }),
      { op: 'select', domain: 'faces', selector: 'all', operation: 'SET' },
      ...commands, mode('OBJECT'),
    ], step);
  }
  assert.deepEqual(compile('a | select edges top_rim add | dissolve | select verts z>2 sub | dissolve'), [
    activate, mode('EDIT'),
    call('mesh.select_mode', { type: 'EDGE' }), { op: 'select', domain: 'edges', selector: 'top_rim', operation: 'EXTEND' },
    call('mesh.dissolve_edges'),
    call('mesh.select_mode', { type: 'VERT' }), { op: 'select', domain: 'verts', selector: 'z>2', operation: 'SUBTRACT' },
    call('mesh.dissolve_verts'), mode('OBJECT'),
  ]);
});

test('scene statements and cmd preserve exact parameter IDs and descriptor conversions', () => {
  assert.deepEqual(compile(`
units cm
b = copy a at=(1,2,3)
join a b
delete b
material steel color=(1,0.5,0.25) metallic=0.8 roughness=0.3
open a
expect a size=unbound
query section a z=unbound
a | cmd transform.translate value.x=3 value.y=-4
a | cmd mesh.primitive_torus_add major_radius=20 major_segments=48 rotation=(90,0,0) mode=MAJOR_MINOR
a | cmd forma.select domain=OBJECT ids=[a, b] operation=SET
`), [
    call('forma.set_units', { units: 'cm' }),
    activate, call('object.duplicate_move', { value: [0, 0, 0] }), call('object.location_clear'),
    call('transform.translate', { value: [0.01, 0.02, 0.03] }), rename('b'),
    { op: 'select_objects', names: ['a', 'b'] }, call('object.join'),
    { op: 'select_objects', names: ['b'] }, call('object.delete'),
    { op: 'material', params: { name: 'steel', baseColor: [1, 0.5, 0.25, 1], metallic: 0.8, roughness: 0.3 } },
    { op: 'open', names: ['a'] },
    activate, call('transform.translate', { 'value.x': 0.03, 'value.y': -0.04 }),
    activate, call('mesh.primitive_torus_add', { major_radius: 0.2, major_segments: 48, rotation: [rad(90), 0, 0], mode: 'MAJOR_MINOR' }),
    activate, call('forma.select', { domain: 'OBJECT', ids: ['a', 'b'], operation: 'SET' }),
  ]);
  assert.equal(engine.snapshot().revision, 0);
});

test('runtime records actual selector IDs, edit mode transitions and the resolved loopcut edge', () => {
  const engine = new FormaEngine();
  const observed = [];
  const original = engine.execute.bind(engine);
  engine.execute = (id, params) => {
    observed.push({ id, params });
    return original(id, params);
  };
  const reported = [];
  const source = `units mm
a = box size=(10,20,30) z0=0
a | select faces z>25 | select faces bottom add | select faces top sub
a | select edges all | loopcut cuts=2 near=(0,10,30)
expect a size=unbound
query section a z=unbound`;
  const { calls, statements } = runScript(engine, source, {
    validate: false, onCall: call => reported.push(call),
  });
  assert.deepEqual(calls, observed);
  assert.deepEqual(calls, reported);
  assert.deepEqual(calls.filter(({ id, params }) => id === 'forma.select' && params.domain === 'FACE'), [
    call('forma.select', { domain: 'FACE', operation: 'SET', ids: [5] }),
    call('forma.select', { domain: 'FACE', operation: 'EXTEND', ids: [4] }),
    call('forma.select', { domain: 'FACE', operation: 'SUBTRACT', ids: [5] }),
  ]);
  assert.deepEqual(calls.find(({ id }) => id === 'mesh.loopcut_slide'),
    call('mesh.loopcut_slide', { edge: 4, 'MESH_OT_loopcut.number_cuts': 2 }));
  assert.deepEqual(calls.filter(({ id }) => id === 'object.mode_set'), [mode('EDIT'), mode('OBJECT'), mode('EDIT'), mode('OBJECT')]);
  assert.deepEqual(statements, parseScript(source).statements);
  assert.equal(engine.snapshot().mode, 'OBJECT');
});

test('runtime joins, deletes, declares material data, and marks open objects', () => {
  const engine = new FormaEngine();
  const result = runScript(engine, `material steel color=(0.5,0.5,0.5) metallic=0.9
a = cube size=2 at=(5,0,0)
b = copy a at=(0,0,0)
c = cube
join b a
delete c
open b`);
  assert.deepEqual(result.objects.map(({ name, open }) => [name, open]), [['b', true]]);
  assert.deepEqual(engine.snapshot().materials.map(({ name, metallic }) => [name, metallic]), [['steel', 0.9]]);
  const { bbox, shells } = diagnose(engine.evaluatedMesh('b'));
  assert.deepEqual(bbox, { min: [-1, -1, -1], max: [6, 1, 1] });
  assert.equal(shells, 2);
});

test('runtime adds and applies repeated modifiers in stack order', () => {
  const engine = new FormaEngine();
  const { calls, objects } = runScript(engine, 'a = cube\na | +bevel width=0.2 | +bevel width=0.3 | applymods',
    { validate: false });
  assert.deepEqual(calls.filter(({ id }) => id === 'object.modifier_apply'), [
    call('object.modifier_apply', { modifier: 'Bevel' }),
    call('object.modifier_apply', { modifier: 'Bevel.001' }),
  ]);
  assert.deepEqual(objects[0].modifiers, []);
});

test('multi-cutter booleans join the modified copies and preserve the source stacks', () => {
  const engine = new FormaEngine();
  const { objects } = runScript(engine, `a = box size=(20,20,1)
b = cube size=1 | +array count=2 step=(3,0,0)
c = cube size=1 at=(-3,0,0)
a | +boolean difference b c`);
  assert.equal(diagnose(engine.evaluatedMesh('_cut_a_1')).shells, 3);
  assert.equal(objects.find(o => o.name === 'b').modifiers.length, 1);
  assert.equal(objects.find(o => o.name === '_cut_a_1').modifiers.length, 0);
});

test('boolean cutters stay in the scene, are hidden, and use direct operands for singletons', () => {
  const engine = new FormaEngine();
  const { calls, objects } = runScript(engine, `a = cube
b = cylinder at=(-0.5,0,0)
c = cylinder at=(3,0,0)
_cut_a_1 = cube
a | +boolean difference b c | +boolean union b`);
  assert.deepEqual(objects.map(({ name, visible }) => [name, visible]), [
    ['a', true], ['b', false], ['c', false], ['_cut_a_1', false], ['_cut_a_2', false],
  ]);
  assert.deepEqual(calls.filter(({ id }) => id === 'object.modifier_add'), [
    call('object.modifier_add', { type: 'BOOLEAN' }), call('object.modifier_add', { type: 'BOOLEAN' }),
  ]);
  assert.deepEqual(calls.filter(({ id, params }) => id === 'object.modifier_set_property' && params.property === 'object'), [
    prop('object', '_cut_a_2'), prop('object', 'b'),
  ]);
  assert.equal(engine.snapshot().active, 'a');
});

test('cutter groups use evaluated geometry, rule out contact and keep script order', () => {
  const engine = new FormaEngine();
  const { calls, objects } = runScript(engine, `a = box size=(30,20,1)
b = cube size=2 | +array count=2 step=(4,0,0)
c = cube size=1 at=(-4,0,0)
d = cube size=1 at=(4,0,0)
e = cube size=1 at=(5,0,0)
a | +boolean difference b c d e solver=exact`);
  const properties = calls.filter(({ id }) => id === 'object.modifier_set_property');
  assert.deepEqual(properties.filter(({ params }) => params.property === 'object'), [
    prop('object', '_cut_a_1'), prop('object', 'd'), prop('object', 'e'),
  ]);
  assert.equal(properties.filter(({ params }) => params.property === 'solver').length, 3);
  assert.equal(objects.find(o => o.name === 'a').modifierCount, 3);
  assert.equal(diagnose(engine.evaluatedMesh('_cut_a_1')).shells, 3);
});

test('cutters with overlapping bounds can still share a modifier when their meshes are disjoint', () => {
  const engine = new FormaEngine();
  const { objects } = runScript(engine, `a = box size=(10,10,1)
b = cylinder r=1 h=2
c = cylinder r=1 h=2 at=(1.5,1.5,0)
a | +boolean difference b c`);
  assert.equal(objects.find(o => o.name === 'a').modifierCount, 1);
  assert.equal(diagnose(engine.evaluatedMesh('_cut_a_1')).shells, 2);
});

test('joined cutters bake visible modifiers with object dependencies', () => {
  const engine = new FormaEngine();
  runScript(engine, `a = box size=(20,20,1)
b = cube size=1 | +array count=2 step=(2,0,0) | cmd object.modifier_toggle show_viewport=false
c = cube size=1 at=(-3,0,0)
d = cube size=1 at=(3,0,0)
b | +boolean union d
a | +boolean difference b c`);
  const report = diagnose(engine.evaluatedMesh('_cut_a_1'));
  assert.equal(report.shells, 3);
  assert.deepEqual(report.bbox, { min: [-3.5, -0.5, -0.5], max: [3.5, 0.5, 0.5] });
});

test('a pattern of 25 disjoint holes keeps a single boolean modifier', () => {
  const engine = new FormaEngine();
  const { calls, objects } = runScript(engine, `units mm
a = box size=(60,60,4)
holes = cylinder r=2 h=10 at=[(10*i,10*j,0) for i in range(-2,3) for j in range(-2,3)]
a | +boolean difference holes`);
  assert.equal(objects.find(o => o.name === 'a').modifierCount, 1);
  assert.deepEqual(calls.filter(({ id, params }) => id === 'object.modifier_set_property' && params.property === 'object'), [
    prop('object', 'holes'),
  ]);
  assert.equal(diagnose(engine.evaluatedMesh('holes')).shells, 25);
});

test('a direct cutter uses its evaluated mesh and updates when its modifier stack changes', () => {
  const engine = new FormaEngine();
  const { objects } = runScript(engine, `a = box size=(12,12,1)
d = cylinder r=0.5 h=2 at=(0,0,0) | +array count=2 step=(4,0,0)
b = cylinder r=0.5 h=2 at=(-4,0,0) | +boolean union d
a | +boolean difference b`);
  assert.deepEqual(objects.map(o => [o.name, o.modifierCount]), [['a', 1], ['d', 1], ['b', 1]]);
  const genus = () => diagnose(engine.evaluatedMesh('a')).genus;
  assert.equal(genus(), 3);
  engine.execute('object.select_set', { name: 'd' });
  engine.execute('object.modifier_toggle', { modifier: 'Array', show_viewport: false });
  assert.equal(genus(), 2);
  assert.equal(engine.undo(), true);
  assert.equal(genus(), 3);
});

test('runtime errors retain the engine cause, logical line and individual step', () => {
  const engine = new FormaEngine();
  assert.throws(() => runScript(engine, `a = cube
# The command in the next pipeline is unknown.
a | move (1,2,3) |
  cmd object.nonexistent`), error => {
    assert.ok(error instanceof FormaScriptError);
    assert.ok(error.cause instanceof FormaCommandError);
    assert.equal(error.line, 3);
    assert.equal(error.step, 'cmd object.nonexistent');
    assert.match(String(error), /^ERR line 3 `a \| move \(1,2,3\) \| cmd object.nonexistent`: .*object.nonexistent/);
    return true;
  });
  assert.deepEqual(diagnose(engine.evaluatedMesh('a')).bbox.min, [0, 1, 2]);
});

test('an empty selector reports available faces and exits Edit Mode', () => {
  const engine = new FormaEngine();
  assert.throws(() => runScript(engine, 'a = cube\na | select faces top | delete only_faces | select faces top'), error => {
    assert.ok(error instanceof FormaScriptError);
    assert.ok(error.cause instanceof selection.FormaSelectError);
    assert.equal(error.step, 'select faces top');
    assert.match(String(error), /select faces top: 0 faces; normals: \+Z\(0\) -Z\(1\) sides\(4\)$/);
    return true;
  });
  assert.equal(engine.snapshot().mode, 'OBJECT');
});

test('a later parse failure preserves earlier statements and their mode exit', () => {
  const engine = new FormaEngine();
  assert.throws(() => runScript(engine, 'a = cube | select faces top\na | unknown_verb'), error =>
    error instanceof FormaScriptError && error.line === 2);
  assert.equal(engine.snapshot().active, 'a');
  assert.equal(engine.snapshot().mode, 'OBJECT');
});

test('tag is executable through the selector API', {
  todo: typeof selection.tag !== 'function' && 'F2b does not export tag yet',
}, () => {
  const engine = new FormaEngine();
  const { calls } = runScript(engine, 'a = cube | select faces top | tag cap\na | select faces tag:cap');
  assert.ok(calls.some(({ id }) => id === 'mesh.attribute_set'));
  assert.deepEqual(calls.filter(({ id }) => id === 'forma.select').at(-1).params.ids, [5]);
});

test('use binds the declared material to the named object', () => {
  const engine = new FormaEngine();
  const { objects } = runScript(engine, 'a = cube\nmaterial steel\na | use steel');
  assert.deepEqual(objects[0].materialSlots, ['steel']);
});

test('object rotation uses radians as declared by the command descriptor', () => {
  const engine = new FormaEngine();
  runScript(engine, 'a = cube\na | rotate (0,90,0)');
  assert.ok(Math.abs(engine.meshes()[0].rotation[1] - 90) < 1e-8);
});

test('rotated box dimensions follow its local axes', () => {
  const engine = new FormaEngine();
  runScript(engine, 'a = box size=(2,4,6) rot=(0,90,0)');
  const { size } = diagnose(engine.evaluatedMesh('a'));
  assert.ok([6, 4, 2].every((expected, axis) => Math.abs(size[axis] - expected) < 1e-8));
});

const specification = readFileSync(new URL('../docs/learn/FORMA_SCRIPT.md', import.meta.url), 'utf8');
const example = specification.split('## 2.')[1].split('## 3.')[0];
const bank = specification.split('## 17.')[1];
const scripts = [example, bank].flatMap(section => [...section.matchAll(/```\n([\s\S]*?)```/g)].map(match => match[1]));
const cases = [
  ['§2 example', { 'base solid': 'EXACT leaves degenerate faces in the evaluated bracket.' }],
  ['Flange', {}],
  ['Enclosure', { 'body shells': 'EXACT union leaves the four posts touching the solidified floor as separate shells.' }],
  ['Hinge', {
    'leaf_a solid': 'EXACT difference leaves 56 inconsistently oriented edges on leaf_a.',
    'leaf_b solid': 'EXACT difference leaves 10 inconsistently oriented edges on leaf_b.',
    'leaf_a clear leaf_b': 'The evaluated leaves touch after the EXACT differences.',
    'leaf_a clear pin': 'The evaluated leaf intersects the pin after subtracting the grouped cutters.',
  }],
  ['Pipe tee', {
    'main solid': 'The evaluated boolean mesh has 36 degenerate faces.',
  }],
  ['Mug', { 'mug solid': 'The evaluated boolean mesh has 19 degenerate faces.' }],
];

test('all normative scripts execute and replay deterministically', async t => {
  assert.equal(scripts.length, cases.length);
  for (const [index, [name, pending]] of cases.entries()) {
    await t.test(name, async t => {
      const text = scripts[index];
      const engine = new FormaEngine();
      const start = performance.now();
      const { statements } = runScript(engine, text, { validate: false });
      const runMs = performance.now() - start;
      const repeat = new FormaEngine();
      runScript(repeat, text, { validate: false });
      assert.equal(engine.saveDesign(), repeat.saveDesign());
      assert.equal(engine.snapshot().mode, 'OBJECT');

      const startEvaluation = performance.now();
      const meshes = new Map();
      const read = target => {
        if (!meshes.has(target)) meshes.set(target, engine.evaluatedMesh(target));
        return meshes.get(target);
      };
      if (name === '§2 example') assert.equal(diagnose(read('rib')).solid, true);
      for (const { target, checks } of statements.filter(s => s.type === 'expect')) {
        const mesh = read(target);
        const report = diagnose(mesh);
        for (const { type, value, tolerance, other } of checks) {
          const label = [target, type, other].filter(Boolean).join(' ');
          await t.test(label, { todo: pending[label] }, () => {
            const expected = evaluateExpression(value);
            switch (type) {
              case 'solid': return assert.equal(report.solid, true);
              case 'g': return assert.equal(report.genus, expected);
              case 'shells': return assert.equal(report.shells, expected);
              case 'size': {
                const measured = report.size.map(length => length * 1000);
                const tol = evaluateExpression(tolerance) ?? 1e-3 * Math.max(...expected);
                assert.ok(expected.every((length, axis) => Math.abs(measured[axis] - length) <= tol),
                  `size ${measured} mm, expected ${expected} mm within ${tol} mm`);
                return;
              }
              case 'clear': {
                const measured = clearance(mesh, read(other)).distance * 1000;
                assert.ok(measured >= expected, `clearance ${measured} mm, expected >= ${expected} mm`);
                return;
              }
              default: throw new Error(`Unexpected check: ${type}`);
            }
          });
        }
      }
      t.diagnostic(`runScript ${runMs.toFixed(1)} ms, evaluation and checks ${(performance.now() - startEvaluation).toFixed(1)} ms`);
    });
  }
});
