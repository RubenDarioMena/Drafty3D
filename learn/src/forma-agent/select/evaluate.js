import { formatNumber } from '../diagnose.js';
import { cross, distanceToEdge, dot, length, minus, readCage, walkLoop, walkRing } from './geometry.js';
import { FormaSelectError, tagNamePattern } from './parse.js';

const directions = {
  top: [0, 0, 1], bottom: [0, 0, -1], front: [0, -1, 0],
  back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0],
};
const axes = ['x', 'y', 'z'];
const edgeKinds = new Set(['vertical', 'horizontal', 'boundary', 'sharp', 'top_rim', 'bottom_rim',
  'between', 'loop', 'ring']);
const radians = degrees => degrees * Math.PI / 180;
const verticalLimit = Math.cos(radians(10));
const horizontalLimit = Math.sin(radians(10));
const angleBetween = (a, b) => Math.atan2(length(cross(a, b)), dot(a, b));

export const modes = Object.freeze({ verts: 'VERT', edges: 'EDGE', faces: 'FACE' });

function matching(elements, predicate) {
  const ids = new Set();
  elements.forEach((element, id) => {
    if (predicate(element, id)) ids.add(id);
  });
  return ids;
}

function compare(operator, value, threshold) {
  switch (operator) {
    case '<': return value < threshold;
    case '<=': return value <= threshold;
    case '=': return value === threshold;
    case '>=': return value >= threshold;
    case '>': return value > threshold;
  }
}

function nearest(elements, distance) {
  let best = -1, minimum = Infinity;
  elements.forEach((element, id) => {
    const d = distance(element);
    if (d < minimum) {
      best = id;
      minimum = d;
    }
  });
  return best;
}

const towards = (face, direction) => face.normal && dot(face.normal, direction) > verticalLimit;
const side = ({ normal }) => normal && Math.abs(normal[2]) < horizontalLimit;
const vertical = ({ direction, magnitude }) => magnitude && Math.abs(direction[2]) / magnitude > verticalLimit;
const horizontal = ({ direction, magnitude }) => magnitude && Math.abs(direction[2]) / magnitude < horizontalLimit;
const boundary = ({ faces }) => faces.length === 1;
const isFaceBoolean = attribute => attribute?.domain === 'FACE' && attribute.dataType === 'BOOLEAN';

function nativeDomain(node, target) {
  if (edgeKinds.has(node.kind)) return 'edges';
  if (node.kind === 'near' && node.radius !== undefined) return 'verts';
  const positionPredicate = ['near', 'min', 'max'].includes(node.kind) ||
    (node.kind === 'compare' && node.field !== 'area');
  return target === 'verts' && positionPredicate ? 'verts' : 'faces';
}

function describeAvailable(mesh, domain) {
  if (domain === 'faces') {
    const { faces } = mesh;
    const count = predicate => matching(faces, predicate).size;
    return `normals: +Z(${count(f => towards(f, directions.top))}) -Z(${count(f => towards(f, directions.bottom))}) sides(${count(side)})`;
  }
  if (domain === 'edges') {
    const { edges } = mesh;
    return `vertical(${matching(edges, vertical).size}) horizontal(${matching(edges, horizontal).size}) boundary(${matching(edges, boundary).size})`;
  }
  const vector = point => `[${point.map(formatNumber).join(',')}]`;
  return mesh.verts.length ? `bbox: ${vector(mesh.min)}..${vector(mesh.max)}` : 'bbox: empty';
}

/**
 * Evaluate an Edit Mode cage, with optional attributes from the base document mesh.
 * The transform uses XYZ Euler radians, like objectMatrix.
 */
