import { uvIslands } from './islands.js';

const MARGIN_METHODS = new Set(['SCALED', 'ADD', 'FRACTION']);
const ROTATE_METHODS = new Set(['ANY', 'CARDINAL', 'AXIS_ALIGNED']);
const SHAPE_METHODS = new Set(['AABB', 'CONVEX', 'CONCAVE']);

function activeLayer(mesh) {
  const name = mesh.activeUVLayer;
  let layer = name ? mesh.uvLayers?.get(name) : null;
  if (!layer) {
    if (!mesh.uvLayers) mesh.uvLayers = new Map();
    mesh.activeUVLayer = name ?? 'UVMap';
    layer = mesh.uvLayers.get(mesh.activeUVLayer);
    if (!layer) mesh.uvLayers.set(mesh.activeUVLayer, layer = new Map());
  }
  return layer;
}

function finiteUV(point) {
  return Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

function normalizeOptions(options) {
  const margin = Number(options.margin ?? 0.001);
  if (!Number.isFinite(margin) || margin < 0) throw new RangeError('UV pack margin must be non-negative');
  const marginMethod = String(options.margin_method ?? options.marginMethod ?? 'SCALED').toUpperCase();
  const rotateMethod = String(options.rotate_method ?? options.rotateMethod ?? 'ANY').toUpperCase();
  const shapeMethod = String(options.shape_method ?? options.shapeMethod ?? 'CONCAVE').toUpperCase();
  const udimSource = String(options.udim_source ?? options.udimSource ?? 'CLOSEST_UDIM').toUpperCase();
  if (!MARGIN_METHODS.has(marginMethod)) throw new RangeError(`Unknown UV pack margin method: ${marginMethod}`);
  if (!ROTATE_METHODS.has(rotateMethod)) throw new RangeError(`Unknown UV pack rotate method: ${rotateMethod}`);
  if (!SHAPE_METHODS.has(shapeMethod)) throw new RangeError(`Unknown UV pack shape method: ${shapeMethod}`);
  if (udimSource !== 'CLOSEST_UDIM') throw new RangeError('UV pack supports only CLOSEST_UDIM');
  const pinMethod = String(options.pin_method ?? options.pinMethod ?? 'LOCKED').toUpperCase();
  if (!new Set(['SCALE', 'ROTATION', 'ROTATION_SCALE', 'LOCKED']).has(pinMethod)) {
    throw new RangeError(`Unknown UV pack pin method: ${pinMethod}`);
  }
  return {
    margin, marginMethod,
    rotate: options.rotate !== false,
    rotateMethod,
    scale: options.scale !== false,
    shapeMethod,
    mergeOverlap: Boolean(options.merge_overlap ?? options.mergeOverlap ?? false),
  };
}

function bounds(points) {
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (const p of points) for (let axis = 0; axis < 2; axis++) {
    min[axis] = Math.min(min[axis], p[axis]);
    max[axis] = Math.max(max[axis], p[axis]);
  }
  return { min, max, width: max[0] - min[0], height: max[1] - min[1] };
}

function polygonArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function rotatePoint(point, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [point[0] * c - point[1] * s, point[0] * s + point[1] * c];
}

function uniqueAngles(island, rotate, method) {
  if (!rotate) return [0];
  if (method === 'CARDINAL') return [0, Math.PI / 2];
  const found = new Map();
  const add = angle => {
    angle = ((angle % Math.PI) + Math.PI) % Math.PI;
    if (Math.min(angle, Math.PI - angle) < 1e-7) angle = 0;
    const key = Math.round(angle * 1e7);
    if (!found.has(key)) found.set(key, angle);
  };
  add(0);
  for (const faceId of island.faces) {
    const uvs = island.layer.get(faceId);
    for (let i = 0; i < uvs.length; i++) {
      const a = uvs[i], b = uvs[(i + 1) % uvs.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-10) {
        const angle = -Math.atan2(b[1] - a[1], b[0] - a[0]);
        add(angle);
        add(angle + Math.PI / 2);
      }
    }
  }
  if (method === 'ANY') for (let degree = 15; degree < 180; degree += 15) add(degree * Math.PI / 180);
  return [...found.values()];
}

function variants(island, options) {
  return uniqueAngles(island, options.rotate, options.rotateMethod).map(angle => {
    const points = island.points.map(point => rotatePoint(point, angle));
    const box = bounds(points);
    return { angle, min: box.min, width: box.width, height: box.height };
  }).filter(variant => variant.width > 1e-12 && variant.height > 1e-12);
}

function islandTriangles(island) {
  const triangles = [];
  for (const faceId of island.faces) {
    const polygon = island.layer.get(faceId);
    for (let i = 1; i + 1 < polygon.length; i++) triangles.push([polygon[0], polygon[i], polygon[i + 1]]);
  }
  return triangles;
}

function islandsOverlap(left, right) {
  const a = islandTriangles(left), b = islandTriangles(right);
  return a.some(triangleA => b.some(triangleB => triangleOverlap(triangleA, triangleB)));
}

function prepareIslands(mesh, layer, options) {
  const out = [];
  for (const islandSet of uvIslands(mesh)) {
    const faces = [...islandSet].filter(faceId => mesh.faces.has(faceId));
    const points = [];
    let area = 0;
    for (const faceId of faces) {
      const face = mesh.faces.get(faceId), uvs = layer.get(faceId);
      if (!uvs || uvs.length !== face.length || !uvs.every(finiteUV)) continue;
      points.push(...uvs.map(p => [p[0], p[1]]));
      area += polygonArea(uvs);
    }
    if (!points.length) continue;
    const box = bounds(points);
    if (box.width < 1e-12 || box.height < 1e-12) continue;
    out.push({ mesh, layer, faces, points, box, area, groups: [faces], variants: null });
  }

  if (!options.mergeOverlap) return out;
  const parents = out.map((_, index) => index);
  const root = index => parents[index] === index ? index : (parents[index] = root(parents[index]));
  const join = (left, right) => { parents[root(left)] = root(right); };
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    if (islandsOverlap(out[i], out[j])) join(i, j);
  }
  const components = new Map();
  out.forEach((island, index) => {
    const key = root(index);
    if (!components.has(key)) components.set(key, []);
    components.get(key).push(island);
  });
  return [...components.values()].map(group => {
    if (group.length === 1) return group[0];
    const faces = group.flatMap(island => island.faces);
    const points = group.flatMap(island => island.points);
    return { ...group[0], faces, points, box: bounds(points), area: group.reduce((sum, island) => sum + island.area, 0),
      groups: group.map(island => island.faces) };
  });
}

