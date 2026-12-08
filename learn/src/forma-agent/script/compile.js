import { unitsPerMeter } from '../units.js';
import { modes } from '../select/evaluate.js';
import { FormaScriptError } from './errors.js';
import { evaluateExpression } from './evaluate.js';
import { editVerbs } from './verbs.js';

const resize = 'transform.resize';
const translate = 'transform.translate';
const cube = 'mesh.primitive_cube_add';
const duplicate = 'object.duplicate_move';
const macroTranslateValue = 'TRANSFORM_OT_translate.value';
const applyTransform = 'object.transform_apply';
const axes = ['X', 'Y', 'Z'];

const primitives = {
  cube: [cube, {}],
  cylinder: ['mesh.primitive_cylinder_add', { r: 'radius', h: 'depth', segments: 'vertices', fill: 'end_fill_type' }],
  cone: ['mesh.primitive_cone_add', { r1: 'radius1', r2: 'radius2', h: 'depth', segments: 'vertices' }],
  sphere: ['mesh.primitive_uv_sphere_add', { r: 'radius', rings: 'ring_count' }],
  ico: ['mesh.primitive_ico_sphere_add', { r: 'radius' }],
  torus: ['mesh.primitive_torus_add', { R: 'major_radius', r: 'minor_radius', segments: 'major_segments', sides: 'minor_segments' }],
  plane: ['mesh.primitive_plane_add', {}],
  circle: ['mesh.primitive_circle_add', { r: 'radius', segments: 'vertices', fill: 'fill_type' }],
  grid: ['mesh.primitive_grid_add', { x: 'x_subdivisions', y: 'y_subdivisions' }],
};

export const closedPrimitiveCommands = new Set(['cube', 'cylinder', 'cone', 'sphere', 'ico', 'torus']
  .map(verb => primitives[verb][0]));

const modifiers = {
  '+bevel': ['BEVEL', { angle: 'angle_limit', clamp: 'use_clamp_overlap' }],
  '+subsurf': ['SUBSURF', {}],
  '+mirror': ['MIRROR', { merge: 'use_mirror_merge', threshold: 'merge_threshold' }],
  '+array': ['ARRAY', { offset: 'relative_offset_displace' }],
  '+solidify': ['SOLIDIFY', { t: 'thickness', rim: 'use_rim' }],
  '+twist': ['SIMPLE_DEFORM', { axis: 'deform_axis' }],
  '+bend': ['SIMPLE_DEFORM', { axis: 'deform_axis' }],
  '+taper': ['SIMPLE_DEFORM', { axis: 'deform_axis' }],
  '+stretch': ['SIMPLE_DEFORM', { axis: 'deform_axis' }],
  '+screw': ['SCREW', { offset: 'screw_offset' }],
  '+weld': ['WELD', { d: 'merge_threshold' }],
  '+remesh': ['REMESH', { voxel: 'voxel_size' }],
  '+triangulate': ['TRIANGULATE', {}],
};

const operations = { set: 'SET', add: 'EXTEND', sub: 'SUBTRACT' };
const call = (id, params = {}) => ({ id, params });

// Keep source references out of the serializable operation list.
export const operationSteps = new WeakMap();

function convert(value, descriptor, scale) {
  const unit = descriptor?.unit;
  if (unit !== 'LENGTH' && unit !== 'ROTATION') return value;
  if (Array.isArray(value)) return value.map(component => convert(component, descriptor, scale));
  if (typeof value !== 'number') return value;
  return unit === 'LENGTH' ? value / scale : value * (Math.PI / 180);
}

function vector(value, size, label) {
  if (Array.isArray(value) && value.length === size && value.every(Number.isFinite)) return value;
  throw new TypeError(`${label} expects ${size} finite coordinates`);
}

function number(value, label) {
  if (Number.isFinite(value)) return value;
  throw new TypeError(`${label} expects a finite number`);
}

function word(value, label) {
  if (typeof value === 'string' && value) return value;
  throw new TypeError(`expected ${label}`);
}

function choice(value, choices, label) {
  if (Object.hasOwn(choices, value)) return choices[value];
  throw new RangeError(`unknown ${label} '${value}'`);
}

