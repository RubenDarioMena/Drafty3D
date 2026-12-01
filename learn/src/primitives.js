// Faces are outward-oriented cycles in Blender local coordinates.
function mesh(verts, faces, edgeStart = 0) {
  const edges = new Map();
  for (const face of faces) {
    for (let i = 0; i < face.length; i++) {
      const a = face[(i + edgeStart + face.length) % face.length];
      const b = face[(i + edgeStart + 1) % face.length];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!edges.has(key)) edges.set(key, [a, b]);
    }
  }
  return { verts, edges: [...edges.values()], faces };
}

function withUV(result, uv) {
  result.uv = uv;
  return result;
}

export function cube({ size = 2 } = {}) {
  const verts = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    verts.push([x, y, z].map(v => v * size / 2));
  }
  const faces = [[0,1,3,2], [2,3,7,6], [6,7,5,4], [4,5,1,0], [2,6,4,0], [7,3,1,5]];
  const uv = [
    [[.375,0],[.625,0],[.625,.25],[.375,.25]],
    [[.375,.25],[.625,.25],[.625,.5],[.375,.5]],
    [[.375,.5],[.625,.5],[.625,.75],[.375,.75]],
    [[.375,.75],[.625,.75],[.625,1],[.375,1]],
    [[.125,.5],[.375,.5],[.375,.75],[.125,.75]],
    [[.625,.5],[.875,.5],[.875,.75],[.625,.75]],
  ];
  return withUV(mesh(verts, faces), uv);
}

export function quadSphere({ segments = 4, radius = 1, method = 'EVEN_AREA', calc_uvs = true } = {}) {
  const n = Math.min(500, Math.max(1, Math.trunc(segments)));
  const f32 = Math.fround;
  const size = f32(radius);
  const evenAngle = method === 'EVEN_ANGLE';
  // Blender's even-area mapping uses these tangent coefficients and fixed endpoints.
  const angle = f32(evenAngle ? Math.PI / 4 : 0.8687);
  const tangentScale = f32(evenAngle ? 1 : 0.8458782);
  const axis = Array.from({ length: n + 1 }, (_, i) => {
    const t = f32((2 * i - n) / n);
    if (i === 0 || i === n) return t;
    return f32(f32(Math.tan(f32(angle * t))) * tangentScale);
  });
  const verts = [];
  const perimeter = [
    i => [i, 0], i => [n, i], i => [n - i, n], i => [0, n - i],
  ];
  const addVertex = (x, y, z) => {
    const point = [axis[x], axis[y], axis[z]];
    const [xx, yy, zz] = point.map(value => f32(value * value));
    const length = f32(Math.sqrt(f32(f32(xx + yy) + zz)));
    const scale = f32(size / length);
    verts.push(point.map(value => f32(value * scale)));
  };
  for (let z = 0; z <= n; z++) {
    if (z === 0 || z === n) {
      for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) addVertex(x, y, z);
    } else {
      for (const side of perimeter) for (let i = 0; i < n; i++) addVertex(...side(i), z);
    }
  }

  const capSize = (n + 1) ** 2;
  const vertexIndex = (x, y, z) => {
    if (z === 0) return y * (n + 1) + x;
    if (z === n) return verts.length - capSize + y * (n + 1) + x;
    const ringIndex = y === 0 ? x : x === n ? n + y : y === n ? 3 * n - x : 4 * n - y;
    return capSize + (z - 1) * 4 * n + ringIndex;
  };

  const sides = [
    [(u, v) => [0, v, u], .375, 0],
    [(u, v) => [v, n, u], .375, .25],
    [(u, v) => [n, n - v, u], .375, .5],
    [(u, v) => [n - v, 0, u], .375, .75],
    [(u, v) => [u, n - v, 0], .125, .5],
    [(u, v) => [n - u, n - v, n], .625, .5],
  ];
  const faces = [], uv = [], half = Math.floor(n / 2);
  const uvStep = f32(1 / (4 * n));
  for (const [surface, uvX, uvY] of sides) {
    for (let v = 0; v < n; v++) for (let u = 0; u < n; u++) {
      const corners = [[u, v], [u + 1, v], [u + 1, v + 1], [u, v + 1]];
      // The first loop lies on the left or right according to the grid quadrant.
      if ((u < half) !== (v < half)) corners.push(corners.shift());
      faces.push(corners.map(corner => vertexIndex(...surface(...corner))));
      if (calc_uvs) uv.push(corners.map(([x, y]) => [f32(uvX + f32(x * uvStep)), f32(uvY + f32(y * uvStep))]));
    }
  }
  // BMesh creates the closing edge first.
  const result = mesh(verts, faces, -1);
  return calc_uvs ? withUV(result, uv) : result;
}

