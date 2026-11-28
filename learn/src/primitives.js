// Faces are outward-oriented cycles in Blender local coordinates.
function mesh(verts, faces) {
  const edges = new Map();
  for (const face of faces) {
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length];
      const key = [Math.min(a, b), Math.max(a, b)].join(',');
      if (!edges.has(key)) edges.set(key, [a, b]);
    });
  }
  return { verts, edges: [...edges.values()], faces };
}

export function cube({ size = 2 } = {}) {
  const verts = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    verts.push([x, y, z].map(v => v * size / 2));
  }
  return mesh(verts, [[0,1,3,2], [2,3,7,6], [6,7,5,4], [4,5,1,0], [2,6,4,0], [7,3,1,5]]);
}

export function grid({ x_subdivisions: nx = 10, y_subdivisions: ny = 10, size = 2 } = {}) {
  const verts = [], faces = [];
  for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) {
    const i = verts.length;
    verts.push([(x / nx - 0.5) * size, (y / ny - 0.5) * size, 0]);
    if (x && y) faces.push([i - nx - 2, i - nx - 1, i, i - 1]);
  }
  return mesh(verts, faces);
}

export function plane({ size = 2 } = {}) {
  return grid({ size, x_subdivisions: 1, y_subdivisions: 1 });
}

function circleVerts(vertices, radius, clockwise = true) {
  return Array.from({ length: vertices }, (_, i) => {
    const angle = 2 * Math.PI * i / vertices;
    return [radius * (clockwise ? Math.sin(angle) : -Math.sin(angle)), radius * Math.cos(angle), 0];
  });
}

function fanFaces(center, ring, reverse = false) {
  return ring.map((vertex, i) => {
    const next = ring[(i + 1) % ring.length];
    return reverse ? [center, next, vertex] : [center, vertex, next];
  });
}

export function circle({ vertices = 32, radius = 1, fill_type = 'NOTHING' } = {}) {
  const ring = circleVerts(vertices, radius, false).map(([x, y]) => [x, y, 0]);
  if (fill_type === 'NOTHING') {
    return { verts: ring, edges: ring.map((_, i) => [i, (i + 1) % vertices]), faces: [] };
  }
  if (fill_type === 'NGON') return mesh(ring, [[...ring.keys()]]);
  if (fill_type === 'TRIFAN') {
    return mesh([[0, 0, 0], ...ring], fanFaces(0, ring.map((_, i) => i + 1)));
  }
  throw new RangeError('Unknown circle fill type');
}

export function cylinder({ vertices = 32, radius = 1, depth = 2, end_fill_type = 'NGON' } = {}) {
  const verts = [], faces = [], bottom = [], top = [];
  for (let i = 0; i < vertices; i++) {
    const angle = 2 * Math.PI * i / vertices;
    const x = radius * Math.sin(angle), y = radius * Math.cos(angle);
    verts.push([x, y, -depth / 2], [x, y, depth / 2]);
    const a = 2 * i, b = 2 * ((i + 1) % vertices);
    faces.push([a, a + 1, b + 1, b]);
    bottom.push(a);
    top.push(a + 1);
  }
  if (end_fill_type === 'NGON') return mesh(verts, [...faces, bottom, top.reverse()]);
  if (end_fill_type === 'TRIFAN') {
    const bottomCenter = verts.push([0, 0, -depth / 2]) - 1;
    const topCenter = verts.push([0, 0, depth / 2]) - 1;
    return mesh(verts, [...faces, ...fanFaces(bottomCenter, bottom), ...fanFaces(topCenter, top, true)]);
  }
  if (end_fill_type === 'NOTHING') return mesh(verts, faces);
  throw new RangeError('Unknown cylinder end fill type');
}

export function cone({ vertices = 32, radius1 = 1, radius2 = 0, depth = 2,
  end_fill_type = 'NGON' } = {}) {
  const verts = [], faces = [];
  const z1 = -depth / 2, z2 = depth / 2;
  const lower = [], upper = [];
  if (radius1) {
    for (let i = 0; i < vertices; i++) {
      const angle = 2 * Math.PI * i / vertices;
      lower.push(verts.length);
      verts.push([radius1 * Math.sin(angle), radius1 * Math.cos(angle), z1]);
    }
  } else {
    lower.push(verts.length);
    verts.push([0, 0, z1]);
  }
  if (radius2) {
    for (let i = 0; i < vertices; i++) {
      const angle = 2 * Math.PI * i / vertices;
      upper.push(verts.length);
      verts.push([radius2 * Math.sin(angle), radius2 * Math.cos(angle), z2]);
    }
  } else {
    upper.push(verts.length);
    verts.push([0, 0, z2]);
  }

  if (radius1 && radius2) {
    for (let i = 0; i < vertices; i++) {
      const next = (i + 1) % vertices;
      faces.push([lower[i], upper[i], upper[next], lower[next]]);
    }
  } else if (radius1) {
    for (let i = 0; i < vertices; i++) faces.push([lower[i], upper[0], lower[(i + 1) % vertices]]);
  } else if (radius2) {
    for (let i = 0; i < vertices; i++) faces.push([lower[0], upper[i], upper[(i + 1) % vertices]]);
  }

  if (end_fill_type === 'NGON') {
    if (radius1) faces.push([...lower]);
    if (radius2) faces.push([...upper].reverse());
  } else if (end_fill_type === 'TRIFAN') {
    if (radius1) {
      const center = verts.push([0, 0, z1]) - 1;
      faces.push(...fanFaces(center, lower));
    }
    if (radius2) {
      const center = verts.push([0, 0, z2]) - 1;
      faces.push(...fanFaces(center, upper, true));
    }
  } else if (end_fill_type !== 'NOTHING') {
    throw new RangeError('Unknown cone end fill type');
  }
  return mesh(verts, faces);
}

