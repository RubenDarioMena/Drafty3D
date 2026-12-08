// Blender visits triangles in PHash list order when it splits chart vertices.
// The resulting (prepended) vertex order breaks ties between bounding-box pins.
const capacities = [1,3,5,11,17,37,67,131,257,521,1031,2053,4099,8209,16411,
  32771,65537,131101,262147,524309,1048583,2097169,4194319,8388617,16777259]

export function triangleVisitOrder(faces) {
  const buckets = new Map(), keys = [], next = []
  let level = 0, head = -1
  function insert(i) {
    const bucket = keys[i] % capacities[level]
    const anchor = buckets.get(bucket)
    if (anchor === undefined) {
      buckets.set(bucket, i)
      next[i] = head
      head = i
    } else {
      next[i] = next[anchor]
      next[anchor] = i
    }
  }
  faces.forEach((face, f) => {
    for (let j = 2; j < face.length; j++) {
      const i = keys.length
      keys.push(f)
      insert(i)
      if (keys.length <= 3*capacities[level] || level === capacities.length-1) continue
      level++
      buckets.clear()
      let current = head
      head = -1
      while (current !== -1) {
        const following = next[current]
        insert(current)
        current = following
      }
    }
  })
  const order = []
  for (let i = head; i !== -1; i = next[i]) order.push(i)
  return order
}
