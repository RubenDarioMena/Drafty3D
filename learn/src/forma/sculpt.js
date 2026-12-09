// Sculpt Mode for Forma: brush strokes, masks, line project, trim gestures, mesh filters and voxel remesh.
//
// Behaviour follows Blender 5.3 as observed from the running app (tests/fixtures/sculpt-inventory.json,
// docs/learn/forma-sculpt.md), not its source. Commands keep Blender's identifiers. Everything works on
// the edit mesh of the active object ({ verts, faces, attributes }) in world space, so a brush radius
// means the same on a scaled object, and writes object-space positions back.
import { Matrix4, Vector3 } from 'three';
import { fromEdit, toEdit } from '../mesh.js';
import { objectMatrix } from '../scene-ops.js';
import { evaluateBoolean } from '../modifiers/boolean.js';
import { evaluateVoxelRemesh } from '../modifiers/voxel-remesh.js';
import { project, ray } from '../view/project.js';
import { worldTransform } from './object-scene.js';
import { forkDocument } from './state.js';

/** Blender keeps the sculpt mask as this point attribute: 0 free, 1 protected. */
export const MASK_ATTRIBUTE = '.sculpt_mask';

// The essential brushes Forma implements, with the settings Blender 5.3 ships for them
// (tests/forma-sculpt.test.mjs checks them against the inventory). Group follows the asset shelf.
export const SCULPT_BRUSHES = Object.freeze({
  'Draw': { type: 'DRAW', group: 'Add & Subtract', strength: 0.5, falloff: 'SMOOTH' },
  'Draw Sharp': { type: 'DRAW_SHARP', group: 'Add & Subtract', strength: 0.5, falloff: 'POW4' },
  'Clay Strips': { type: 'CLAY_STRIPS', group: 'Add & Subtract', strength: 0.5, falloff: 'SMOOTHER', planeOffset: 0.15 },
  'Inflate/Deflate': { type: 'INFLATE', group: 'Add & Subtract', strength: 0.5, falloff: 'SMOOTH' },
  'Crease Polish': { type: 'CREASE', group: 'Add & Subtract', strength: 0.25, falloff: 'SMOOTH', pinch: 0.5 },
  'Crease Sharp': { type: 'CREASE', group: 'Add & Subtract', strength: 0.6, falloff: 'POW4', pinch: 0.8 },
  'Flatten/Contrast': { type: 'PLANE', group: 'Contrast', strength: 0.5, falloff: 'SMOOTH', area: 1, height: 1, depth: 1, inversion: 'INVERT_DISPLACEMENT' },
  'Scrape/Fill': { type: 'PLANE', group: 'Contrast', strength: 0.7, falloff: 'SMOOTH', area: 0.5, height: 1, depth: 0, inversion: 'SWAP_DEPTH_AND_HEIGHT' },
  'Fill/Deepen': { type: 'PLANE', group: 'Contrast', strength: 0.7, falloff: 'SMOOTH', area: 1, height: 0, depth: 1, inversion: 'SWAP_DEPTH_AND_HEIGHT' },
  'Plateau': { type: 'PLANE', group: 'Contrast', strength: 0.6, falloff: 'SMOOTH', hardness: 0.5, area: 1, height: 1, depth: 1, inversion: 'INVERT_DISPLACEMENT' },
  'Trim': { type: 'PLANE', group: 'Contrast', strength: 0.7, falloff: 'SMOOTH', hardness: 0.6, area: 0.6, height: 1, depth: 0, inversion: 'SWAP_DEPTH_AND_HEIGHT' },
  'Smooth': { type: 'SMOOTH', group: 'Contrast', strength: 0.7, falloff: 'SMOOTH' },
  'Grab': { type: 'GRAB', group: 'Transform', strength: 0.4, falloff: 'SMOOTH' },
  'Pinch/Magnify': { type: 'PINCH', group: 'Transform', strength: 0.5, falloff: 'SMOOTH' },
  'Mask': { type: 'MASK', group: 'General', strength: 1, falloff: 'SMOOTH', hardness: 0.5 },
});
export const SCULPT_BRUSH_NAMES = Object.freeze(Object.keys(SCULPT_BRUSHES));

// Brush displacement per dab, as a fraction of the radius at full strength. Dabs are spaced at a tenth of
// the brush diameter, as Blender's default spacing; these give a visible change per stroke at default strength.
const DAB = { DRAW: 0.1, DRAW_SHARP: 0.1, INFLATE: 0.08, CREASE: 0.1, PINCH: 0.25, CLAY_STRIPS: 0.5, PLANE: 0.5, SMOOTH: 0.5 };
const SPACING = 0.2; // of the radius: 10% of the diameter

const falloffs = {
  SMOOTH: q => 1 - q * q * (3 - 2 * q),
  SMOOTHER: q => 1 - q * q * q * (q * (q * 6 - 15) + 10),
  SPHERE: q => Math.sqrt(Math.max(0, 1 - q * q)),
  ROOT: q => 1 - Math.sqrt(q),
  SHARP: q => (1 - q) ** 2,
  POW4: q => (1 - q) ** 4,
  LINEAR: q => 1 - q,
  CONSTANT: () => 1,
};

