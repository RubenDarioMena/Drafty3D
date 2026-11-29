// Assemble a symmetric normal matrix from short sparse rows. Keeping rows sparse
// also works for ABF's dual system, where each angle touches few constraints.
export class LeastSquares {
  constructor(size, fixed = new Map()) {
    this.matrix = Array.from({ length: size }, () => new Map())
    this.rhs = new Float64Array(size)
    this.fixed = fixed
  }

  add(entries, target = 0) {
    const free = []
    for (const [i, value] of entries) {
      if (this.fixed.has(i)) target -= value * this.fixed.get(i)
      else free.push([i, value])
    }
    for (const [i, a] of free) {
      this.rhs[i] += a * target
      const row = this.matrix[i]
      for (const [j, b] of free) row.set(j, (row.get(j) ?? 0) + a * b)
    }
  }

  solve() {
    const { matrix, rhs, fixed } = this
    const n = rhs.length
    const x = new Float64Array(n)
    const residual = rhs.slice()
    const diagonal = matrix.map((row, i) => row.get(i) || 1)
    const direction = residual.map((r, i) => r / diagonal[i])
    const product = new Float64Array(n)
    let norm = residual.reduce((sum, r, i) => sum + r * direction[i], 0)
    const tolerance = norm * 1e-24
    for (let k = 0; k < 4 * n && norm > tolerance; k++) {
      let curvature = 0
      for (let i = 0; i < n; i++) {
        let sum = 0
        for (const [j, a] of matrix[i]) sum += a * direction[j]
        product[i] = sum
        curvature += sum * direction[i]
      }
      if (!(curvature > 0)) break
      const step = norm / curvature
      let next = 0
      for (let i = 0; i < n; i++) {
        x[i] += step * direction[i]
        residual[i] -= step * product[i]
        next += residual[i] ** 2 / diagonal[i]
      }
      for (let i = 0; i < n; i++) direction[i] = residual[i] / diagonal[i] + next / norm * direction[i]
      norm = next
    }
    for (const [i, value] of fixed) x[i] = value
    return x
  }
}