function itemOrders(items) {
  const selectors = [
    item => item.box.width * item.box.height,
    item => Math.max(item.box.width, item.box.height),
    item => item.box.height,
    item => item.box.width,
    item => Math.max(item.box.width, item.box.height) / Math.max(1e-12, Math.min(item.box.width, item.box.height)),
  ];
  const seen = new Set();
  return selectors.map(score => items.slice().sort((a, b) => score(b) - score(a) || a.order - b.order))
    .concat([items.slice()]).filter(order => {
      const key = order.map(item => item.order).join(',');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function contains(a, b) {
  return b.x >= a.x - 1e-10 && b.y >= a.y - 1e-10 &&
    b.x + b.w <= a.x + a.w + 1e-10 && b.y + b.h <= a.y + a.h + 1e-10;
}

function splitFreeRects(free, used) {
  const next = [];
  for (const rect of free) {
    if (used.x >= rect.x + rect.w - 1e-10 || used.x + used.w <= rect.x + 1e-10 ||
        used.y >= rect.y + rect.h - 1e-10 || used.y + used.h <= rect.y + 1e-10) {
      next.push(rect);
      continue;
    }
    if (used.x > rect.x + 1e-10) next.push({ x: rect.x, y: rect.y, w: used.x - rect.x, h: rect.h });
    if (used.x + used.w < rect.x + rect.w - 1e-10) next.push({ x: used.x + used.w, y: rect.y, w: rect.x + rect.w - used.x - used.w, h: rect.h });
    if (used.y > rect.y + 1e-10) next.push({ x: rect.x, y: rect.y, w: rect.w, h: used.y - rect.y });
    if (used.y + used.h < rect.y + rect.h - 1e-10) next.push({ x: rect.x, y: used.y + used.h, w: rect.w, h: rect.y + rect.h - used.y - used.h });
  }
  const pruned = [];
  for (let i = 0; i < next.length; i++) {
    if (next[i].w <= 1e-10 || next[i].h <= 1e-10) continue;
    if (next.some((other, j) => j !== i && contains(other, next[i]))) continue;
    pruned.push(next[i]);
  }
  return pruned;
}

function effectiveMargin(item, options) {
  return options.marginMethod === 'SCALED' ? options.margin * Math.sqrt(item.area) : options.margin;
}

function tryOrder(order, scale, options, strategy) {
  const free = [{ x: 0, y: 0, w: 1, h: 1 }];
  const placed = new Map();
  for (const item of order) {
    const margin = effectiveMargin(item, options);
    let best = null;
    for (const variant of item.variants) for (const rect of free) {
      const w = variant.width * scale + margin * 2;
      const h = variant.height * scale + margin * 2;
      if (w > rect.w + 1e-10 || h > rect.h + 1e-10) continue;
      const leftoverW = rect.w - w, leftoverH = rect.h - h;
      const short = Math.min(leftoverW, leftoverH), long = Math.max(leftoverW, leftoverH);
      const score = strategy === 'BSSF' ? [short, long, rect.y, rect.x, variant.angle]
        : strategy === 'BAF' ? [leftoverW * leftoverH, short, rect.y, rect.x, variant.angle]
          : strategy === 'BOTTOM' ? [rect.y + h, rect.x, short, long, variant.angle]
            : [rect.x, rect.y, short, long, variant.angle];
      if (!best || score.some((value, i) => value < best.score[i] - 1e-10 && score.slice(0, i).every((v, j) => Math.abs(v - best.score[j]) < 1e-10))) {
        best = { variant, rect, w, h, score };
      }
    }
    if (!best) return null;
    const used = { x: best.rect.x, y: best.rect.y, w: best.w, h: best.h };
    placed.set(item.order, { variant: best.variant, x: used.x + margin, y: used.y + margin, pad: margin, w: best.variant.width * scale, h: best.variant.height * scale });
    free.splice(0, free.length, ...splitFreeRects(free, used));
  }
  return placed;
}

function squareGrid(items, scale, options) {
  if (options.shapeMethod !== 'AABB' || options.rotate || items.length < 2) return null;
  const size = items[0].variants[0];
  if (items.some(item => item.variants.length !== 1 || Math.abs(item.variants[0].width - size.width) > 1e-8 ||
      Math.abs(item.variants[0].height - size.height) > 1e-8)) return null;
  const margin = effectiveMargin(items[0], options);
  const stepX = size.width * scale + margin * 2, stepY = size.height * scale + margin * 2;
  const columns = Math.floor((1 + 1e-10) / stepX), rows = Math.floor((1 + 1e-10) / stepY);
  if (columns * rows < items.length) return null;
  const cells = [];
  let left = 0, right = columns - 1, bottom = 0, top = rows - 1;
  while (left <= right && bottom <= top) {
    for (let y = bottom; y <= top; y++) cells.push([left, y]);
    left++;
    for (let x = left; x <= right; x++) cells.push([x, top]);
    top--;
    if (left <= right) for (let y = top; y >= bottom; y--) cells.push([right, y]);
    right--;
    if (bottom <= top) for (let x = right; x >= left; x--) cells.push([x, bottom]);
    bottom++;
  }
  const placed = new Map();
  items.forEach((item, index) => {
    const [column, row] = cells[index];
    placed.set(item.order, { variant: item.variants[0], x: margin + column * stepX,
      y: margin + row * stepY, pad: margin, w: size.width * scale, h: size.height * scale });
  });
  return placed;
}

function convexHull(points) {
  const ordered = [...new Map(points.map(point => [`${point[0].toPrecision(12)},${point[1].toPrecision(12)}`, point]))
    .values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (ordered.length <= 2) return ordered;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const point of ordered) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 1e-12) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (const point of ordered.slice().reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 1e-12) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function shapeData(item, variant, scale, method) {
  const local = point => {
    const rotated = rotatePoint(point, variant.angle);
    return [(rotated[0] - variant.min[0]) * scale, (rotated[1] - variant.min[1]) * scale];
  };
  const polygons = item.faces.map(faceId => item.layer.get(faceId).map(local));
  if (method === 'CONVEX') {
    const hull = convexHull(polygons.flat());
    polygons.splice(0, polygons.length, hull);
  }
  const triangles = [];
  const edges = new Map();
  const keyPoint = p => `${p[0].toPrecision(12)},${p[1].toPrecision(12)}`;
  for (const polygon of polygons) {
    for (let i = 1; i + 1 < polygon.length; i++) triangles.push([polygon[0], polygon[i], polygon[i + 1]]);
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const ka = keyPoint(a), kb = keyPoint(b), key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const edge = edges.get(key);
      if (edge) edge.count++;
      else edges.set(key, { a, b, count: 1 });
    }
  }
  return { triangles, boundary: [...edges.values()].filter(edge => edge.count % 2).map(edge => [edge.a, edge.b]) };
}

function triangleOverlap(a, b) {
  for (const triangle of [a, b]) for (let i = 0; i < 3; i++) {
    const p = triangle[i], q = triangle[(i + 1) % 3];
    const axis = [-(q[1] - p[1]), q[0] - p[0]];
    const av = a.map(point => point[0] * axis[0] + point[1] * axis[1]);
    const bv = b.map(point => point[0] * axis[0] + point[1] * axis[1]);
    if (Math.min(Math.max(...av), Math.max(...bv)) - Math.max(Math.min(...av), Math.min(...bv)) <= 1e-10) return false;
  }
  return true;
}

function pointSegmentDistance(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq > 1e-20 ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq)) : 0;
  return Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
}