function falloffFor(brush) {
  const curve = falloffs[brush.falloff] ?? falloffs.SMOOTH;
  const hardness = brush.hardness ?? 0;
  return q => {
    if (q >= 1) return 0;
    const t = q <= hardness ? 0 : (q - hardness) / (1 - hardness);
    return curve(t);
  };
}

// ---------------------------------------------------------------- mesh helpers

function activeMeshObject(engine) {
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  if (!object) throw new RangeError('An active object is required');
  if ((object.type ?? 'MESH') !== 'MESH') throw new RangeError('Sculpt Mode needs a mesh object');
  return object;
}

function matrices(engine, object) {
  const world = objectMatrix(worldTransform(engine.state, object));
  return { world, inverse: world.clone().invert() };
}

function worldPositions(verts, world) {
  const out = new Float64Array(verts.length * 3), point = new Vector3();
  verts.forEach((vertex, index) => {
    point.set(vertex[0], vertex[1], vertex[2]).applyMatrix4(world);
    out[index * 3] = point.x; out[index * 3 + 1] = point.y; out[index * 3 + 2] = point.z;
  });
  return out;
}

/** Area-weighted vertex normals (Newell normals of each polygon), unit length. */
export function vertexNormals(positions, faces) {
  const normals = new Float64Array(positions.length);
  for (const face of faces) {
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < face.length; i++) {
      const a = face[i] * 3, b = face[(i + 1) % face.length] * 3;
      nx += (positions[a + 1] - positions[b + 1]) * (positions[a + 2] + positions[b + 2]);
      ny += (positions[a + 2] - positions[b + 2]) * (positions[a] + positions[b]);
      nz += (positions[a] - positions[b]) * (positions[a + 1] + positions[b + 1]);
    }
    for (const vertex of face) {
      normals[vertex * 3] += nx; normals[vertex * 3 + 1] += ny; normals[vertex * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length; normals[i + 1] /= length; normals[i + 2] /= length;
  }
  return normals;
}

function neighbours(faces, count) {
  const sets = Array.from({ length: count }, () => new Set());
  for (const face of faces) {
    for (let i = 0; i < face.length; i++) {
      const a = face[i], b = face[(i + 1) % face.length];
      sets[a].add(b); sets[b].add(a);
    }
  }
  return sets.map(set => Int32Array.from(set));
}

export function maskValues(edit) {
  const values = edit.attributes?.[MASK_ATTRIBUTE]?.values;
  const mask = new Float32Array(edit.verts.length);
  if (values) values.forEach((value, index) => { if (Number.isFinite(value)) mask[index] = value; });
  return mask;
}

function withMask(edit, mask) {
  const attributes = { ...(edit.attributes ?? {}) };
  if (mask.some(value => value > 0)) {
    attributes[MASK_ATTRIBUTE] = { domain: 'POINT', dataType: 'FLOAT', values: Array.from(mask) };
  } else delete attributes[MASK_ATTRIBUTE];
  const result = { ...edit };
  if (Object.keys(attributes).length) result.attributes = attributes;
  else delete result.attributes;
  return result;
}

/** Writes world positions back as object-space vertices, keeping the arrays of unmoved vertices. */
function withPositions(edit, positions, inverse, changed) {
  const verts = edit.verts.slice(), point = new Vector3();
  for (const index of changed) {
    point.set(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]).applyMatrix4(inverse);
    verts[index] = [point.x, point.y, point.z];
  }
  return { ...edit, verts };
}

function mirrorer(world, inverse) {
  const point = new Vector3();
  return {
    point(p, axes) {
      point.set(...p).applyMatrix4(inverse);
      axes.forEach((flip, axis) => { if (flip) point.setComponent(axis, -point.getComponent(axis)); });
      return point.applyMatrix4(world).toArray();
    },
    direction(d, axes) {
      point.set(...d).transformDirection(inverse);
      axes.forEach((flip, axis) => { if (flip) point.setComponent(axis, -point.getComponent(axis)); });
      return point.transformDirection(world).toArray();
    },
  };
}

/** Every combination of the enabled mirror axes, the stroke itself first (as Blender's symmetry passes). */
function symmetryPasses(mirror) {
  const passes = [[false, false, false]];
  mirror.forEach((on, axis) => {
    if (!on) return;
    for (const pass of [...passes]) passes.push(pass.map((value, index) => index === axis ? !value : value));
  });
  return passes;
}

// ---------------------------------------------------------------- brush strokes

/**
 * One stroke of one brush. Samples are added as the pointer moves; the stroke places dabs along them at
 * Blender's default spacing and deforms the mesh in world space. The same samples give the same result,
 * so a live preview and the recorded command agree.
 */
export class SculptStroke {
  constructor(edit, world, inverse, params) {
    const brush = SCULPT_BRUSHES[params.brush];
    if (!brush) throw new RangeError(`Unknown sculpt brush: ${params.brush}`);
    this.edit = edit;
    this.world = world;
    this.inverse = inverse;
    this.brush = brush;
    this.strength = Number.isFinite(params.strength) ? params.strength : brush.strength;
    this.sign = params.mode === 'INVERT' ? -1 : 1;
    this.mirror = [params.use_mirror_x, params.use_mirror_y, params.use_mirror_z].map(Boolean);
    this.falloff = falloffFor(brush);
    this.positions = worldPositions(edit.verts, world);
    this.original = this.positions.slice();
    this.normals = vertexNormals(this.positions, edit.faces);
    this.mask = maskValues(edit);
    this.maskChanged = false;
    this.changed = new Set();
    this.mirrors = mirrorer(world, inverse);
    this.passes = symmetryPasses(this.mirror);
    this.last = null;
    this.travel = 0;
    this.grab = null;
    if (brush.type === 'SMOOTH' || brush.type === 'GRAB') this.adjacent = neighbours(edit.faces, edit.verts.length);
  }