/** Compile a parsed statement using the current script unit and engine descriptors. */
export function compileStatement(statement, env, ctx) {
  const compiler = new Compiler(env, ctx);
  try {
    return compiler.statement(statement);
  } catch (error) {
    if (error instanceof FormaScriptError && error.col !== undefined) throw error;
    throw new FormaScriptError({
      line: statement.line, stepIndex: compiler.stepIndex, cause: error,
    }, error.message);
  }
}

class Compiler {
  constructor(env = {}, ctx) {
    this.env = env;
    this.ctx = ctx;
    const unit = ctx.unit ?? 'm';
    if (!Object.hasOwn(unitsPerMeter, unit)) throw new RangeError(`Unknown script unit '${unit}'`);
    this.unitScale = unitsPerMeter[unit];
    this.stepIndex = -1;
  }

  descriptor(id, property) {
    return this.ctx.describeCommand(id)?.params.find(param => param.id === property);
  }

  value(node, literal = false) {
    if (literal && node?.type === 'name' && !Object.hasOwn(this.env, node.name) &&
        !['pi', 'true', 'false'].includes(node.name)) return node.name;
    return evaluateExpression(node, this.env);
  }

  argument(node, descriptor, aliases) {
    if (descriptor?.type === 'enum-flag' && node?.type === 'list') {
      return node.items.map(item => this.argument(item, { type: 'enum', enumItems: descriptor.enumItems }, aliases));
    }
    if (descriptor?.elementType === 'selection-id' && (node?.type === 'list' || node?.type === 'tuple')) {
      return node.items.map(item => this.value(item, true));
    }
    const acceptsWords = ['enum', 'string'].includes(descriptor?.type) || descriptor?.variants?.includes('string');
    const value = this.value(node, acceptsWords);
    if (aliases && descriptor?.type === 'enum' && typeof value === 'string') {
      return descriptor.enumItems?.find(item => item.id.toLowerCase() === value.toLowerCase())?.id ?? value;
    }
    return value;
  }

  command(id, params = {}) {
    return call(id, Object.fromEntries(Object.entries(params).map(([key, value]) =>
      [key, convert(value, this.descriptor(id, key), this.unitScale)])));
  }

  named(id, args, aliases = {}) {
    return Object.fromEntries(Object.entries(args).map(([key, node]) => {
      const name = Object.hasOwn(aliases, key) ? aliases[key] : key;
      return [name, this.argument(node, this.descriptor(id, name), true)];
    }));
  }

  length(id, property, value) {
    return convert(value, this.descriptor(id, property), this.unitScale);
  }

  statement(statement) {
    const { target, create, steps, type, names } = statement;
    switch (type) {
      case 'units': return [call('forma.set_units', { units: statement.unit })];
      case 'let': case 'expect': case 'query': return [];
      case 'open': return [{ op: 'open', names }];
      case 'join': return [{ op: 'select_objects', names }, call('object.join')];
      case 'delete': return [{ op: 'select_objects', names }, call('object.delete')];
      case 'copy': return this.copy(statement);
      case 'material': return this.material(statement);
    }

    const result = create ? this.create(target, create) : [{ op: 'activate', name: target }];
    const actingTarget = create ? result.at(-1).name : target;
    let domain;
    let editing = false;
    for (const [index, step] of steps.entries()) {
      this.stepIndex = index;
      const { verb, args } = step;
      const mode = verb === 'cmd' ? this.ctx.describeCommand(args.$positional[0])?.mode : undefined;
      const needsEdit = verb === 'select' || editVerbs.has(verb) || mode === 'EDIT';
      const needsObject = mode === 'OBJECT' || (!needsEdit && !['cmd', 'move', 'rotate', 'scale'].includes(verb));
      const next = [];
      if (needsEdit && !editing) {
        if (verb !== 'select' && !domain) {
          throw new TypeError(`'${verb}' needs a selection: add 'select faces …' before it on this line`);
        }
        next.push(call('object.mode_set', { mode: 'EDIT' }));
        editing = true;
      }
      if (needsObject && editing) {
        next.push(call('object.mode_set', { mode: 'OBJECT' }));
        editing = false;
      }
      if (verb === 'select') domain = args.domain;
      next.push(...this.step(step, actingTarget, domain));
      if (verb === 'cmd' && next.at(-1).id === 'object.mode_set') editing = next.at(-1).params.mode === 'EDIT';
      for (const operation of next) operationSteps.set(operation, index);
      result.push(...next);
    }
    if (editing) {
      const exit = call('object.mode_set', { mode: 'OBJECT' });
      operationSteps.set(exit, this.stepIndex);
      result.push(exit);
    }
    return result;
  }

