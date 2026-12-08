// Blender's polyfill beautifier compares the summed triangle inradii in the
// face plane. Single precision matters for symmetric quads: their scores
// can differ by just one float, and flipping the diagonal changes LSCM.
const f = Math.fround
const add = (a, b) => f(a + b)
const sub = (a, b) => f(a - b)
const mul = (a, b) => f(a * b)
const dot = (a, b) => a.reduce((sum, x, i) => add(sum, mul(x, b[i])), 0)

function project(points) {
  const normal = [0, 1, 2].map(axis => {
    const j = (axis + 1) % 3, k = (axis + 2) % 3
    return points.reduce((sum, b, i) => {
      const a = points[(i + 3) % 4]
      return add(sum, mul(sub(a[j], b[j]), add(a[k], b[k])))
    }, 0)
  })
  const inverseLength = f(-1 / f(Math.sqrt(dot(normal, normal))))
  const [x, y, z] = normal.map(v => mul(v, inverseLength))
  const xy = add(mul(x, x), mul(y, y))
  if (!(xy > 2 ** -23)) return points.map(p => [z < 0 ? -p[0] : p[0], p[1]])
  const inverseXY = f(1 / f(Math.sqrt(xy)))
  const u = [mul(y, inverseXY), mul(-x, inverseXY), 0]
  const v = [mul(-z, u[1]), mul(z, u[0]), sub(mul(x, u[1]), mul(y, u[0]))]
  return points.map(p => [dot(p, u), dot(p, v)])
}

function length(a, b) {
  const delta = [sub(a[0], b[0]), sub(a[1], b[1])]
  return f(Math.sqrt(dot(delta, delta)))
}

function area(a, b, c) {
  return add(mul(sub(a[0], b[0]), sub(b[1], c[1])),
    mul(sub(a[1], b[1]), sub(c[0], b[0])))
}

function score(area1, area2, edges1, edges2, diagonal) {
  if (area1 * area2 <= 0) return -Infinity
  return add(f(Math.abs(area1) / add(diagonal, edges1)),
    f(Math.abs(area2) / add(diagonal, edges2)))
}

export function splitQuad(face, points) {
  // Start at the vertex opposite the first clipped ear, as in the polyfill
  // edge-rotation test. A cyclic shift changes float rounding in area().
  const [c, d, a, b] = project(face.map(i => points[i].map(f)))
  const ab = length(a, b), bc = length(b, c), cd = length(c, d), da = length(d, a)
  const ac = score(area(a, b, c), area(a, c, d), add(ab, bc), add(cd, da), length(a, c))
  const bd = score(area(b, c, d), area(b, d, a), add(bc, cd), add(da, ab), length(b, d))
  const [i, j, k, l] = face
  return ac > bd ? [[l, i, k], [i, j, k]] : [[l, i, j], [j, k, l]]
}