  /** sample: [x, y, z, nx, ny, nz, radius, pressure] in world space. */
  add(sample) {
    const [x, y, z, nx, ny, nz, radius, pressure = 1] = sample;
    const current = { location: [x, y, z], normal: [nx, ny, nz], radius, pressure };
    if (!(radius > 0)) return;
    if (this.brush.type === 'GRAB') { this.grabTo(current); return; }
    if (!this.last) {
      this.dab(current);
      this.last = current;
      return;
    }
    const from = this.last, step = SPACING * radius;
    const length = Math.hypot(x - from.location[0], y - from.location[1], z - from.location[2]);
    let travelled = this.travel;
    while (travelled + step <= length + 1e-12) {
      travelled += step;
      const t = travelled / length;
      this.dab({
        location: from.location.map((value, axis) => value + (current.location[axis] - value) * t),
        normal: from.normal.map((value, axis) => value + (current.normal[axis] - value) * t),
        radius: from.radius + (radius - from.radius) * t,
        pressure: from.pressure + (pressure - from.pressure) * t,
      });
    }
    this.travel = travelled - length;
    this.last = current;
  }

  dab(sample) {
    for (const axes of this.passes) {
      const mirrored = axes.some(Boolean);
      this.dabAt(mirrored ? this.mirrors.point(sample.location, axes) : sample.location,
        mirrored ? this.mirrors.direction(sample.normal, axes) : sample.normal, sample.radius, sample.pressure);
    }
  }