export function evaluateSelector(cage, domain, tree, { transform, unitScale = 1 } = {}) {
  if (!Object.hasOwn(modes, domain)) throw new FormaSelectError(`Unknown selection domain: ${domain}`);
  if (!Number.isFinite(unitScale) || unitScale <= 0) throw new FormaSelectError('unitScale must be finite and positive');
  const mesh = readCage(cage, transform, unitScale);

  function evaluateTag(name, target) {
    const attributes = cage.attributes ?? {};
    const attribute = attributes[`tag_${name}`];
    if (!isFaceBoolean(attribute)) {
      const names = Object.entries(attributes)
        .filter(([key, layer]) => key.startsWith('tag_') && tagNamePattern.test(key.slice(4)) && isFaceBoolean(layer))
        .map(([key]) => key.slice(4));
      throw new FormaSelectError(`tag:${name}: no such tag; tags: ${names.join(', ') || '(none)'}`);
    }
    const faces = matching(mesh.faces, (_, id) => attribute.values[id] === true);
    if (target === 'faces') return faces;
    const ids = new Set();
    for (const face of faces) {
      for (const id of mesh.faces[face][target]) ids.add(id);
    }
    return ids;
  }

  function evaluate(node, target) {
    const { kind } = node;
    const elements = mesh[target];
    switch (kind) {
      case 'all': return matching(elements, () => true);
      case 'not': {
        const excluded = evaluate(node.child, target);
        return matching(elements, (_, id) => !excluded.has(id));
      }
      case 'and':
      case 'or': {
        const left = evaluate(node.left, target), right = evaluate(node.right, target);
        return kind === 'and' ? new Set([...left].filter(id => right.has(id))) : new Set([...left, ...right]);
      }
      case 'tag': return evaluateTag(node.name, target);
    }

    // Position predicates use the requested domain. Mesh predicates keep their
    // native domain until their results are projected onto vertices.
    const source = nativeDomain(node, target);
    if (target !== source && target !== 'verts') {
      throw new FormaSelectError(`Selector '${kind}' is unavailable for ${target}`);
    }
    const ids = evaluateAtom(node, source);
    if (source === target) return ids;
    const vertices = new Set();
    for (const id of ids) {
      for (const vertex of mesh[source][id].verts) vertices.add(vertex);
    }
    return vertices;
  }

  function evaluateAtom(node, source) {
    const { kind } = node;
    const elements = mesh[source];
    const pointOf = element => source === 'verts' ? element : element.center;
    if (Object.hasOwn(directions, kind)) return matching(elements, face => towards(face, directions[kind]));
    switch (kind) {
      case 'sides': return matching(elements, side);
      case 'sideCount': return matching(elements, face => face.verts.length === node.value);
      case 'normal': {
        // Scale first so any finite, nonzero direction can be normalized.
        const scale = Math.max(...node.direction.map(Math.abs));
        if (!scale) throw new FormaSelectError('normal direction must be nonzero');
        const scaled = node.direction.map(value => value / scale);
        const limit = radians(node.tolerance);
        return matching(elements, ({ normal }) => normal && angleBetween(normal, scaled) < limit);
      }
      case 'compare': {
        const { field, operator, value } = node;
        const axis = axes.indexOf(field);
        return matching(elements, element => compare(operator, axis < 0 ? element.area : pointOf(element)[axis], value));
      }
      case 'max':
      case 'min': {
        const { axis } = node;
        const extreme = kind === 'max' ? Math.max : Math.min;
        let limit = kind === 'max' ? -Infinity : Infinity;
        for (const element of elements) limit = extreme(limit, pointOf(element)[axis]);
        return matching(elements, element => Math.abs(pointOf(element)[axis] - limit) <= mesh.diagonal * 1e-4);
      }
      case 'near': {
        const distance = element => length(minus(pointOf(element), node.point));
        if (node.radius !== undefined) return matching(elements, element => distance(element) <= node.radius);
        const id = nearest(elements, distance);
        return id < 0 ? new Set() : new Set([id]);
      }
      case 'vertical': return matching(elements, vertical);
      case 'horizontal': return matching(elements, horizontal);
      case 'boundary': return matching(elements, boundary);
      case 'sharp': {
        const limit = radians(node.degrees);
        return matching(elements, ({ faces }) => {
          if (faces.length !== 2) return false;
          const a = mesh.faces[faces[0]].normal, b = mesh.faces[faces[1]].normal;
          return a && b && angleBetween(a, b) > limit;
        });
      }
      case 'top_rim':
      case 'bottom_rim': {
        const direction = directions[kind === 'top_rim' ? 'top' : 'bottom'];
        const cap = face => towards(mesh.faces[face], direction);
        return matching(elements, ({ faces }) => faces.some(cap) && faces.some(face => !cap(face)));
      }
      case 'between': {
        const left = evaluate(node.left, 'faces'), right = evaluate(node.right, 'faces');
        return matching(elements, ({ faces }) =>
          faces.some(a => left.has(a) && faces.some(b => a !== b && right.has(b))));
      }
      case 'loop':
      case 'ring': {
        const seed = nearest(elements, edge => distanceToEdge(mesh, edge, node.point));
        if (seed < 0) return new Set();
        return (kind === 'loop' ? walkLoop : walkRing)(mesh, seed);
      }
      default: throw new FormaSelectError(`Unknown selector: ${kind}`);
    }
  }

  const ids = [...evaluate(tree, domain)].sort((a, b) => a - b);
  if (!ids.length) {
    throw new FormaSelectError(`select ${domain} ${tree.text ?? tree.kind}: 0 ${domain}; ${describeAvailable(mesh, domain)}`);
  }
  return ids;
}