  create(target, { verb, args }) {
    const { name, at, rot, z0, $positional: positional = [], ...named } = args;
    const result = [];
    const id = verb === 'box' ? cube : verb === 'profile' ? 'forma.mesh_from_data' : primitives[verb][0];
    const location = this.value(at);
    const pattern = Array.isArray(location) && (Array.isArray(location[0]) || !location.length);
    if (pattern && !location.length) throw new TypeError('at pattern requires at least one point');
    const placement = {};
    if (location !== undefined) placement.location = vector(pattern ? location[0] : location, 3, 'at');
    if (rot !== undefined) placement.rotation = vector(this.value(rot), 3, 'rot');

    if (verb === 'box') {
      const size = vector(this.value(named.size ?? positional[0]), 3, 'box size');
      // The cube is one meter wide and resize takes dimensionless factors.
      const factors = this.length(cube, 'size', size);
      result.push(call(cube, { ...this.command(cube, placement).params, size: 1 }),
        call(resize, { value: factors, orient_type: 'LOCAL' }),
        call(applyTransform, { scale: true, location: false, rotation: false }));
    } else if (verb === 'profile') {
      result.push(this.profile(id, positional[0], named, placement));
    } else {
      const params = this.named(id, named, primitives[verb][1]);
      if ((verb === 'cube' || verb === 'plane') && positional.length) params.size = this.value(positional[0]);
      result.push(this.command(id, { ...params, ...placement }));
    }

    if (pattern) result.push({
      op: 'pattern',
      points: location.map(point => this.length(id, 'location', vector(point, 3, 'at pattern'))),
    });
    if (z0 !== undefined) {
      result.push({ op: 'z0', value: this.length(translate, 'value', number(this.value(z0), 'z0')) });
    }
    result.push({ op: 'rename', name: name === undefined ? target : word(this.value(name, true), 'an object name') });
    return result;
  }

  profile(id, points, { plane, fill }, placement) {
    const coordinates = this.value(points);
    if (!Array.isArray(coordinates) || coordinates.length < 3) {
      throw new TypeError('profile requires at least three points');
    }
    const project = choice(this.value(plane, true) ?? 'xy', {
      xy: (a, b) => [a, b, 0],
      xz: (a, b) => [a, 0, b],
      yz: (a, b) => [0, a, b],
    }, 'profile plane');
    const vertices = coordinates.map(point => project(...vector(point, 2, 'profile point')));
    const cycle = vertices.map((_, index) => index);
    const filled = this.value(fill) ?? true;
    if (typeof filled !== 'boolean') throw new TypeError('profile fill expects a boolean');
    const topology = filled ? { faces: [cycle] } : {
      faces: [], edges: cycle.map((index, i) => [index, cycle[(i + 1) % cycle.length]]),
    };
    return this.command(id, { vertices, ...topology, ...placement });
  }

  copy({ target, source, args }) {
    const { at, $positional: positional = [], ...extra } = args;
    const result = [{ op: 'activate', name: source }, call(duplicate, { value: [0, 0, 0] })];
    if (at !== undefined) {
      const point = vector(this.value(at), 3, 'copy at');
      result.push(call('object.location_clear'), this.command(translate, { value: point }));
    }
    if (positional.length || Object.keys(extra).length) throw new TypeError('copy accepts only at=(x,y,z)');
    return [...result, { op: 'rename', name: target }];
  }

  material({ name, args }) {
    const { color, ...named } = args;
    const params = this.named('material.new', named);
    if (color !== undefined) params.baseColor = [...vector(this.value(color), 3, 'material color'), 1];
    return [{ op: 'material', params: this.command('material.new', { ...params, name }).params }];
  }