  /** Vertices inside the brush sphere, with their falloff weight (mask included for deforming brushes). */
  affected(center, radius, useMask = true) {
    const result = [], r2 = radius * radius, p = this.positions;
    for (let i = 0, n = p.length / 3; i < n; i++) {
      const dx = p[i * 3] - center[0], dy = p[i * 3 + 1] - center[1], dz = p[i * 3 + 2] - center[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      let weight = this.falloff(Math.sqrt(d2) / radius);
      if (useMask) weight *= 1 - this.mask[i];
      if (weight > 0) result.push([i, weight]);
    }
    return result;
  }

  areaPlane(center, radius, fallbackNormal) {
    const p = this.positions, n = this.normals, r2 = radius * radius;
    const c = [0, 0, 0], normal = [0, 0, 0];
    let count = 0;
    for (let i = 0, total = p.length / 3; i < total; i++) {
      const dx = p[i * 3] - center[0], dy = p[i * 3 + 1] - center[1], dz = p[i * 3 + 2] - center[2];
      if (dx * dx + dy * dy + dz * dz >= r2) continue;
      for (let axis = 0; axis < 3; axis++) { c[axis] += p[i * 3 + axis]; normal[axis] += n[i * 3 + axis]; }
      count++;
    }
    if (!count) return { point: center, normal: fallbackNormal };
    const length = Math.hypot(...normal) || 1;
    return { point: c.map(value => value / count), normal: normal.map(value => value / length) };
  }

  move(index, dx, dy, dz) {
    const p = this.positions;
    p[index * 3] += dx; p[index * 3 + 1] += dy; p[index * 3 + 2] += dz;
    this.changed.add(index);
  }

  dabAt(center, hitNormal, radius, pressure) {
    const { brush } = this, strength = this.strength * pressure, sign = this.sign;
    const p = this.positions, n = this.normals;
    const length = Math.hypot(...hitNormal);
    const plane = this.areaPlane(center, radius * (brush.area ?? 0.5), length ? hitNormal.map(v => v / length) : [0, 0, 1]);
    const normal = plane.normal;
    switch (brush.type) {
      case 'MASK': {
        for (const [i, weight] of this.affected(center, radius, false)) {
          const before = this.mask[i];
          const amount = strength * weight;
          this.mask[i] = Math.min(1, Math.max(0, sign > 0 ? before + (1 - before) * amount : before - before * amount));
          if (this.mask[i] !== before) this.maskChanged = true;
        }
        return;
      }
      case 'DRAW': case 'DRAW_SHARP': {
        const amount = DAB[brush.type] * radius * strength * sign;
        for (const [i, weight] of this.affected(center, radius)) {
          this.move(i, normal[0] * amount * weight, normal[1] * amount * weight, normal[2] * amount * weight);
        }
        return;
      }
      case 'INFLATE': {
        const amount = DAB.INFLATE * radius * strength * sign;
        for (const [i, weight] of this.affected(center, radius)) {
          this.move(i, n[i * 3] * amount * weight, n[i * 3 + 1] * amount * weight, n[i * 3 + 2] * amount * weight);
        }
        return;
      }
      case 'CREASE': {
        // A crease cuts in by default and raises a ridge inverted, while pinching the surface toward the stroke.
        const amount = -DAB.CREASE * radius * strength * sign, pinch = (brush.pinch ?? 0.5) * strength * 0.5;
        for (const [i, weight] of this.affected(center, radius)) {
          const tx = center[0] - p[i * 3], ty = center[1] - p[i * 3 + 1], tz = center[2] - p[i * 3 + 2];
          const along = tx * normal[0] + ty * normal[1] + tz * normal[2];
          this.move(i,
            (normal[0] * amount + (tx - normal[0] * along) * pinch) * weight,
            (normal[1] * amount + (ty - normal[1] * along) * pinch) * weight,
            (normal[2] * amount + (tz - normal[2] * along) * pinch) * weight);
        }
        return;
      }
      case 'PINCH': {
        const amount = DAB.PINCH * strength * sign;
        for (const [i, weight] of this.affected(center, radius)) {
          const tx = center[0] - p[i * 3], ty = center[1] - p[i * 3 + 1], tz = center[2] - p[i * 3 + 2];
          const along = tx * normal[0] + ty * normal[1] + tz * normal[2];
          this.move(i, (tx - normal[0] * along) * amount * weight, (ty - normal[1] * along) * amount * weight,
            (tz - normal[2] * along) * amount * weight);
        }
        return;
      }
      case 'SMOOTH': {
        const targets = [];
        for (const [i, weight] of this.affected(center, radius)) {
          const ring = this.adjacent[i];
          if (!ring.length) continue;
          let x = 0, y = 0, z = 0;
          for (const j of ring) { x += p[j * 3]; y += p[j * 3 + 1]; z += p[j * 3 + 2]; }
          targets.push([i, weight, x / ring.length, y / ring.length, z / ring.length]);
        }
        const amount = DAB.SMOOTH * strength;
        for (const [i, weight, x, y, z] of targets) {
          const t = Math.min(1, amount * weight);
          this.move(i, (x - p[i * 3]) * t, (y - p[i * 3 + 1]) * t, (z - p[i * 3 + 2]) * t);
        }
        return;
      }
      case 'CLAY_STRIPS': {
        // Builds up to a plane slightly above the surface: only what lies below it rises.
        const offset = (brush.planeOffset ?? 0) * radius * sign;
        const origin = plane.point.map((value, axis) => value + normal[axis] * offset);
        const amount = DAB.CLAY_STRIPS * strength;
        for (const [i, weight] of this.affected(center, radius)) {
          const d = ((p[i * 3] - origin[0]) * normal[0] + (p[i * 3 + 1] - origin[1]) * normal[1] +
            (p[i * 3 + 2] - origin[2]) * normal[2]) * sign;
          if (d >= 0) continue;
          const t = -d * amount * weight * sign;
          this.move(i, normal[0] * t, normal[1] * t, normal[2] * t);
        }
        return;
      }
      case 'PLANE': {
        // Flatten, Scrape, Fill, Plateau and Trim: pull what lies within Height above and Depth below the
        // area plane onto it. Inverted, SWAP_DEPTH_AND_HEIGHT swaps the sides and INVERT_DISPLACEMENT pushes away.
        let height = brush.height * radius, depth = brush.depth * radius, push = 1;
        if (sign < 0) {
          if (brush.inversion === 'SWAP_DEPTH_AND_HEIGHT') [height, depth] = [depth, height];
          else push = -1;
        }
        const amount = DAB.PLANE * strength * push;
        for (const [i, weight] of this.affected(center, radius)) {
          const d = (p[i * 3] - plane.point[0]) * normal[0] + (p[i * 3 + 1] - plane.point[1]) * normal[1] +
            (p[i * 3 + 2] - plane.point[2]) * normal[2];
          if ((d > 0 && d > height) || (d < 0 && -d > depth) || d === 0) continue;
          const t = -d * Math.min(1, amount * weight);
          this.move(i, normal[0] * t, normal[1] * t, normal[2] * t);
        }
        return;
      }
      default:
        throw new RangeError(`Unsupported sculpt brush type: ${brush.type}`);
    }
  }

  /** Grab moves what the first dab touched by the pointer's travel, in every symmetry pass. */
  grabTo(sample) {
    if (!this.grab) {
      this.grab = this.passes.map(axes => {
        const mirrored = axes.some(Boolean);
        const center = mirrored ? this.mirrors.point(sample.location, axes) : sample.location;
        return { axes, start: center, weights: this.affected(center, sample.radius) };
      });
      return;
    }
    const p = this.positions, o = this.original, scale = Math.min(1, this.strength / 0.4) * sample.pressure;
    for (const pass of this.grab) {
      const target = pass.axes.some(Boolean) ? this.mirrors.point(sample.location, pass.axes) : sample.location;
      const delta = target.map((value, axis) => value - pass.start[axis]);
      for (const [i, weight] of pass.weights) {
        for (let axis = 0; axis < 3; axis++) p[i * 3 + axis] = o[i * 3 + axis] + delta[axis] * weight * scale;
        this.changed.add(i);
      }
    }
  }

  result() {
    let edit = this.changed.size ? withPositions(this.edit, this.positions, this.inverse, this.changed) : this.edit;
    if (this.maskChanged) edit = withMask(edit, this.mask);
    return edit;
  }
}

export function strokeFor(engine, params) {
  if (engine.state.mode !== 'SCULPT') throw new Error('Brush strokes need Sculpt Mode');
  const object = activeMeshObject(engine);
  const { world, inverse } = matrices(engine, object);
  return new SculptStroke(object.mesh, world, inverse, params);
}

// ---------------------------------------------------------------- gestures

/** The view a gesture was drawn in, as plain numbers (commands stay serializable and DOM-free). */
export function gestureView(projectView) {
  return {
    width: projectView.width, height: projectView.height, perspective: Boolean(projectView.perspective),
    viewProjection: Array.from(projectView.viewProjection.elements),
    cameraPosition: projectView.cameraPosition.toArray(), forward: projectView.forward.toArray(),
  };
}

function viewFrom(json) {
  if (!json || !Array.isArray(json.viewProjection) || json.viewProjection.length !== 16) {
    throw new RangeError('A gesture needs the view it was drawn in');
  }
  const viewProjection = new Matrix4().fromArray(json.viewProjection);
  return { width: json.width, height: json.height, perspective: Boolean(json.perspective), viewProjection,
    inverseViewProjection: viewProjection.clone().invert(),
    cameraPosition: new Vector3(...json.cameraPosition), forward: new Vector3(...json.forward).normalize() };
}

function insidePolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The gesture shape: a closed screen polygon, or a line with the side it acts on. */
function gestureShape(kind, params) {
  if (kind === 'BOX') {
    const { xmin, xmax, ymin, ymax } = params;
    return { polygon: [[xmin, ymin], [xmax, ymin], [xmax, ymax], [xmin, ymax]] };
  }
  if (kind === 'LASSO') {
    const polygon = (params.path ?? []).map(point => [point[0], point[1]]);
    if (polygon.length < 3) throw new RangeError('A lasso needs at least three points');
    return { polygon };
  }
  const start = [params.xstart, params.ystart], end = [params.xend, params.yend];
  if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 1e-9) throw new RangeError('A line gesture needs two different points');
  return { line: { start, end, flip: Boolean(params.flip), limit: Boolean(params.use_limit_to_segment) } };
}

