import { LeastSquares } from './unwrap-linear.js'

function initialize(points, triangles, loops) {
  const weights = points.map(() => new Map())
  for (const { ids, angles } of triangles) ids.forEach((v, k) => {
    for (const u of [ids[(k + 1) % 3], ids[(k + 2) % 3]]) {
      const length = Math.hypot(...points[v].map((x, i) => x - points[u][i]))
      const w = Math.tan(angles[k] / 2) / length
      weights[v].set(u, (weights[v].get(u) ?? 0) + w)
    }
  })
  const perimeter = loop => loop.reduce((sum, v, i) => sum +
    Math.hypot(...points[v].map((x, j) => x - points[loop[(i + 1) % loop.length]][j])), 0)
  const rim = loops.reduce((a, b) => perimeter(a) >= perimeter(b) ? a : b)
  const coordinates = [Math.cos, Math.sin].map(trig => {
    const fixed = new Map(rim.map((v, i) => [v, trig(2 * Math.PI * i / rim.length)]))
    const system = new LeastSquares(points.length, fixed)
    weights.forEach((row, i) => {
      if (fixed.has(i)) return
      const sum = [...row.values()].reduce((a, b) => a + b)
      system.add([[i, 1], ...Array.from(row, ([j, w]) => [j, -w / sum])])
    })
    return system.solve()
  })
  return points.map((_, i) => [coordinates[0][i], coordinates[1][i]])
}

function jacobian({ ids, dx, dy }, uv) {
  let a = 0, b = 0, c = 0, d = 0
  ids.forEach((i, k) => {
    a += dx[k] * uv[i][0]
    b += dy[k] * uv[i][0]
    c += dx[k] * uv[i][1]
    d += dy[k] * uv[i][1]
  })
  return [a, b, c, d]
}

const determinant = ([a, b, c, d]) => a*d - b*c

function energy(triangles, uv) {
  let total = 0
  for (const t of triangles) {
    const j = jacobian(t, uv)
    const det = determinant(j)
    if (!(det > 0)) return Infinity
    total += t.area * j.reduce((s, x) => s + x*x, 0) * (1 + 1 / (det*det))
  }
  return total
}

// Earliest positive root of det(J + t D). A valid endpoint alone cannot
// exclude a triangle flipping twice along the step.
function firstFlip(j, delta) {
  const a = determinant(delta), c = determinant(j)
  const b = j[0]*delta[3] + delta[0]*j[3] - j[1]*delta[2] - delta[1]*j[2]
  if (!a) return b < 0 ? -c/b : Infinity
  const disc = b*b - 4*a*c
  if (disc < 0) return Infinity
  const q = -0.5 * (b + (b >= 0 ? 1 : -1) * Math.sqrt(disc))
  return Math.min(...[q/a, c/q].map(t => t > 0 ? t : Infinity))
}

export function minimumStretch(points, triangles, loops) {
  let uv = initialize(points, triangles, loops)
  const area = triangles.reduce((s, t) => s + t.area, 0)
  const initialArea = triangles.reduce((s, t) => s + t.area * determinant(jacobian(t, uv)), 0)
  const scale = Math.sqrt(area / initialArea)
  uv = uv.map(p => p.map(x => x * scale))
  let previous = energy(triangles, uv)
  if (!Number.isFinite(previous)) throw new RangeError('SLIM requires an injective initial map')
  for (let iteration = 0; iteration < 10; iteration++) {
    // Only translation is a null mode of this global step.
    const system = new LeastSquares(2 * points.length, new Map([[0, uv[0][0]], [1, uv[0][1]]]))
    for (const t of triangles) {
      const [a,b,c,d] = jacobian(t, uv)
      const length = Math.hypot(a+d, c-b)
      const cos = (a+d)/length, sin = (c-b)/length
      // Left singular frame of J from J J^T, and polar rotation R.
      const angle = 0.5 * Math.atan2(2*(a*c+b*d), a*a+b*b-c*c-d*d)
      const u = Math.cos(angle), v = Math.sin(angle)
      const s1 = Math.hypot(u*a+v*c, u*b+v*d)
      const s2 = (a*d-b*c) / s1
      // For symmetric Dirichlet, w² = (s - s^-3)/(s - 1).
      const weight = s => Math.sqrt(t.area * (1 + 1/s + 1/s**2 + 1/s**3))
      for (const [l, m, w] of [[u, v, weight(s1)], [-v, u, weight(s2)]]) {
        for (const [grad, target] of [[t.dx, l*cos+m*sin], [t.dy, -l*sin+m*cos]]) {
          const row = t.ids.flatMap((id, k) => [[2*id, w*l*grad[k]], [2*id+1, w*m*grad[k]]])
          system.add(row, w*target)
        }
      }
    }
    const next = system.solve()
    const delta = uv.map((p, i) => p.map((x, k) => next[2*i+k] - x))
    let step = 1
    for (const t of triangles) step = Math.min(step, 0.8 * firstFlip(jacobian(t, uv), jacobian(t, delta)))
    while (step > 1e-12) {
      const candidate = uv.map((p, i) => p.map((x, k) => x + step*delta[i][k]))
      const value = energy(triangles, candidate)
      if (value <= previous) {
        uv = candidate
        previous = value
        break
      }
      step /= 2
    }
  }
  return uv
}