function segmentDistance(a, b) {
  const [a0, a1] = a, [b0, b1] = b;
  const d1 = pointSegmentDistance(a0, b0, b1), d2 = pointSegmentDistance(a1, b0, b1);
  const d3 = pointSegmentDistance(b0, a0, a1), d4 = pointSegmentDistance(b1, a0, a1);
  return Math.min(d1, d2, d3, d4);
}

function translated(point, shape) { return [point[0] + shape.x, point[1] + shape.y]; }

function shapesClear(left, right, gap) {
  const dx = Math.max(0, left.x - right.x - right.w, right.x - left.x - left.w);
  const dy = Math.max(0, left.y - right.y - right.h, right.y - left.y - left.h);
  if (Math.hypot(dx, dy) >= gap - 1e-9) return true;
  for (const a of left.data.triangles) for (const b of right.data.triangles) {
    if (triangleOverlap(a.map(point => translated(point, left)), b.map(point => translated(point, right)))) return false;
  }
  if (gap <= 1e-10) return true;
  let minDistance = Infinity;
  for (const a of left.data.boundary) for (const b of right.data.boundary) {
    minDistance = Math.min(minDistance, segmentDistance(
      a.map(point => translated(point, left)), b.map(point => translated(point, right))));
    if (minDistance < gap - 1e-9) return false;
  }
  return true;
}