/** Which side of a gesture line a screen point lies on: positive is the side the gesture acts on. */
function lineSide(line, x, y) {
  const { start, end, flip } = line;
  const side = (end[0] - start[0]) * (y - start[1]) - (end[1] - start[1]) * (x - start[0]);
  return flip ? -side : side;
}

function withinSegment(line, x, y) {
  const { start, end } = line, dx = end[0] - start[0], dy = end[1] - start[1];
  const t = ((x - start[0]) * dx + (y - start[1]) * dy) / (dx * dx + dy * dy);
  return t >= 0 && t <= 1;
}

/** Vertices a gesture covers, as indices, from where they are drawn on screen. */
function gestureVertices(edit, world, view, shape, frontOnly) {
  const positions = worldPositions(edit.verts, world);
  const normals = frontOnly ? vertexNormals(positions, edit.faces) : null;
  const hits = [];
  for (let i = 0; i < edit.verts.length; i++) {
    const point = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
    const screen = project(view, point);
    if (screen.depth <= 0) continue;
    if (frontOnly) {
      const toCamera = view.perspective ? view.cameraPosition.clone().sub(new Vector3(...point)) : view.forward.clone().negate();
      if (toCamera.dot(new Vector3(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2])) <= 0) continue;
    }
    const inside = shape.polygon ? insidePolygon(screen.x, screen.y, shape.polygon)
      : lineSide(shape.line, screen.x, screen.y) > 0 && (!shape.line.limit || withinSegment(shape.line, screen.x, screen.y));
    if (inside) hits.push(i);
  }
  return { hits, positions };
}

function maskValue(mode, value, before) {
  if (mode === 'INVERT') return 1 - before;
  if (mode === 'VALUE_INVERSE') return 1 - value;
  return value;
}

export function maskGesture(engine, kind, params) {
  const object = activeMeshObject(engine);
  const { world } = matrices(engine, object);
  const view = viewFrom(params.view);
  const { hits } = gestureVertices(object.mesh, world, view, gestureShape(kind, params), params.use_front_faces_only);
  const mask = maskValues(object.mesh);
  for (const i of hits) mask[i] = Math.min(1, Math.max(0, maskValue(params.mode, params.value, mask[i])));
  object.mesh = withMask(object.mesh, mask);
}

export function maskFloodFill(engine, params) {
  const object = activeMeshObject(engine);
  const mask = maskValues(object.mesh);
  for (let i = 0; i < mask.length; i++) mask[i] = Math.min(1, Math.max(0, maskValue(params.mode, params.value, mask[i])));
  object.mesh = withMask(object.mesh, mask);
}

function pointAtDepth(view, x, y, depth) {
  const r = ray(view, x, y);
  const along = r.direction.dot(view.forward);
  const t = (depth - r.origin.clone().sub(view.cameraPosition).dot(view.forward)) / (along || 1e-12);
  return r.origin.clone().addScaledVector(r.direction, t);
}

/**
 * Line Project: flattens the side of the mesh the line points to onto the plane through the line along the
 * view, as hard-surface work does to cut a clean bevel or a flat side. Masked vertices stay.
 */