  step({ verb, args }, target, domain) {
    const { $positional: positional = [], ...named } = args;
    const [first] = positional;
    const read = () => this.value(first);
    const literal = fallback => this.value(first, true) ?? fallback;
    const command = (id, params) => [this.command(id, params)];
    if (verb.startsWith('+')) return this.modifier(verb, target, positional, named);

    switch (verb) {
      case 'move': return command(translate, { value: vector(read(), 3, verb) });
      case 'scale': return command(resize, { value: vector(read(), 3, verb), orient_type: 'LOCAL' });
      case 'rotate': return vector(read(), 3, verb).flatMap((value, axis) => value === 0 ? [] :
        command('transform.rotate', { value, orient_axis: axes[axis] }));
      case 'apply': {
        const kind = literal('scale');
        if (!['location', 'rotation', 'scale', 'all'].includes(kind)) throw new RangeError(`unknown transform '${kind}'`);
        return command(applyTransform, Object.fromEntries(['scale', 'location', 'rotation'].map(
          key => [key, kind === key || kind === 'all'])));
      }
      case 'smooth': return command('object.shade_smooth_by_angle', { angle: this.value(named.angle ?? first) ?? 30 });
      case 'flat': return command('object.shade_flat');
      case 'origin': return command('object.origin_set', choice(literal(), {
        geometry: { type: 'ORIGIN_GEOMETRY' },
        bounds: { type: 'ORIGIN_GEOMETRY', center: 'BOUNDS' },
        cursor: { type: 'ORIGIN_CURSOR' },
      }, 'origin'));
      case 'hide': return command('object.hide_view_set');
      case 'show': return command('object.hide_view_clear');
      case 'use': return [{ op: 'use_material', name: word(literal(), 'a material name') }];
      case 'applymods': return [{ op: 'apply_modifiers' }];
      case 'select': return [call('mesh.select_mode', { type: modes[domain] }), {
        op: 'select', domain, selector: args.selector, operation: operations[args.operation],
      }];
      case 'extrude': return command('mesh.extrude_region_shrink_fatten', {
        'TRANSFORM_OT_shrink_fatten.value': number(read(), verb),
      });
      case 'extrude_move': return command('mesh.extrude_region_move', { [macroTranslateValue]: vector(read(), 3, verb) });
      case 'inset': return command('mesh.inset', { thickness: number(read(), verb), depth: this.value(named.depth) ?? 0 });
      case 'bevel': return command('mesh.bevel', {
        offset: number(read(), verb), segments: this.value(named.segments) ?? 1, clamp_overlap: this.value(named.clamp) ?? true,
      });
      case 'loopcut': return [{
        op: 'loopcut_edge', point: this.length(translate, 'value', vector(this.value(named.near), 3, 'loopcut near')),
        cuts: this.value(named.cuts) ?? 1,
      }];
      case 'subdivide': return command('mesh.subdivide', { number_cuts: this.value(named.cuts) ?? 1 });
      case 'spin': {
        const direction = this.value(named.axis, true) ?? 'z';
        const axis = typeof direction === 'string' ? choice(direction.toLowerCase(), {
          x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1],
        }, 'spin axis') : vector(direction, 3, 'spin axis');
        const center = this.value(named.center);
        return command('mesh.spin', {
          angle: this.value(named.angle ?? first) ?? 360, steps: this.value(named.steps) ?? 32, axis,
          ...(center === undefined ? {} : { center: vector(center, 3, 'spin center') }),
        });
      }
      case 'bridge': return command('mesh.bridge_edge_loops');
      case 'fill': return command('mesh.fill');
      case 'merge': return command('mesh.merge', { type: String(literal('center')).toUpperCase() });
      case 'dissolve': return command(`mesh.dissolve_${domain}`);
      case 'delete': return command('mesh.delete', { type: choice(literal(domain), {
        ...modes, only_faces: 'ONLY_FACE',
      }, 'mesh delete domain') });
      case 'symmetrize': return command('mesh.symmetrize', {
        direction: choice(literal(), {
          '-x': 'NEGATIVE_X', '+x': 'POSITIVE_X', '-y': 'NEGATIVE_Y', '+y': 'POSITIVE_Y',
          '-z': 'NEGATIVE_Z', '+z': 'POSITIVE_Z',
        }, 'symmetrize direction'),
      });
      case 'bisect': {
        const params = this.named('mesh.bisect', named, { co: 'plane_co', no: 'plane_no', fill: 'use_fill' });
        for (const node of positional) {
          const flag = this.value(node, true);
          params[choice(flag, { fill: 'use_fill', clear_inner: 'clear_inner', clear_outer: 'clear_outer' }, 'bisect flag')] = true;
        }
        return command('mesh.bisect', params);
      }
      case 'solidify': return command('mesh.solidify', { thickness: number(read(), verb) });
      case 'normals': return command(choice(literal(), {
        out: 'mesh.normals_make_consistent', flip: 'mesh.flip_normals',
      }, 'normals operation'));
      case 'tag': return [{ op: 'tag', name: word(literal(), 'a tag name') }];
      case 'cmd': return command(first, Object.fromEntries(Object.entries(named).map(([key, node]) =>
        [key, this.argument(node, this.descriptor(first, key))])));
      default: throw new TypeError(`unknown step '${verb}'`);
    }
  }

  modifier(verb, target, positional, named) {
    const [first, ...rest] = positional;
    if (verb === '+boolean') {
      const names = rest.map(node => word(this.value(node, true), 'a cutter name'));
      if (!names.length) throw new TypeError('+boolean requires at least one cutter');
      const operation = word(this.value(first, true), 'a boolean operation');
      const settings = [this.property('BOOLEAN', 'operation', operation, true),
        ...this.properties('BOOLEAN', named, {}, true)];
      return [{ op: 'boolean', target, names, settings }];
    }

    const [type, aliases] = verb === '+mod' ? [word(this.value(first, true), 'a modifier type'), {}] : modifiers[verb];
    const result = [call('object.modifier_add', { type })];
    if (type === 'SIMPLE_DEFORM' && verb !== '+mod') {
      result.push(this.property(type, 'deform_method', verb.slice(1), true));
    }
    if (verb === '+mirror' && first !== undefined) {
      const included = word(this.value(first, true), 'mirror axes').toUpperCase();
      if (!/^[XYZ]+$/.test(included)) throw new RangeError(`unknown mirror axes '${included}'`);
      result.push(this.property(type, 'use_axis', axes.map(axis => included.includes(axis))));
    }
    if (verb === '+subsurf' && first !== undefined) {
      if (this.value(first, true) !== 'corners') throw new TypeError("expected 'corners'");
      result.push(this.property(type, 'boundary_smooth', 'PRESERVE_CORNERS'));
    }
    return [...result, ...this.properties(type, named, aliases, verb !== '+mod', verb)];
  }

  properties(type, named, aliases, useAliases, verb) {
    const result = [];
    const descriptors = this.ctx.describeModifier(type) ?? [];
    for (const [key, node] of Object.entries(named)) {
      if (verb === '+array' && key === 'step') {
        result.push(this.property(type, 'use_constant_offset', true));
        if (!Object.hasOwn(named, 'offset') && !Object.hasOwn(named, 'relative_offset_displace')) {
          result.push(this.property(type, 'use_relative_offset', false));
        }
        result.push(this.property(type, 'constant_offset_displace', this.value(node)));
      } else if (verb === '+subsurf' && key === 'corners') {
        result.push(this.property(type, 'boundary_smooth', this.value(node) ? 'PRESERVE_CORNERS' : 'ALL'));
      } else {
        const property = Object.hasOwn(aliases, key) ? aliases[key] : key;
        const descriptor = descriptors.find(param => param.id === property);
        result.push(this.property(type, property, this.argument(node, descriptor, useAliases)));
      }
    }
    return result;
  }

  property(type, property, value, normalizeEnum = false) {
    const descriptor = this.ctx.describeModifier(type)?.find(param => param.id === property);
    if (normalizeEnum && typeof value === 'string') {
      value = descriptor?.enumItems?.find(item => item.id.toLowerCase() === value.toLowerCase())?.id ?? value;
    }
    // An empty modifier name resolves to the active modifier, which modifier_add sets.
    return call('object.modifier_set_property', { modifier: '', property, value: convert(value, descriptor, this.unitScale) });
  }
}
