import { triangleVisitOrder } from './unwrap-order.js'

function components(n) {
  const parent = Array.from({ length: n }, (_, i) => i)
  function root(i) {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  return { root, join(a, b) { parent[root(a)] = root(b) } }
}

const edgeKey = (a, b) => a < b ? a + '/' + b : b + '/' + a

/** Each chart carries both face indices and the cut topology. Two sides of a
 * slit can belong to the same chart and still need different UV vertices. */
export function islands(faces, seams = []) {
  const cuts = new Set(seams.map(([a, b]) => edgeKey(a, b)))
  const edges = new Map()
  let count = 0
  const offsets = faces.map((face, f) => {
    const start = count
    count += face.length
    face.forEach((a, i) => {
      const j = (i + 1) % face.length
      const b = face[j]
      const key = edgeKey(a, b)
      if (cuts.has(key)) return
      if (!edges.has(key)) edges.set(key, [])
      edges.get(key).push({ f, lo: start + (a < b ? i : j), hi: start + (a < b ? j : i) })
    })
    return start
  })
  const charts = components(faces.length)
  const corners = components(count)
  for (const pair of edges.values()) {
    if (pair.length !== 2) continue
    const [a, b] = pair
    charts.join(a.f, b.f)
    corners.join(a.lo, b.lo)
    corners.join(a.hi, b.hi)
  }
  const groups = new Map()
  faces.forEach((face, f) => {
    const root = charts.root(f)
    if (!groups.has(root)) groups.set(root, { faceIndices: [], faces: [], vertexIndices: [] })
    const chart = groups.get(root)
    chart.faceIndices.push(f)
    chart.faces.push(face.map((_, i) => corners.root(offsets[f] + i)))
  })
  const owners = []
  for (const chart of groups.values()) {
    const indices = new Map()
    chart.triangleOrder = []
    let triangleIndex = 0
    chart.faceIndices.forEach((f, j) => {
      owners[f] = { chart, start: triangleIndex }
      triangleIndex += chart.faces[j].length - 2
    })
    chart.faces.forEach((face, j) => face.forEach((corner, i) => {
      if (!indices.has(corner)) {
        indices.set(corner, indices.size)
        chart.vertexIndices.push(faces[chart.faceIndices[j]][i])
      }
      face[i] = indices.get(corner)
    }))
  }
  const source = faces.flatMap((face, f) => face.slice(2).map((_, k) => [owners[f], k]))
  for (const index of triangleVisitOrder(faces)) {
    const [owner, k] = source[index]
    owner.chart.triangleOrder.push(owner.start + k)
  }
  return [...groups.values()]
}

export function boundaryLoops(faces) {
  const edges = new Map()
  for (const face of faces) face.forEach((a, i) => {
    const b = face[(i + 1) % face.length]
    const key = edgeKey(a, b)
    if (edges.has(key)) edges.delete(key)
    else edges.set(key, [a, b])
  })
  const next = new Map(edges.values())
  const loops = []
  while (next.size) {
    const start = next.keys().next().value
    const loop = []
    let i = start
    do {
      if (!next.has(i)) throw new RangeError('Inconsistent island boundary winding')
      loop.push(i)
      const j = next.get(i)
      next.delete(i)
      i = j
    } while (i !== start)
    loops.push(loop)
  }
  return loops
}