export function projectLineGesture(engine, params) {
  const object = activeMeshObject(engine);
  const { world, inverse } = matrices(engine, object);
  const view = viewFrom(params.view);
  const shape = gestureShape('LINE', params);
  const { hits, positions } = gestureVertices(object.mesh, world, view, shape, params.use_front_faces_only);
  if (!hits.length) return;
  // The plane holds the line and the view direction, so any depth along the view gives the same plane.
  const a = pointAtDepth(view, ...shape.line.start, 1), b = pointAtDepth(view, ...shape.line.end, 1);
  const along = b.clone().sub(a);
  const direction = view.perspective ? a.clone().sub(view.cameraPosition) : view.forward.clone();
  const normal = along.clone().cross(direction).normalize();
  const mask = maskValues(object.mesh), changed = new Set();
  for (const i of hits) {
    const d = (positions[i * 3] - a.x) * normal.x + (positions[i * 3 + 1] - a.y) * normal.y + (positions[i * 3 + 2] - a.z) * normal.z;
    const weight = 1 - mask[i];
    if (!weight || !d) continue;
    positions[i * 3] -= normal.x * d * weight;
    positions[i * 3 + 1] -= normal.y * d * weight;
    positions[i * 3 + 2] -= normal.z * d * weight;
    changed.add(i);
  }
  object.mesh = withPositions(object.mesh, positions, inverse, changed);
}

function signedVolume(verts, faces) {
  let volume = 0;
  for (const face of faces) {
    const a = verts[face[0]];
    for (let i = 1; i + 1 < face.length; i++) {
      const b = verts[face[i]], c = verts[face[i + 1]];
      volume += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
  }
  return volume / 6;
}

function polygonArea(polygon) {
  let area = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) area += polygon[j][0] * polygon[i][1] - polygon[i][0] * polygon[j][1];
  return area / 2;
}

/** The closed solid a trim gesture sweeps through the object, in object space. */
export function trimSolid(view, shape, near, far, inverse) {
  let polygon = shape.polygon;
  if (shape.line) {
    // A line trim cuts away a half-space: a polygon far larger than the view on the gesture's side.
    const { start, end } = shape.line;
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const u = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    let w = [-u[1], u[0]];
    if (lineSide(shape.line, start[0] + w[0], start[1] + w[1]) < 0) w = [-w[0], -w[1]];
    const big = 20 * (view.width + view.height);
    const s = [start[0] - u[0] * big, start[1] - u[1] * big], e = [end[0] + u[0] * big, end[1] + u[1] * big];
    polygon = [s, e, [e[0] + w[0] * big, e[1] + w[1] * big], [s[0] + w[0] * big, s[1] + w[1] * big]];
  }
  if (Math.abs(polygonArea(polygon)) < 1e-9) throw new RangeError('The trim shape has no area');
  const toLocal = point => point.applyMatrix4(inverse).toArray();
  const ring = depth => polygon.map(([x, y]) => toLocal(pointAtDepth(view, x, y, depth)));
  const verts = [...ring(near), ...ring(far)], n = polygon.length;
  const faces = [[...Array(n).keys()], [...Array(n).keys()].map(i => n + i).reverse()];
  for (let i = 0; i < n; i++) faces.push([i, n + i, n + (i + 1) % n, (i + 1) % n]);
  const oriented = signedVolume(verts, faces) < 0 ? faces : faces.map(face => [...face].reverse());
  return { verts, faces: oriented };
}

/** Box, Lasso and Line Trim: a Boolean of the mesh and the gesture's solid (Difference, Union) or a Join. */
export function trimGesture(engine, kind, params) {
  const object = activeMeshObject(engine);
  const { world, inverse } = matrices(engine, object);
  const view = viewFrom(params.view);
  const shape = gestureShape(kind, params);
  const positions = worldPositions(object.mesh.verts, world);
  let nearest = Infinity, farthest = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const depth = new Vector3(positions[i], positions[i + 1], positions[i + 2]).sub(view.cameraPosition).dot(view.forward);
    nearest = Math.min(nearest, depth); farthest = Math.max(farthest, depth);
  }
  if (!Number.isFinite(nearest)) return;
  const pad = Math.max(1e-3, (farthest - nearest) * 0.05);
  let near = nearest - pad;
  if (params.use_cursor_depth && Array.isArray(params.location) && params.location.length === 3) {
    near = new Vector3(...params.location).sub(view.cameraPosition).dot(view.forward);
  }
  if (view.perspective) near = Math.max(near, 1e-4);
  const solid = trimSolid(view, shape, near, farthest + pad, inverse);
  if (params.trim_mode === 'JOIN') {
    const offset = object.mesh.verts.length;
    object.mesh = withMask({ ...object.mesh, verts: [...object.mesh.verts, ...solid.verts],
      faces: [...object.mesh.faces, ...solid.faces.map(face => face.map(index => index + offset))],
      edges: [], selection: { verts: [], edges: [], faces: [] } }, new Float32Array(0));
    return;
  }
  const cutter = fromEdit({ verts: solid.verts, faces: solid.faces, edges: [], selection: { verts: [], edges: [], faces: [] } });
  const result = evaluateBoolean(fromEdit(object.mesh), { object: 'Trim', operation: params.trim_mode, solver: 'EXACT',
    targets: [{ name: 'Trim', mesh: cutter }] });
  // A new topology has no mask, as Blender's trim leaves none on the new surface.
  object.mesh = withMask({ ...toEdit(result), materialSlots: object.mesh.materialSlots }, new Float32Array(0));
}