export function grid({ x_subdivisions: nx = 10, y_subdivisions: ny = 10, size = 2 } = {}) {
  const verts = [], faces = [];
  for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) {
    const i = verts.length;
    verts.push([(x / nx - 0.5) * size, (y / ny - 0.5) * size, 0]);
    if (x && y) faces.push([i - nx - 2, i - nx - 1, i, i - 1]);
  }
  return withUV(mesh(verts, faces), faces.map(face => face.map(index => {
    const [x, y] = verts[index];
    return [(x / size) + .5, (y / size) + .5];
  })));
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
    return withUV({ verts: ring, edges: ring.map((_, i) => [i, (i + 1) % vertices]), faces: [] }, []);
  }
  if (fill_type === 'NGON') return withUV(mesh(ring, [[...ring.keys()]]), [ring.map(([x, y]) =>
    [.5 + x / (2 * radius), .5 + y / (2 * radius)])]);
  if (fill_type === 'TRIFAN') {
    const result = mesh([[0, 0, 0], ...ring], fanFaces(0, ring.map((_, i) => i + 1)));
    return withUV(result, result.faces.map(face => face.map(index => {
      const [x, y] = result.verts[index];
      return [.5 + x / (2 * radius), .5 + y / (2 * radius)];
    })));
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
  if (end_fill_type === 'NGON') {
    const result = mesh(verts, [...faces, bottom, top.reverse()]);
    const uv = faces.map((_, i) => {
      const u = 1 - i / vertices, next = 1 - (i + 1) / vertices;
      return [[u,.5],[u,1],[next,1],[next,.5]];
    });
    const disk = (index, center) => {
      const [x, y] = verts[index];
      return [center + .24 * x / radius, .25 + .24 * y / radius];
    };
    uv.push(bottom.map(index => disk(index, .75)));
    uv.push(top.map(index => disk(index, .25)));
    return withUV(result, uv);
  }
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
  const result = mesh(verts, faces);
  const uv = [];
  if (radius1 && !radius2) {
    for (let i = 0; i < vertices; i++) {
      const next = (i + 1) % vertices;
      const disk = (index, center) => {
        const [x, y] = verts[index];
        const r = Math.hypot(x, y) || 1;
        return [center + .24 * x / r, .25 + .24 * y / r];
      };
      uv.push([disk(lower[i], .25), [.25,.25], disk(lower[next], .25)]);
    }
    if (end_fill_type === 'NGON') {
      const disk = index => {
        const [x, y] = verts[index];
        const r = Math.hypot(x, y) || 1;
        return [.75 + .24 * x / r, .25 + .24 * y / r];
      };
      uv.push(lower.map(disk));
    }
  }
  return withUV(result, uv);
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
  return withUV(mesh(verts, faces), faces.map((_, index) => {
    const major = Math.floor(index / minor_segments), minor = index % minor_segments;
    const uCell = (major + Math.floor(major_segments / 2)) % major_segments;
    const vCell = (minor + Math.floor(minor_segments / 2)) % minor_segments;
    const u = uCell / major_segments, uNext = (uCell + 1) / major_segments;
    const v = vCell / minor_segments, vNext = (vCell + 1) / minor_segments;
    return [[u,v],[uNext,v],[uNext,vNext],[u,vNext]];
  }));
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
  const result = mesh(verts, faces);
  if (subdivisions === 1 && faces.length === 20) {
    const atlas = [
      [[.181819,0],[.272728,.157461],[.090910,.157461]],
      [[.272728,.157461],[.363637,0],[.454546,.157461]],
      [[.909091,0],[1,.157461],[.818182,.157461]],
      [[.727273,0],[.818182,.157461],[.636364,.157461]],
      [[.545455,0],[.636364,.157461],[.454546,.157461]],
      [[.272728,.157461],[.454546,.157461],[.363637,.314921]],
      [[.090910,.157461],[.272728,.157461],[.181819,.314921]],
      [[.818182,.157461],[1,.157461],[.909091,.314921]],
      [[.636364,.157461],[.818182,.157461],[.727273,.314921]],
      [[.454546,.157461],[.636364,.157461],[.545455,.314921]],
      [[.272728,.157461],[.363637,.314921],[.181819,.314921]],
      [[.090910,.157461],[.181819,.314921],[0,.314921]],
      [[.818182,.157461],[.909091,.314921],[.727273,.314921]],
      [[.636364,.157461],[.727273,.314921],[.545455,.314921]],
      [[.454546,.157461],[.545455,.314921],[.363637,.314921]],
      [[.181819,.314921],[.363637,.314921],[.272728,.472382]],
      [[0,.314921],[.181819,.314921],[.090910,.472382]],
      [[.727273,.314921],[.909091,.314921],[.818182,.472382]],
      [[.545455,.314921],[.727273,.314921],[.636364,.472382]],
      [[.363637,.314921],[.545455,.314921],[.454546,.472382]],
    ];
    return withUV(result, atlas);
  }
  const spherical = faces.map(face => {
    const values = face.map(index => {
      const [x, y, z] = verts[index];
      return [((.5 - Math.atan2(x, y) / (2 * Math.PI)) % 1 + 1) % 1,
        .5 + Math.asin(Math.max(-1, Math.min(1, z / radius))) / Math.PI];
    });
    unwrapU(values);
    return values;
  });
  return withUV(result, spherical);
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
  const result = mesh(verts, faces);
  const uv = faces.map(face => {
    const pole = face.findIndex(index => Math.hypot(...verts[index].slice(0, 2)) < 1e-10);
    const values = face.map(index => {
      const [x, y, z] = verts[index];
      const latitude = Math.acos(Math.max(-1, Math.min(1, z / radius)));
      const u = Math.hypot(x, y) < 1e-10 ? .5
        : ((.75 - Math.atan2(x, y) / (2 * Math.PI)) % 1 + 1) % 1;
      return [u, 1 - latitude / Math.PI];
    });
    const ring = values.map((uv, i) => ({ uv, index: i })).filter(({ index }) => index !== pole);
    for (let i = 1; i < ring.length; i++) {
      const previous = ring[i - 1].uv[0], current = ring[i].uv[0];
      if (current - previous > .5) ring[i - 1].uv[0] += 1;
      else if (current - previous < -.5) ring[i].uv[0] += 1;
    }
    // Keep the pole centered between its adjacent longitudes on this face.
    if (pole >= 0) {
      const others = ring.map(({ uv }) => uv[0]);
      values[pole][0] = others.reduce((sum, u) => sum + u, 0) / others.length;
    }
    return values;
  });
  return withUV(result, uv);
}

function unwrapU(values) {
  if (!values.length) return values;
  const reference = values[0][0];
  for (let i = 1; i < values.length; i++) {
    while (values[i][0] - reference >= .5 - 1e-12) values[i][0] -= 1;
    while (values[i][0] - reference <= -.5 + 1e-12) values[i][0] += 1;
  }
  return values;
}
