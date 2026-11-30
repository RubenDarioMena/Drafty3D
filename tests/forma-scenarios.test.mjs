import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FormaEngine } from '../learn/src/forma/engine.js';
import { fromEdit } from '../learn/src/mesh.js';
import { ModifierStack } from '../learn/src/modifiers/stack.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/forma-scenarios-blender.json', import.meta.url), 'utf8'));
const FLOAT32_EPSILON = 2 ** -23;

function selectionIds(engine, step) {
  const { domain = 'VERT' } = step.params;
  const selector = step.selector;
  if (domain === 'OBJECT') {
    return selector.names === 'ALL' ? engine.state.objects.map(object => object.name) : selector.names;
  }
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  const mesh = object.mesh;
  const records = domain === 'VERT' ? mesh.verts.map((point, id) => ({ id, points: [point] }))
    : domain === 'EDGE' ? mesh.edges.map((edge, id) => ({ id, points: edge.map(index => mesh.verts[index]) }))
      : mesh.faces.map((face, id) => ({ id, points: face.map(index => mesh.verts[index]) }));
  const centers = records.map(({ points }) => points.reduce((sum, point) =>
    sum.map((value, axis) => value + point[axis] / points.length), [0, 0, 0]));
  if (selector.extreme) {
    const axis = 'xyz'.indexOf(selector.extreme.axis);
    const values = centers.map(point => point[axis]);
    const bound = selector.extreme.side === 'MAX' ? Math.max(...values) : Math.min(...values);
    return records.filter((_, index) => Math.abs(values[index] - bound) <= 1e-6).map(record => record.id);
  }
  if (selector.nearest) {
    const distances = centers.map(point => point.reduce((sum, value, axis) =>
      sum + (value - selector.nearest[axis]) ** 2, 0));
    const nearest = Math.min(...distances);
    return records.filter((_, index) => Math.abs(distances[index] - nearest) <= 1e-12).map(record => record.id);
  }
  if (selector.all) return records.map(record => record.id);
  throw new TypeError(`Unknown selector in Forma scenario: ${JSON.stringify(selector)}`);
}

function trianglesOf(display) {
  const triangles = [];
  for (let offset = 0; offset < display.indices.length; offset += 3) {
    triangles.push([0, 1, 2].map(corner => {
      const index = display.indices[offset + corner] * 3;
      return [display.positions[index], display.positions[index + 1], display.positions[index + 2]];
    }));
  }
  return triangles;
}

const pointKey = point => point.map(value => Math.fround(value).toString()).join(',');
const edgeKey = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;

function triangleNormal(triangle) {
  const [a, b, c] = triangle;
  const u = b.map((value, axis) => value - a[axis]);
  const v = c.map((value, axis) => value - a[axis]);
  const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const length = Math.hypot(...normal);
  return length ? normal.map(value => value / length) : [0, 0, 0];
}

function samePlane(first, second) {
  const a = triangleNormal(first), b = triangleNormal(second);
  const tolerance = 32 * FLOAT32_EPSILON;
  if (a.reduce((sum, value, axis) => sum + value * b[axis], 0) < 1 - tolerance) return false;
  const distance = point => Math.abs(a.reduce((sum, value, axis) => sum + value * (point[axis] - first[0][axis]), 0));
  return second.every(point => distance(point) <= tolerance * Math.max(1, ...point.map(Math.abs)));
}