// ---------------------------------------------------------------- filters and remesh

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mesh Filter: applies one deformation to the whole unmasked mesh (Smooth, Inflate, Scale, Sphere, Random). */
export function meshFilter(engine, params) {
  const object = activeMeshObject(engine);
  const { world, inverse } = matrices(engine, object);
  const edit = object.mesh, count = edit.verts.length;
  if (!count) return;
  const positions = worldPositions(edit.verts, world), mask = maskValues(edit);
  const center = new Vector3().setFromMatrixPosition(world);
  const adjacent = neighbours(edit.faces, count);
  let edge = 0, edges = 0;
  adjacent.forEach((ring, i) => ring.forEach(j => {
    edge += Math.hypot(positions[i * 3] - positions[j * 3], positions[i * 3 + 1] - positions[j * 3 + 1], positions[i * 3 + 2] - positions[j * 3 + 2]);
    edges++;
  }));
  const meanEdge = edges ? edge / edges : 1;
  let meanRadius = 0;
  for (let i = 0; i < count; i++) meanRadius += Math.hypot(positions[i * 3] - center.x, positions[i * 3 + 1] - center.y, positions[i * 3 + 2] - center.z);
  meanRadius /= count;
  const random = seededRandom(1);
  const strength = params.strength;
  for (let iteration = 0; iteration < Math.max(1, params.iteration_count); iteration++) {
    const normals = vertexNormals(positions, edit.faces);
    const next = positions.slice();
    for (let i = 0; i < count; i++) {
      const weight = 1 - mask[i];
      if (!weight) continue;
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      let target;
      switch (params.type) {
        case 'SMOOTH': {
          const ring = adjacent[i];
          if (!ring.length) continue;
          target = [0, 0, 0];
          for (const j of ring) for (let axis = 0; axis < 3; axis++) target[axis] += positions[j * 3 + axis] / ring.length;
          target = [x + (target[0] - x) * Math.min(1, strength), y + (target[1] - y) * Math.min(1, strength), z + (target[2] - z) * Math.min(1, strength)];
          break;
        }
        case 'INFLATE':
          target = [x + normals[i * 3] * meanEdge * strength, y + normals[i * 3 + 1] * meanEdge * strength, z + normals[i * 3 + 2] * meanEdge * strength];
          break;
        case 'SCALE':
          target = [center.x + (x - center.x) * (1 + 0.1 * strength), center.y + (y - center.y) * (1 + 0.1 * strength), center.z + (z - center.z) * (1 + 0.1 * strength)];
          break;
        case 'SPHERE': {
          const length = Math.hypot(x - center.x, y - center.y, z - center.z) || 1;
          const t = Math.min(1, Math.abs(strength)) * Math.sign(strength);
          target = [x, y, z].map((value, axis) => {
            const c = center.getComponent(axis), sphere = c + (value - c) / length * meanRadius;
            return value + (sphere - value) * t;
          });
          break;
        }
        case 'RANDOM': {
          const amount = (random() * 2 - 1) * meanEdge * strength;
          target = [x + normals[i * 3] * amount, y + normals[i * 3 + 1] * amount, z + normals[i * 3 + 2] * amount];
          break;
        }
        default: throw new RangeError(`Unsupported mesh filter: ${params.type}`);
      }
      for (let axis = 0; axis < 3; axis++) next[i * 3 + axis] = positions[i * 3 + axis] + (target[axis] - positions[i * 3 + axis]) * weight;
    }
    positions.set(next);
  }
  object.mesh = withPositions(edit, positions, inverse, new Set(Array.from({ length: count }, (_, i) => i)));
}

/** Voxel Remesh (Ctrl R): rebuilds the surface as an even quad mesh with the object's Voxel Size. */
export function voxelRemesh(engine, params) {
  const object = activeMeshObject(engine);
  const result = evaluateVoxelRemesh(fromEdit(object.mesh), {
    voxel_size: params.voxel_size, adaptivity: params.adaptivity, use_smooth_shade: false,
  });
  if (!result.faces.size) throw new RangeError('Voxel Remesh produced no surface: lower the Voxel Size or check the mesh is closed');
  object.mesh = { ...toEdit(result), materialSlots: object.mesh.materialSlots };
}

// ---------------------------------------------------------------- the active object's sculpt overlay

/** What the viewport draws over the sculpted object: its triangles in world space and the mask per vertex. */
export function sculptOverlay(engine) {
  if (engine.state.mode !== 'SCULPT') return null;
  const object = engine.state.objects.find(item => item.name === engine.state.active);
  if (!object) return null;
  const { world } = matrices(engine, object);
  const positions = Float32Array.from(worldPositions(object.mesh.verts, world));
  const indices = [];
  for (const face of object.mesh.faces) for (let i = 1; i + 1 < face.length; i++) indices.push(face[0], face[i], face[i + 1]);
  return { object: object.name, positions, indices: Uint32Array.from(indices), mask: maskValues(object.mesh) };
}

