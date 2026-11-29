import { islands, boundaryLoops } from './unwrap-topology.js'
import { LeastSquares } from './unwrap-linear.js'
import { optimizeAngles } from './unwrap-abf.js'
import { minimumStretch } from './unwrap-slim.js'

export { islands }

function distance(a, b) {
  return Math.hypot(...a.map((x, i) => x - b[i]))
}

function triangle(ids, points) {
  const [a, b, c] = ids.map(i => points[i])
  const ab = b.map((x, i) => x - a[i])
  const ac = c.map((x, i) => x - a[i])
  const base = Math.hypot(...ab)
  const twiceArea = Math.hypot(ab[1]*ac[2] - ab[2]*ac[1], ab[2]*ac[0] - ab[0]*ac[2], ab[0]*ac[1] - ab[1]*ac[0])
  if (!(twiceArea > 0)) throw new RangeError('Cannot unwrap a zero-area triangle')
  const x = ab.reduce((sum, v, i) => sum + v * ac[i], 0) / base
  const y = twiceArea / base
  const a0 = Math.atan2(y, x)
  const a1 = Math.atan2(y, base - x)
  return { ids, angles: [a0, a1, Math.PI - a0 - a1], area: twiceArea / 2,
    dx: [-1 / base, 1 / base, 0], dy: [(x / base - 1) / y, -x / (base * y), 1 / y] }
}

function pins(points, loops, vertexIndices, triangles, order) {
  // A long split section of the outer rim selects two symmetry pins: one at
  // the midpoint of the section and one halfway around its complement.
  const split = new Set(), seen = new Set()
  for (const id of vertexIndices) {
    if (seen.has(id)) split.add(id)
    seen.add(id)
  }
  const rims = loops.map(loop => {
    const lengths = loop.map((i, k) => distance(points[i], points[loop[(k + 1) % loop.length]]))
    return { loop, lengths, perimeter: lengths.reduce((a, b) => a + b, 0) }
  }).sort((a, b) => b.perimeter - a.perimeter)
  if (rims.length) {
    const { loop, lengths, perimeter } = rims[0]
    const n = loop.length
    const marked = loop.map(i => split.has(vertexIndices[i]))
    const symmetry = marked.map((m, k) => m || (marked[(k+n-1)%n] && marked[(k+1)%n]))
    for (let k = 0; k < n; k++) {
      if (!symmetry[k] || symmetry[(k+n-1)%n]) continue
      let end = k, length = 0
      while (symmetry[(end+1)%n]) length += lengths[end++ % n]
      if (length < perimeter / 2) continue
      function middle(left, right) {
        let a = 0, b = 0
        while (left < right) {
          if (a < b) a += lengths[left++ % n]
          else b += lengths[--right % n]
        }
        return loop[left % n]
      }
      const pair = [middle(k, end), middle(end, k+n)]
      if (distance(points[pair[0]], points[pair[1]]) > 0) return pair
    }
  }
  const vertices = [...new Set(order.flatMap(i => triangles[i].ids))].reverse()
  let largest = -1, pair
  for (let axis = 0; axis < 3; axis++) {
    let lo = vertices[0], hi = lo
    vertices.forEach(i => {
      const p = points[i]
      if (p[axis] < points[lo][axis]) lo = i
      if (p[axis] > points[hi][axis]) hi = i
    })
    const span = points[hi][axis] - points[lo][axis]
    if (span > largest) { largest = span; pair = [lo, hi] }
  }
  return pair
}

function conformal(triangles, angles, n, [pinA, pinB]) {
  const fixed = new Map([[2*pinA, 0], [2*pinA+1, 0], [2*pinB, 1], [2*pinB+1, 0]])
  const system = new LeastSquares(2*n, fixed)
  triangles.forEach(({ ids }, f) => {
    // Put the longest edge on the real axis before writing the two
    // Cauchy-Riemann equations. Blender gives that edge unit length.
    const sine = angles[f].map(Math.sin)
    const k = sine.indexOf(Math.max(...sine))
    const i = (k+1)%3, j = (k+2)%3
    const [a, b, c] = [ids[i]*2, ids[j]*2, ids[k]*2]
    const ratio = sine[j] / sine[k]
    const x = Math.cos(angles[f][i]) * ratio
    const y = sine[i] * ratio
    system.add([[a, x-1], [a+1, -y], [b, -x], [b+1, y], [c, 1]])
    system.add([[a, y], [a+1, x-1], [b, -y], [b+1, -x], [c+1, 1]])
  })
  const result = system.solve()
  return Array.from({ length: n }, (_, i) => [result[2*i], result[2*i+1]])
}

/** Accept a chart from islands(), or a single already-cut array of polygon
 * vertex indices. Return [face][corner][u,v], in input order and mesh units. */
export function unwrapIsland(verts, islandFaces, method = 'CONFORMAL') {
  let chart = islandFaces
  if (Array.isArray(chart)) {
    const charts = islands(chart)
    if (!charts.length) return []
    if (charts.length !== 1) throw new RangeError('Expected one connected UV island')
    chart = charts[0]
  }
  const { faces, vertexIndices } = chart
  const points = vertexIndices.map(i => verts[i])
  const loops = boundaryLoops(faces)
  if (!loops.length) throw new RangeError('UV island needs a boundary or a seam')
  const triangles = faces.flatMap(face => {
    // Quads have two possible fans. Prefer the shorter diagonal, retaining
    // the polyfill ear (last, first, second) for symmetric quads.
    if (face.length === 4) {
      const [a,b,c,d] = face
      const ac = distance(points[a],points[c]), bd = distance(points[b],points[d])
      const fans = bd <= ac * (1 + 2**-23) ? [[d,a,b],[b,c,d]] : [[d,a,c],[a,b,c]]
      return fans.map(ids => triangle(ids, points))
    }
    return face.slice(2).map((c, k) => triangle([face[0], face[k+1], c], points))
  })
  let uv
  if (method === 'MINIMUM_STRETCH') uv = minimumStretch(points, triangles, loops)
  else {
    if (method !== 'CONFORMAL' && method !== 'ANGLE_BASED') throw new RangeError('Unknown unwrap method: ' + method)
    const angles = method === 'ANGLE_BASED' ? optimizeAngles(triangles, points.length, new Set(loops.flat())) : triangles.map(t => t.angles)
    uv = conformal(triangles, angles, points.length, pins(points, loops, vertexIndices, triangles, chart.triangleOrder))
  }
  let area = 0, uvArea = 0
  for (const t of triangles) {
    const [a, b, c] = t.ids.map(i => uv[i])
    area += t.area
    uvArea += Math.abs((b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])) / 2
  }
  if (!(uvArea > 0)) throw new RangeError('UV island collapsed')
  const scale = Math.sqrt(area / uvArea)
  return faces.map(face => face.map(i => uv[i].map(x => x * scale)))
}