function shapeCandidates(item, variant, data, placed, scale, pad, strategy) {
  const width = variant.width * scale, height = variant.height * scale;
  const candidates = [
    [pad, pad], [1 - pad - width, pad], [pad, 1 - pad - height], [1 - pad - width, 1 - pad - height],
  ];
  for (const prior of placed) {
    const gap = pad + prior.pad;
    const xs = [prior.x - width - gap, prior.x + prior.w + gap, prior.x, prior.x + prior.w - width];
    const ys = [prior.y - height - gap, prior.y + prior.h + gap, prior.y, prior.y + prior.h - height];
    for (const x of xs) for (const y of ys) candidates.push([x, y]);
    for (const a of prior.data.boundary) for (const b of data.boundary) {
      candidates.push([prior.x + a[0] - b[0], prior.y + a[1] - b[1]]);
    }
  }
  const seen = new Set(), result = [];
  for (const [rawX, rawY] of candidates) {
    const x = Math.round(rawX * 1e9) / 1e9, y = Math.round(rawY * 1e9) / 1e9;
    const key = `${x},${y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < pad - 1e-9 || y < pad - 1e-9) continue;
    if (x + width > 1 - pad + 1e-9 || y + height > 1 - pad + 1e-9) continue;
    result.push({ x, y, w: width, h: height, pad, data, variant, order: item.order });
  }
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  result.sort((a, b) => strategy === 'LEFT' ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x || distance(a, b));
  return result;
}

function tryShapeOrder(order, scale, options, strategy) {
  const placed = [];
  for (const item of order) {
    const pad = effectiveMargin(item, options);
    let choice = null;
    for (const variant of item.variants) {
      const data = shapeData(item, variant, scale, options.shapeMethod);
      const candidates = shapeCandidates(item, variant, data, placed, scale, pad, strategy);
      for (const candidate of candidates) {
        if (placed.every(other => shapesClear(candidate, other, pad + other.pad))) {
          choice = candidate;
          break;
        }
      }
      if (choice) break;
    }
    if (!choice) return null;
    placed.push(choice);
  }
  return new Map(placed.map(item => [item.order, item]));
}

function packAtScale(items, scale, options) {
  const grid = squareGrid(items, scale, options);
  if (grid) return grid;
  const canUseShapePacking = options.shapeMethod !== 'AABB' && items.length <= 5 &&
    items.every(item => item.points.length <= 24) && items.some(item => item.area < item.box.width * item.box.height * 0.98);
  if (canUseShapePacking) {
    for (const order of itemOrders(items)) for (const strategy of ['BOTTOM', 'LEFT']) {
      const placed = tryShapeOrder(order, scale, options, strategy);
      if (placed) return placed;
    }
    return null;
  }
  let result = null, bestScore = Infinity;
  for (const order of itemOrders(items)) {
    for (const strategy of ['BOTTOM_LEFT', 'BSSF', 'BAF', 'BOTTOM']) {
      const placed = tryOrder(order, scale, options, strategy);
      if (!placed) continue;
      const right = Math.max(...[...placed.values()].map(p => p.x + p.w));
      const top = Math.max(...[...placed.values()].map(p => p.y + p.h));
      const score = Math.max(right, top) * 1e3 + right + top;
      if (score < bestScore) { bestScore = score; result = placed; }
    }
  }
  return result;
}

function arrange(islands, options) {
  const items = islands.map((island, order) => ({ ...island, order,
    variants: variants(island, options) }));
  if (!items.length) return;
  let scale = 1;
  if (options.scale) {
    let high = Infinity;
    for (const item of items) {
      const maxDimension = Math.min(...item.variants.map(v => Math.max(v.width, v.height)));
      const divisor = maxDimension + 2 * effectiveMargin(item, options);
      high = Math.min(high, 1 / divisor);
    }
    high = Math.max(1e-8, high);
    let low = 0;
    for (let i = 0; i < 34; i++) {
      const mid = (low + high) / 2;
      if (packAtScale(items, mid, options)) low = mid;
      else high = mid;
    }
    scale = low;
  }
  const placements = packAtScale(items, scale, options);
  if (!placements) throw new RangeError('UV islands do not fit in the active UDIM tile with the requested scale and margin');

  for (const item of items) {
    const placement = placements.get(item.order);
    const variant = placement.variant;
    for (const group of item.groups) for (const faceId of group) {
      const values = item.layer.get(faceId);
      item.layer.set(faceId, values.map(point => {
        const rotated = rotatePoint(point, variant.angle);
        return [rotated[0] * scale + placement.x - variant.min[0] * scale,
          rotated[1] * scale + placement.y - variant.min[1] * scale];
      }));
    }
  }
}

/** Pack UV islands into the closest 0-UDIM tile. Coordinates are transformed per corner. */
export function packIslands(mesh, options = {}) {
  const normalized = normalizeOptions(options);
  const layer = activeLayer(mesh);
  const islands = prepareIslands(mesh, layer, normalized);
  arrange(islands, normalized);
  return mesh;
}

export const pack_islands = packIslands;
