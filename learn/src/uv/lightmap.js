const EPSILON = 1e-12;

function activeLayer(mesh) {
  if (!(mesh.uvLayers instanceof Map)) mesh.uvLayers = new Map();
  let name = mesh.activeUVLayer;
  if (!name || !mesh.uvLayers.has(name)) {
    name = name || 'UVMap';
    mesh.activeUVLayer = name;
    mesh.uvLayers.set(name, new Map());
  }
  return mesh.uvLayers.get(name);
}

function numberOption(options, names, fallback) {
  for (const name of names) if (options[name] !== undefined) return Number(options[name]);
  return fallback;
}

function boolOption(options, names, fallback) {
  for (const name of names) if (options[name] !== undefined) return Boolean(options[name]);
  return fallback;
}

function subtract(a, b) { return a.map((value, i) => value - b[i]); }
function length(a) { return Math.hypot(...a); }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function faceArea(points) {
  let area = 0;
  for (let i = 1; i + 1 < points.length; i++) area += length(cross(subtract(points[i], points[0]), subtract(points[i + 1], points[0]))) / 2;
  return area;
}

function quadBox(points) {
  return {
    width: (length(subtract(points[0], points[1])) + length(subtract(points[2], points[3]))) / 2,
    height: (length(subtract(points[1], points[2])) + length(subtract(points[0], points[3]))) / 2,
  };
}

function triangleBox(points) {
  const sides = [length(subtract(points[0], points[1])), length(subtract(points[1], points[2])), length(subtract(points[2], points[0]))].sort((a, b) => a - b);
  return { width: sides[0], height: sides[1] };
}

function triangleLengths(record) {
  const points = record.box.points;
  const lengths = [length(subtract(points[0], points[1])), length(subtract(points[1], points[2])),
    length(subtract(points[2], points[0]))];
  const min = lengths.indexOf(Math.min(...lengths));
  const max = lengths.indexOf(Math.max(...lengths));
  const mid = [0, 1, 2].find(index => index !== min && index !== max);
  return { record, lengths, order: [min, mid, max], sorted: [lengths[min], lengths[mid], lengths[max]] };
}

function pairTriangles(triangles) {
  const values = triangles.map(triangleLengths), added = new Set(), pairs = [];
  const distance = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));
  for (let i = 0; i < values.length; i++) {
    if (added.has(i)) continue;
    const first = values[i];
    added.add(i);
    let nearest = -1, nearestDistance = Infinity;
    for (let j = 0; j < values.length; j++) {
      if (added.has(j)) continue;
      const d = distance(first.sorted, values[j].sorted);
      if (d < nearestDistance) { nearest = j; nearestDistance = d; }
    }
    if (nearest < 0) {
      pairs.push({ triangles: [first.record], width: first.sorted[0], height: first.sorted[1] });
      continue;
    }
    const pair = (a, b) => ({ triangles: [a.record, b.record],
      width: (a.sorted[0] + b.sorted[0]) / 2, height: (a.sorted[1] + b.sorted[1]) / 2 });
    pairs.push(pair(first, values[nearest]));
    added.add(nearest);
    if (nearestDistance < 1e-5) {
      const cluster = values.flatMap((value, index) => !added.has(index) &&
        distance(first.sorted, value.sorted) < 1e-5 ? [index] : []);
      for (let k = 0; k + 1 < cluster.length; k += 2) {
        const left = cluster[k], right = cluster[k + 1];
        pairs.push(pair(values[left], values[right]));
        added.add(left); added.add(right);
      }
    }
  }
  return pairs;
}

