import { LeastSquares } from './unwrap-linear.js'

// ABF++: eliminate the diagonal angular Hessian and solve the Schur system
// of triangle sums, interior vertex sums and sine-product wheel constraints.
export function optimizeAngles(triangles, vertexCount, boundary) {
  const rings = Array.from({ length: vertexCount }, () => [])
  const base = triangles.flatMap(({ ids, angles }, f) => {
    ids.forEach((v, j) => rings[v].push(3 * f + j))
    return angles
  })
  const interior = rings.filter((ring, v) => ring.length && !boundary.has(v))
  const target = base.slice()
  for (const ring of interior) {
    const scale = 2 * Math.PI / ring.reduce((s, i) => s + base[i], 0)
    for (const i of ring) target[i] *= scale
  }
  const angles = target.slice()
  for (let iteration = 0; iteration < 20; iteration++) {
    const columns = base.map(() => [])
    const errors = []
    function constraint(entries, value) {
      const index = errors.length
      let rhs = value
      for (const [i, derivative] of entries) {
        columns[i].push([index, derivative * base[i]])
        rhs += derivative * (target[i] - angles[i])
      }
      errors.push(rhs)
    }
    triangles.forEach((_, f) => {
      const i = 3 * f
      constraint([[i, 1], [i + 1, 1], [i + 2, 1]], angles[i] + angles[i + 1] + angles[i + 2] - Math.PI)
    })
    for (const ring of interior) {
      constraint(ring.map(i => [i, 1]), ring.reduce((s, i) => s + angles[i], -2 * Math.PI))
      const sides = [1, 2].map(offset => ring.map(i => i - i % 3 + (i + offset) % 3))
      const products = sides.map(side => side.reduce((p, i) => p * Math.sin(angles[i]), 1))
      const wheel = sides.flatMap((side, k) => side.map(i =>
        [i, (k === 0 ? 1 : -1) * products[k] / Math.tan(angles[i])]))
      constraint(wheel, products[0] - products[1])
    }
    const system = new LeastSquares(errors.length)
    for (const column of columns) system.add(column)
    system.rhs.set(errors)
    const lambda = system.solve()
    const delta = columns.map((column, i) => target[i] - angles[i] - base[i] *
      column.reduce((s, [row, a]) => s + a * lambda[row], 0))
    let step = 1
    delta.forEach((d, i) => {
      if (d < 0) step = Math.min(step, -0.99 * angles[i] / d)
      if (d > 0) step = Math.min(step, 0.99 * (Math.PI - angles[i]) / d)
    })
    angles.forEach((_, i) => { angles[i] += step * delta[i] })
    if (delta.every(d => Math.abs(d) < 1e-8)) break
  }
  return triangles.map((_, f) => angles.slice(3 * f, 3 * f + 3))
}