function trianglePatches(triangles) {
  const trianglesByEdge = new Map(), pointByKey = new Map();
  triangles.forEach((triangle, index) => {
    for (const point of triangle) pointByKey.set(pointKey(point), point.map(Math.fround));
    for (let corner = 0; corner < 3; corner++) {
      const a = pointKey(triangle[corner]), b = pointKey(triangle[(corner + 1) % 3]);
      const key = edgeKey(a, b), list = trianglesByEdge.get(key) ?? [];
      list.push({ index, from: a, to: b });
      trianglesByEdge.set(key, list);
    }
  });
  const neighbors = triangles.map(() => new Set());
  for (const edge of trianglesByEdge.values()) for (let a = 0; a < edge.length; a++) {
    for (let b = a + 1; b < edge.length; b++) {
      const left = edge[a].index, right = edge[b].index;
      if (left !== right && samePlane(triangles[left], triangles[right])) {
        neighbors[left].add(right); neighbors[right].add(left);
      }
    }
  }
  const unseen = new Set(triangles.map((_, index) => index)), loops = [];
  while (unseen.size) {
    const first = unseen.values().next().value, component = [], queue = [first];
    unseen.delete(first);
    while (queue.length) {
      const current = queue.pop(); component.push(current);
      for (const neighbor of neighbors[current]) if (unseen.delete(neighbor)) queue.push(neighbor);
    }
    const directedEdges = [];
    for (const [key, uses] of trianglesByEdge) {
      const local = uses.filter(use => component.includes(use.index));
      if (local.length === 1) directedEdges.push(local[0]);
    }
    const outgoing = new Map();
    for (const edge of directedEdges) {
      const list = outgoing.get(edge.from) ?? [];
      list.push(edge); outgoing.set(edge.from, list);
    }
    const remaining = new Set(directedEdges);
    while (remaining.size) {
      const start = [...remaining].sort((a, b) => a.from.localeCompare(b.from))[0];
      const cycle = [start.from];
      let edge = start, guard = directedEdges.length + 1;
      while (edge && remaining.delete(edge) && guard-- > 0) {
        cycle.push(edge.to);
        if (edge.to === cycle[0]) break;
        edge = (outgoing.get(edge.to) ?? []).find(candidate => remaining.has(candidate));
      }
      if (cycle.length > 3 && cycle.at(-1) === cycle[0]) {
        cycle.pop();
        let shortened = true;
        while (shortened && cycle.length > 3) {
          shortened = false;
          for (let index = 0; index < cycle.length; index++) {
            const previous = pointByKey.get(cycle[(index + cycle.length - 1) % cycle.length]);
            const current = pointByKey.get(cycle[index]);
            const next = pointByKey.get(cycle[(index + 1) % cycle.length]);
            const a = current.map((value, axis) => value - previous[axis]);
            const b = next.map((value, axis) => value - current[axis]);
            const cross = [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
            const scale = Math.max(1, ...previous.map(Math.abs), ...current.map(Math.abs), ...next.map(Math.abs));
            const span = Math.hypot(...next.map((value, axis) => value - previous[axis]));
            if (span && Math.hypot(...cross) / span <= 32 * FLOAT32_EPSILON * scale) {
              cycle.splice(index, 1); shortened = true; break;
            }
          }
        }
        const rotations = cycle.map((_, offset) => [...cycle.slice(offset), ...cycle.slice(0, offset)]);
        const reversed = [...cycle].reverse();
        reversed.forEach((_, offset) => rotations.push([...reversed.slice(offset), ...reversed.slice(0, offset)]));
        rotations.sort((a, b) => a.join(';').localeCompare(b.join(';')));
        loops.push(rotations[0].map(key => pointByKey.get(key)));
      }
    }
  }
  return loops.sort((a, b) => a.length - b.length || JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function cycleError(actual, expected) {
  if (actual.length !== expected.length) return Infinity;
  let best = Infinity;
  for (const direction of [expected, [...expected].reverse()]) {
    for (let offset = 0; offset < actual.length; offset++) {
      let error = 0;
      for (let vertex = 0; vertex < actual.length; vertex++) for (let axis = 0; axis < 3; axis++) {
        const a = actual[vertex][axis], b = direction[(vertex + offset) % direction.length][axis];
        const tolerance = 4 * FLOAT32_EPSILON * Math.max(1, Math.abs(b));
        error = Math.max(error, Math.abs(a - b) / tolerance);
      }
      best = Math.min(best, error);
    }
  }
  return best;
}

function compareTriangleSoup(actual, expected, label) {
  const actualLoops = trianglePatches(actual), expectedLoops = trianglePatches(expected);
  assert.equal(actualLoops.length, expectedLoops.length,
    `${label}: planar evaluated boundaries (${actualLoops.length} Forma, ${expectedLoops.length} Blender)`);
  const unmatched = new Set(expectedLoops.map((_, index) => index));
  for (const [index, cycle] of actualLoops.entries()) {
    let nearest = Infinity, match = -1;
    for (const candidate of unmatched) {
      const error = cycleError(cycle, expectedLoops[candidate]);
      if (error < nearest) { nearest = error; match = candidate; }
      if (error === 0) break;
    }
    assert.ok(nearest <= 1, `${label}: planar boundary ${index} differs from Blender; ` +
      `float32-scaled error ${nearest}, closest boundary ${match}`);
    unmatched.delete(match);
  }
  assert.equal(unmatched.size, 0, `${label}: every Blender planar boundary was matched`);
}

function histogram(values) {
  return values.reduce((counts, value) => {
    const key = String(value ?? 0);
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
}

function replay(scenario) {
  const engine = new FormaEngine();
  for (const step of scenario.steps) {
    const params = structuredClone(step.params);
    if (step.selector) params.ids = selectionIds(engine, step);
    assert.doesNotThrow(() => engine.execute(step.operator, params),
      `${scenario.name}: execute ${step.operator} ${JSON.stringify(step.params)}`);
  }
  const displays = new Map(engine.meshes().map(display => [display.name, display]));
  const objects = new Map(engine.state.objects.map(object => [object.name, object]));
  return { engine, displays, objects };
}

function evaluatedMesh(engine, object) {
  const transform = { location: [...object.location], rotation: [...object.rotation], scale: [...object.scale] };
  const stack = new ModifierStack(fromEdit(object.mesh));
  stack.base.transform = transform;
  const targets = engine.state.objects.map(target => {
    const mesh = fromEdit(target.mesh);
    mesh.transform = { location: [...target.location], rotation: [...target.rotation], scale: [...target.scale] };
    return { name: target.name, mesh, transform: mesh.transform };
  });
  for (const modifier of object.modifiers ?? []) {
    const settings = modifier.object != null ? { ...modifier, targets } : modifier;
    const entry = stack.add(modifier.type, settings);
    entry.name = modifier.name;
    entry.show_viewport = modifier.show_viewport ?? true;
  }
  return stack.evaluate({ frame: 1, consumeBase: true });
}

function evaluatedFaces(mesh) {
  return [...mesh.faces.values()].map(face => face.map(id => Array.from(mesh.verts.get(id))));
}

function compareFaceCycles(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label}: evaluated polygon count`);
  const unmatched = new Set(expected.map((_, index) => index));
  for (const [index, cycle] of actual.entries()) {
    let nearest = Infinity, match = -1;
    for (const candidate of unmatched) {
      const error = cycleError(cycle, expected[candidate]);
      if (error < nearest) { nearest = error; match = candidate; }
      if (error === 0) break;
    }
    assert.ok(nearest <= 1, `${label}: polygon ${index} differs from Blender; ` +
      `float32-scaled error ${nearest}, closest polygon ${match}`);
    unmatched.delete(match);
  }
  assert.equal(unmatched.size, 0, `${label}: every Blender polygon was matched`);
}

function compareScenarioState(engine, scenario, objects) {
  const label = scenario.name;
  assert.equal(engine.state.mode, scenario.mode, `${label}: mode`);
  assert.equal(engine.state.active, scenario.active, `${label}: active object`);
  assert.deepEqual([...engine.state.selected].sort(), scenario.selected, `${label}: selected objects`);
  assert.deepEqual([...objects.keys()].sort(), scenario.objects.map(object => object.name).sort(),
    `${label}: object names`);
  for (const reference of scenario.objects) {
    const object = objects.get(reference.name);
    assert.ok(object, `${label}: object ${reference.name}`);
    assert.equal(engine.state.selected.includes(reference.name), reference.selected,
      `${label}: ${reference.name} selection`);
    assert.equal(engine.state.active === reference.name, reference.active,
      `${label}: ${reference.name} active state`);
    for (const field of ['location', 'scale']) reference[field].forEach((expected, axis) => {
      const actual = object[field][axis];
      const tolerance = 4 * FLOAT32_EPSILON * Math.max(1, Math.abs(expected));
      assert.ok(Math.abs(actual - expected) <= tolerance,
        `${label}: ${reference.name}.${field}[${axis}] ${actual} != ${expected}`);
    });
    reference.rotation.forEach((radians, axis) => {
      const actual = object.rotation[axis] * Math.PI / 180;
      const tolerance = 4 * FLOAT32_EPSILON * Math.max(1, Math.abs(radians));
      assert.ok(Math.abs(actual - radians) <= tolerance,
        `${label}: ${reference.name}.rotation[${axis}] ${actual} != ${radians}`);
    });
    assert.deepEqual((object.materialSlots ?? []).map(material => material?.name ?? null),
      reference.mesh.materialSlots, `${label}: ${reference.name} material slots`);
    if (reference.mesh.materialSlots.length || reference.mesh.materialIndices.some(index => index !== 0)) {
      const actualFaceMaterials = object.mesh.materialIndices ?? object.mesh.faces.map(() => 0);
      assert.deepEqual(histogram(actualFaceMaterials), histogram(reference.mesh.materialIndices),
        `${label}: ${reference.name} face materials`);
    }
    const shapeKeys = object.mesh.shapeKeys ?? [];
    assert.equal(shapeKeys.length, reference.mesh.shapeKeys.length, `${label}: ${reference.name} shape key count`);
    shapeKeys.forEach((key, index) => {
      const expected = reference.mesh.shapeKeys[index];
      assert.equal(key.name, expected.name, `${label}: ${reference.name} shape key ${index} name`);
      const value = key.value ?? 0;
      const tolerance = 4 * FLOAT32_EPSILON * Math.max(1, Math.abs(expected.value));
      assert.ok(Math.abs(value - expected.value) <= tolerance,
        `${label}: ${reference.name} shape key ${key.name} value ${value} != ${expected.value}`);
    });
  }
}

for (const scenario of fixture.scenarios) {
  test(`Forma replays Blender session state ${scenario.name}`, () => {
    const { engine, displays, objects } = replay(scenario);
    compareScenarioState(engine, scenario, objects);
  });

  if (scenario.name === 'low-poly-chair') {
    test.todo('Forma mesh.bevel after object.modifier_apply on the inset chair seat', () => {
      const { engine, objects } = replay(scenario);
      const actual = evaluatedMesh(engine, objects.get('Cube'));
      const reference = scenario.objects.find(object => object.name === 'Cube').mesh;
      assert.equal(actual.verts.size, reference.vertices, 'evaluated vertex count');
      assert.equal(actual.edges.size, reference.edges, 'evaluated edge count');
      assert.equal(actual.faces.size, reference.polygons, 'evaluated polygon count');
      compareFaceCycles(evaluatedFaces(actual), reference.faces, scenario.name);
    });
  } else if (scenario.name === 'two-object-boolean') {
    test(`Forma BOOLEAN modifier matches Blender surface ${scenario.name}`, () => {
      const { engine, displays } = replay(scenario);
      const display = displays.get('Cube');
      const reference = scenario.objects.find(object => object.name === 'Cube').mesh;
      compareTriangleSoup(trianglesOf(display), reference.triangles, scenario.name);
    });
    test.todo('Forma BOOLEAN modifier evaluated topology after object.modifier_add', () => {
      const { engine, objects } = replay(scenario);
      const actual = evaluatedMesh(engine, objects.get('Cube'));
      const reference = scenario.objects.find(object => object.name === 'Cube').mesh;
      assert.equal(actual.verts.size, reference.vertices, 'evaluated vertex count');
      assert.equal(actual.edges.size, reference.edges, 'evaluated edge count');
      assert.equal(actual.faces.size, reference.polygons, 'evaluated polygon count');
      compareFaceCycles(evaluatedFaces(actual), reference.faces, scenario.name);
    });
  } else {
    test(`Forma evaluated mesh matches Blender session ${scenario.name}`, () => {
      const { engine, objects } = replay(scenario);
      for (const reference of scenario.objects) {
        const actual = evaluatedMesh(engine, objects.get(reference.name));
        assert.equal(actual.verts.size, reference.mesh.vertices,
          `${scenario.name}: ${reference.name} evaluated vertices`);
        assert.equal(actual.edges.size, reference.mesh.edges,
          `${scenario.name}: ${reference.name} evaluated edges`);
        assert.equal(actual.faces.size, reference.mesh.polygons,
          `${scenario.name}: ${reference.name} evaluated polygons`);
        compareFaceCycles(evaluatedFaces(actual), reference.mesh.faces,
          `${scenario.name}: ${reference.name} evaluated mesh`);
      }
    });
  }
}