export function torus({ major_segments = 48, minor_segments = 12, major_radius = 1,
  minor_radius = 0.25 } = {}) {
  const verts = [], faces = [];
  for (let major = 0; major < major_segments; major++) {
    const theta = 2 * Math.PI * major / major_segments;
    for (let minor = 0; minor < minor_segments; minor++) {
      const phi = 2 * Math.PI * minor / minor_segments;
      const radial = major_radius + minor_radius * Math.cos(phi);
      verts.push([radial * Math.cos(theta), radial * Math.sin(theta), minor_radius * Math.sin(phi)]);
    }
  }
  for (let major = 0; major < major_segments; major++) for (let minor = 0; minor < minor_segments; minor++) {
    const a = major * minor_segments + minor;
    const b = ((major + 1) % major_segments) * minor_segments + minor;
    const c = ((major + 1) % major_segments) * minor_segments + (minor + 1) % minor_segments;
    const d = major * minor_segments + (minor + 1) % minor_segments;
    faces.push([a, b, c, d]);
  }
  return mesh(verts, faces);
}

const icoVertices = [
  [0, 0, -1], [0.7236068, -0.5257311, -0.4472136], [-0.2763932, -0.8506508, -0.4472136],
  [-0.8944272, 0, -0.4472136], [-0.2763932, 0.8506508, -0.4472136], [0.7236068, 0.5257311, -0.4472136],
  [0.2763932, -0.8506508, 0.4472136], [-0.7236068, -0.5257311, 0.4472136], [-0.7236068, 0.5257311, 0.4472136],
  [0.2763932, 0.8506508, 0.4472136], [0.8944272, 0, 0.4472136], [0, 0, 1],
];
const icoFaces = [
  [0,1,2], [1,0,5], [0,2,3], [0,3,4], [0,4,5], [1,5,10], [2,1,6], [3,2,7], [4,3,8], [5,4,9],
  [1,10,6], [2,6,7], [3,7,8], [4,8,9], [5,9,10], [6,10,11], [7,6,11], [8,7,11], [9,8,11], [10,9,11],
];

export function icoSphere({ subdivisions = 2, radius = 1 } = {}) {
  const divisions = 2 ** Math.max(0, subdivisions - 1);
  const verts = [], faces = [], vertexIds = new Map();
  const pointId = (a, b, c, i, j) => {
    const weights = [divisions - i - j, i, j];
    const raw = [0, 1, 2].map(axis => weights.reduce((sum, weight, index) =>
      sum + weight * icoVertices[[a, b, c][index]][axis], 0) / divisions);
    const key = raw.map(value => value.toFixed(8)).join(',');
    if (vertexIds.has(key)) return vertexIds.get(key);
    const length = Math.hypot(...raw);
    const id = verts.push(raw.map(value => value * radius / length)) - 1;
    vertexIds.set(key, id);
    return id;
  };
  for (const [a, b, c] of icoFaces) {
    const grid = Array.from({ length: divisions + 1 }, (_, j) =>
      Array.from({ length: divisions - j + 1 }, (_, i) => pointId(a, b, c, i, j)));
    for (let j = 0; j < divisions; j++) for (let i = 0; i < divisions - j; i++) {
      faces.push([grid[j][i], grid[j][i + 1], grid[j + 1][i]]);
      if (i + j < divisions - 1) faces.push([grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]);
    }
  }
  return mesh(verts, faces);
}

export function uvSphere({ segments = 32, ring_count = 16, radius = 1 } = {}) {
  const verts = [[0, 0, radius]], faces = [];
  const south = 1 + (ring_count - 1) * segments;
  for (let r = 1; r < ring_count; r++) {
    const latitude = Math.PI * r / ring_count;
    for (let s = 0; s < segments; s++) {
      const longitude = 2 * Math.PI * s / segments;
      const width = radius * Math.sin(latitude);
      verts.push([-width * Math.sin(longitude), width * Math.cos(longitude), radius * Math.cos(latitude)]);
      const a = verts.length - 1;
      const b = a - s + (s + 1) % segments;
      faces.push(r === 1 ? [0, a, b] : [a - segments, a, b, b - segments]);
      if (r === ring_count - 1) faces.push([a, south, b]);
    }
  }
  verts.push([0, 0, -radius]);
  return mesh(verts, faces);
}