function ngonBox(points) {
  const origin = points[0];
  let normal = [0, 0, 0];
  for (let i = 0; i < points.length; i++) normal = normal.map((v, axis) => v + cross(points[i], points[(i + 1) % points.length])[axis]);
  const nLength = length(normal);
  if (nLength < EPSILON) return { width: 0, height: 0, projected: points.map(() => [0, 0]) };
  normal = normal.map(value => value / nLength);
  let axis = Math.abs(normal[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
  let u = cross(axis, normal);
  u = u.map(value => value / length(u));
  const v = cross(normal, u);
  const planar = points.map(point => {
    const p = subtract(point, origin);
    return [p.reduce((sum, value, i) => sum + value * u[i], 0), p.reduce((sum, value, i) => sum + value * v[i], 0)];
  });
  let best = null;
  for (let i = 0; i < planar.length; i++) {
    const a = planar[i], b = planar[(i + 1) % planar.length];
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const rotated = planar.map(([x, y]) => [cos * x + sin * y, -sin * x + cos * y]);
    const xs = rotated.map(p => p[0]), ys = rotated.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const area = (maxX - minX) * (maxY - minY);
    if (!best || area < best.area) best = { area, width: maxX - minX, height: maxY - minY, rotated, minX, minY };
  }
  return { width: best.width, height: best.height,
    projected: best.rotated.map(([x, y]) => [(x - best.minX) / (best.width || 1), (y - best.minY) / (best.height || 1)]) };
}

function quantizedSizes(boxes, areas, marginDiv) {
  const maxArea = Math.max(...areas), minArea = Math.min(...areas);
  const sideLen = Math.sqrt(areas.reduce((sum, area) => sum + area, 0));
  let current = Math.sqrt(maxArea);
  const lengths = [];
  while (current > Math.sqrt(minArea)) {
    lengths.push(current);
    current /= 2;
    if (current / 4 < sideLen / marginDiv) break;
  }
  if (!lengths.length) lengths.push(current);
  const sizes = new Map();
  let integer = 1;
  for (const dimension of [...lengths].reverse()) {
    sizes.set(dimension, integer);
    integer *= 2;
  }
  const sized = boxes.map(box => {
    const nearest = value => {
      let best = lengths[0], difference = Infinity;
      for (const candidate of lengths) if (Math.abs(candidate - value) < difference) {
        difference = Math.abs(candidate - value); best = candidate;
      }
      return sizes.get(best) ?? 1;
    };
    let width = nearest(box.width), height = nearest(box.height);
    const rotated = width > height;
    if (rotated) [width, height] = [height, width];
    return { ...box, width, height, rotated };
  });
  return { boxes: sized, minDimension: Math.min(...lengths), sideLen };
}

// Blender's box_pack_2d grows equal squares in nested square rings. Its C
// qsort is unstable for equal boxes: on the Blender 5.3 target, arrays of at
// least eight equal squares exchange the first and last placements.
function placeEqualSquares(boxes) {
  const coordinates = [[0, 0]];
  for (let ring = 1; coordinates.length < boxes.length; ring++) {
    coordinates.push([0, ring], [ring, 0]);
    for (let offset = 1; offset < ring; offset++) {
      const rightFirst = ring % 2 === 0 && offset % 2 === 1;
      coordinates.push(...(rightFirst
        ? [[ring, offset], [offset, ring]]
        : [[offset, ring], [ring, offset]]));
    }
    coordinates.push([ring, ring]);
  }
  const placements = coordinates.slice(0, boxes.length);
  if (boxes.length >= 8) [placements[0], placements[placements.length - 1]] =
    [placements[placements.length - 1], placements[0]];
  const width = Math.max(...placements.map(([x]) => x + 1));
  const height = Math.max(...placements.map(([, y]) => y + 1));
  return { width, height, placements };
}

// Blender delegates final placement to mathutils.geometry.box_pack_2d.
// Preserve its square-box order exactly and use a shelf fallback for mixed
// rectangles until their native corner-search packer is available here.
function placeBoxes(boxes) {
  if (boxes.length && boxes.every(box => box.width === boxes[0].width &&
    box.height === boxes[0].height && box.width === box.height)) {
    const unitPlacements = placeEqualSquares(boxes);
    return { ...unitPlacements,
      placements: unitPlacements.placements.map(([x, y]) => [x * boxes[0].width, y * boxes[0].height]),
      width: unitPlacements.width * boxes[0].width,
      height: unitPlacements.height * boxes[0].height };
  }
  if (boxes.length === 1) return { width: boxes[0].width, height: boxes[0].height, placements: [[0, 0]] };
  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  const width = Math.max(...boxes.map(box => box.width), Math.ceil(Math.sqrt(area)));
  let x = 0, y = 0, rowHeight = 0, usedWidth = 0;
  const placements = [];
  for (const box of boxes) {
    if (x > 0 && x + box.width > width) { y += rowHeight; x = 0; rowHeight = 0; }
    placements.push([x, y]);
    x += box.width; rowHeight = Math.max(rowHeight, box.height); usedWidth = Math.max(usedWidth, x);
  }
  return { width: Math.max(usedWidth, 1), height: Math.max(y + rowHeight, 1), placements };
}

function spinBox(box) {
  [box.width, box.height] = [box.height, box.width];
  [box.xoff, box.yoff] = [box.yoff, box.xoff];
  if (box.record) box.rotated = !box.rotated;
  for (const child of box.children) spinBox(child);
}

function consolidateBoxes(leaves, maxDimension) {
  const square = new Map(), rectangle = new Map();
  for (const box of leaves) {
    box.xoff = 0; box.yoff = 0; box.children = []; box.hasParent = false;
    if (box.width === box.height) {
      if (!square.has(box.width)) square.set(box.width, []);
      square.get(box.width).push(box);
    } else {
      const key = `${box.width}:${box.height}`;
      if (!rectangle.has(key)) rectangle.set(key, []);
      rectangle.get(key).push(box);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [key, boxes] of [...rectangle]) {
      const [width, height] = key.split(':').map(Number);
      if (height >= maxDimension) continue;
      while (boxes.length >= 2) {
        changed = true;
        const left = boxes.pop(), right = boxes.pop();
        right.xoff = left.width;
        const parent = { width: left.width * 2, height: left.height, xoff: 0, yoff: 0,
          children: [left, right], hasParent: false };
        left.hasParent = right.hasParent = true;
        const target = parent.width === parent.height ? square : rectangle;
        const targetKey = parent.width === parent.height ? parent.width : `${parent.width}:${parent.height}`;
        if (!target.has(targetKey)) target.set(targetKey, []);
        target.get(targetKey).push(parent);
      }
    }
    for (const [dimension, boxes] of [...square]) {
      if (dimension >= maxDimension) continue;
      boxes.sort((a, b) => a.children.length - b.children.length);
      while (boxes.length >= 4) {
        changed = true;
        const children = [boxes.pop(), boxes.pop(), boxes.pop(), boxes.pop()];
        children[1].xoff += dimension;
        children[2].yoff += dimension;
        children[3].xoff += dimension; children[3].yoff += dimension;
        const parent = { width: dimension * 2, height: dimension * 2, xoff: 0, yoff: 0,
          children, hasParent: false };
        for (const child of children) child.hasParent = true;
        if (!square.has(parent.width)) square.set(parent.width, []);
        square.get(parent.width).push(parent);
      }
    }
  }
  return [...square.values(), ...rectangle.values()].flat().filter(box => !box.hasParent);
}

function faceOutput(face, uv, box, placement, pack, marginDiv) {
  const marginW = 1 / marginDiv, marginH = 1 / marginDiv;
  const [offsetX, offsetY] = placement;
  const x1 = offsetX / pack.width + marginW;
  const x2 = (offsetX + box.width) / pack.width - marginW;
  const y1 = offsetY / pack.height + marginH;
  const y2 = (offsetY + box.height) / pack.height - marginH;
  if (face.length === 4) return box.rotated
    ? [[x2, y2], [x2, y1], [x1, y1], [x1, y2]]
    : [[x2, y1], [x1, y1], [x1, y2], [x2, y2]];
  const projected = box.projected ?? uv.map(() => [0, 0]);
  return projected.map(([u, v]) => [x1 + u * (x2 - x1), y1 + v * (y2 - y1)]);
}

function triangleOutput(record, box, placement, pack, marginDiv, rotated, second = false) {
  const points = record.box.points;
  const angles = points.map((point, i) => {
    const a = subtract(points[(i + 1) % 3], point), b = subtract(points[(i + 2) % 3], point);
    const cosine = a.reduce((sum, value, axis) => sum + value * b[axis], 0) / (length(a) * length(b) || 1);
    return [Math.acos(Math.max(-1, Math.min(1, cosine))), i];
  });
  angles[2][0] = Math.PI - angles[0][0] - angles[1][0];
  angles.sort((a, b) => a[0] - b[0]);
  const order = angles.map(([, index]) => index), margin = 1 / marginDiv;
  const [offsetX, offsetY] = placement;
  const x1 = offsetX / pack.width + margin, x2 = (offsetX + box.width) / pack.width - margin;
  const y1 = offsetY / pack.height + margin, y2 = (offsetY + box.height) / pack.height - margin;
  const p1 = second ? [x2, y2] : [x1, y1];
  const p2 = second ? [x2, y1 + margin] : [x1, y2 - margin];
  const p3 = second ? [x1 + margin, y2] : [x2 - margin, y1];
  const out = Array(3);
  if (rotated) {
    out[order[2]] = p1; out[order[1]] = p2; out[order[0]] = p3;
  } else {
    out[order[2]] = p1; out[order[0]] = p2; out[order[1]] = p3;
  }
  return out;
}

/** Pack face UVs using Blender's lightmap face-box sizing and UV margins. */
export function lightmapPack(mesh, options = {}) {
  const share = boolOption(options, ['share_tex_space', 'PREF_PACK_IN_ONE'], true);
  const makeLayer = boolOption(options, ['pref_new_uv_layer', 'PREF_NEW_UVLAYER'], false);
  const quality = numberOption(options, ['pref_pack_quality', 'PREF_BOX_DIV'], 12);
  const margin = numberOption(options, ['pref_margin_div', 'PREF_MARGIN_DIV'], 0.1);
  const context = options.PREF_CONTEXT ?? options.pref_context ?? 'ALL_FACES';
  if (!Number.isFinite(quality) || quality < 1 || quality > 48) throw new RangeError('Lightmap pack quality must be between 1 and 48');
  if (!Number.isFinite(margin) || margin < 0.001 || margin > 1) throw new RangeError('Lightmap margin must be between 0.001 and 1.0');
  if (!['ALL_FACES', 'SEL_FACES'].includes(context)) throw new RangeError(`Unknown lightmap selection context: ${context}`);

  let layer = activeLayer(mesh);
  if (makeLayer) {
    let name = 'UVMap';
    let suffix = 1;
    while (mesh.uvLayers.has(name)) name = `UVMap.${String(suffix++).padStart(3, '0')}`;
    const copy = new Map();
    for (const [face, corners] of layer) copy.set(face, corners.map(point => point.slice()));
    mesh.uvLayers.set(name, copy);
    mesh.activeUVLayer = name;
    layer = copy;
  }
  const records = [];
  for (const [faceId, face] of mesh.faces) {
    if (context === 'SEL_FACES' && !mesh.selection.faces.has(faceId)) continue;
    const points = face.map(vertex => Array.from(mesh.verts.get(vertex)));
    const area = faceArea(points);
    const box = face.length === 4 ? quadBox(points) : face.length === 3 ? triangleBox(points) : ngonBox(points);
    box.points = points;
    records.push({ faceId, face, area, box, uv: layer.get(faceId) ?? face.map(() => [0, 0]) });
  }
  if (!records.length) return mesh;

  // Blender receives the FloatProperty as float32 before converting its
  // percent value to an integer divisor (so 0.1 becomes 999, not 1000).
  const marginDiv = Math.floor(100 / Math.fround(margin));
  const faceAreas = records.map(record => record.area);
  const quads = records.filter(record => record.face.length >= 4);
  const triangleBoxes = pairTriangles(records.filter(record => record.face.length === 3));
  const packedRecords = [
    ...quads.map(record => ({ box: record.box, record })),
    ...triangleBoxes.map(record => ({ box: record, record })),
  ];
  const sized = quantizedSizes(packedRecords.map(entry => entry.box), faceAreas, marginDiv);
  const leaves = sized.boxes.map((box, i) => ({ ...box, record: packedRecords[i].record }));
  const maxDimension = Math.floor((sized.sideLen / sized.minDimension) / quality);
  const boxes = consolidateBoxes(leaves, maxDimension);
  let rotated = 0;
  for (let i = boxes.length - 1; i >= 0; i--) if (boxes[i].width !== boxes[i].height && ++rotated % 2) spinBox(boxes[i]);
  const pack = placeBoxes(boxes);
  // The flag controls whether Blender packs multiple objects into one atlas.
  // This Mesh API handles one mesh at a time, so both modes share this atlas.
  void share;
  const writeLeaves = (box, offsetX, offsetY, placement) => {
    offsetX += box.xoff; offsetY += box.yoff;
    if (box.record) {
      const record = box.record;
      if (record.triangles) {
        record.triangles.forEach((triangle, index) => layer.set(triangle.faceId,
          triangleOutput(triangle, box, [placement[0] + offsetX, placement[1] + offsetY],
            pack, marginDiv, box.rotated, index === 1)));
        return;
      }
      layer.set(record.faceId, faceOutput(record.face, record.uv, box,
        [placement[0] + offsetX, placement[1] + offsetY], pack, marginDiv));
      return;
    }
    for (const child of box.children) writeLeaves(child, offsetX, offsetY, placement);
  };
  for (let i = 0; i < boxes.length; i++) writeLeaves(boxes[i], 0, 0, pack.placements[i]);
  return mesh;
}

export const lightmap_pack = lightmapPack;