// ---------------------------------------------------------------- live strokes

/**
 * A stroke in progress (engine.beginSculptStroke). Each sample shows at once without touching the history;
 * confirm() records the whole stroke as one undoable sculpt.brush_stroke, cancel() restores the mesh.
 */
export class SculptStrokeSession {
  constructor(engine, params = {}) {
    this.engine = engine;
    this.params = { ...params };
    delete this.params.stroke;
    this.before = engine.state;
    this.stroke = strokeFor(engine, this.params);
    this.samples = [];
    this.active = true;
  }

  add(sample) {
    if (!this.active) throw new Error('Sculpt stroke has already ended');
    const copy = Array.from(sample, Number);
    this.samples.push(copy);
    return this.engine._observe('sculpt', () => {
      this.stroke.add(copy);
      const state = forkDocument(this.before);
      const object = state.objects.find(item => item.name === state.active);
      object.mesh = this.stroke.result();
      this.engine.state = state;
    });
  }

  confirm() {
    if (!this.active) return null;
    this.active = false;
    return this.engine._observe('sculpt', () => {
      this.engine.state = this.before;
      if (!this.samples.length) return null;
      return this.engine.execute('sculpt.brush_stroke', { ...this.params, stroke: this.samples });
    });
  }

  cancel() {
    if (!this.active) return false;
    this.active = false;
    return this.engine._observe('sculpt', () => {
      this.engine.state = this.before;
      return true;
    });
  }
}

/** Registers Sculpt Mode's commands with Blender's operator identifiers. */
export function registerSculptCommands(register) {
  const mirror = { use_mirror_x: false, use_mirror_y: false, use_mirror_z: false };
  register('sculpt.brush_stroke', 'Sculpt', 'SCULPT', (engine, params) => {
    const object = activeMeshObject(engine);
    const stroke = strokeFor(engine, params);
    for (const sample of params.stroke) stroke.add(sample);
    object.mesh = stroke.result();
  }, { brush: 'Draw', mode: 'NORMAL', strength: null, stroke: [], ...mirror },
  { brush: SCULPT_BRUSH_NAMES, mode: ['NORMAL', 'INVERT'] });

  const gesture = { view: null, use_front_faces_only: false };
  const box = { xmin: 0, xmax: 0, ymin: 0, ymax: 0 };
  const line = { xstart: 0, xend: 0, ystart: 0, yend: 0, flip: false, use_limit_to_segment: false };
  const maskSettings = { mode: 'VALUE', value: 1 };
  const maskModes = { mode: ['VALUE', 'VALUE_INVERSE', 'INVERT'] };
  register('paint.mask_box_gesture', 'Mask Box Gesture', 'SCULPT', (engine, params) => maskGesture(engine, 'BOX', params),
    { ...gesture, ...box, ...maskSettings }, maskModes);
  register('paint.mask_lasso_gesture', 'Mask Lasso Gesture', 'SCULPT', (engine, params) => maskGesture(engine, 'LASSO', params),
    { ...gesture, path: [], ...maskSettings }, maskModes);
  register('paint.mask_line_gesture', 'Mask Line Gesture', 'SCULPT', (engine, params) => maskGesture(engine, 'LINE', params),
    { ...gesture, ...line, ...maskSettings }, maskModes);
  register('paint.mask_flood_fill', 'Mask Flood Fill', 'SCULPT', maskFloodFill, { mode: 'VALUE', value: 0 }, maskModes);

  register('sculpt.project_line_gesture', 'Project Line Gesture', 'SCULPT', projectLineGesture, { ...gesture, ...line });

  const trim = { trim_mode: 'DIFFERENCE', trim_solver: 'EXACT', trim_orientation: 'VIEW', trim_extrude_mode: 'FIXED',
    use_cursor_depth: false, cursor_location: null };
  const trimChoices = { trim_mode: ['DIFFERENCE', 'UNION', 'JOIN'], trim_solver: ['EXACT'], trim_orientation: ['VIEW'],
    trim_extrude_mode: ['FIXED', 'PROJECT'] };
  const trimRun = kind => (engine, params) => trimGesture(engine, kind, { ...params, location: params.cursor_location });
  register('sculpt.trim_box_gesture', 'Trim Box Gesture', 'SCULPT', trimRun('BOX'), { ...gesture, ...box, ...trim }, trimChoices);
  register('sculpt.trim_lasso_gesture', 'Trim Lasso Gesture', 'SCULPT', trimRun('LASSO'), { ...gesture, path: [], ...trim }, trimChoices);
  register('sculpt.trim_line_gesture', 'Trim Line Gesture', 'SCULPT', trimRun('LINE'), { ...gesture, ...line, ...trim }, trimChoices);

  register('sculpt.mesh_filter', 'Filter Mesh', 'SCULPT', meshFilter, { type: 'INFLATE', strength: 1, iteration_count: 1 },
    { type: ['SMOOTH', 'SCALE', 'INFLATE', 'SPHERE', 'RANDOM'] });
  register('object.voxel_remesh', 'Voxel Remesh', ['SCULPT', 'OBJECT'], voxelRemesh, { voxel_size: 0.1, adaptivity: 0 });
}
