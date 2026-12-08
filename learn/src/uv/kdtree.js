// Blender 5.3's 3D KDTree uses float coordinates, axis-cycling median splits,
// and strict nearest-distance comparisons. Node order is observable on ties.
const f32 = Math.fround;

function swap(items, a, b) {
  [items[a], items[b]] = [items[b], items[a]];
}

function distanceSquared(a, b) {
  const x = f32(a[0] - b[0]), y = f32(a[1] - b[1]), z = f32(a[2] - b[2]);
  return f32(f32(f32(x * x) + f32(y * y)) + f32(z * z));
}

// Depth fallback used by Darwin qsort. Extraction moves the larger child up
// to the hole, then sifts the saved last item back up (including on equality).
function heapSort(hits, start, count) {
  const largerChild = (parent, size) => {
    const left = parent * 2 + 1, right = left + 1;
    return right < size && hits[start + left].distance < hits[start + right].distance ? right : left;
  };
  for (let i = Math.floor(count / 2) - 1; i >= 0; i--) {
    let parent = i;
    while (parent * 2 + 1 < count) {
      const child = largerChild(parent, count);
      if (hits[start + child].distance <= hits[start + parent].distance) break;
      swap(hits, start + parent, start + child);
      parent = child;
    }
  }
  for (let size = count - 1; size > 0; size--) {
    const saved = hits[start + size];
    hits[start + size] = hits[start];
    let hole = 0;
    while (hole * 2 + 1 < size) {
      const child = largerChild(hole, size);
      hits[start + hole] = hits[start + child];
      hole = child;
    }
    while (hole > 0) {
      const parent = Math.floor((hole - 1) / 2);
      if (saved.distance < hits[start + parent].distance) break;
      hits[start + hole] = hits[start + parent];
      hole = parent;
    }
    hits[start + hole] = saved;
  }
}

// Darwin libc qsort uses a Bentley-McIlroy three-way partition. Sorting by
// distance alone makes its pivot selection and equal-key swaps observable.
function sortDistances(hits, start = 0, end = hits.length, depth = 2 * Math.floor(Math.log2(hits.length))) {
  const count = end - start;
  if (depth <= 0) return heapSort(hits, start, count);
  const insertionSort = (budget = Infinity) => {
    for (let i = start + 1; i < end; i++) {
      for (let j = i; j > start && hits[j - 1].distance > hits[j].distance; j--) {
        swap(hits, j - 1, j);
        if (--budget < 0) return false;
      }
    }
    return true;
  };
  if (count < 8) return insertionSort();
  const median = (a, b, c) => {
    const x = hits[a].distance, y = hits[b].distance, z = hits[c].distance;
    if (x < y) return y < z ? b : x < z ? c : a;
    return y > z ? b : x < z ? a : c;
  };
  let first = start, middle = start + Math.floor(count / 2), last = end - 1;
  if (count > 40) {
    const step = Math.floor(count / 8);
    first = median(first, first + step, first + 2 * step);
    middle = median(middle - step, middle, middle + step);
    last = median(last - 2 * step, last - step, last);
  }
  middle = median(first, middle, last);
  swap(hits, start, middle);
  const pivot = hits[start].distance;
  let left = start + 1, equalLeft = left, right = end - 1, equalRight = right;
  let exchanged = false;
  while (true) {
    while (left <= right && hits[left].distance <= pivot) {
      if (hits[left].distance === pivot) {
        swap(hits, equalLeft++, left);
        exchanged = true;
      }
      left++;
    }
    while (left <= right && hits[right].distance >= pivot) {
      if (hits[right].distance === pivot) {
        swap(hits, right, equalRight--);
        exchanged = true;
      }
      right--;
    }
    if (left > right) break;
    swap(hits, left++, right--);
    exchanged = true;
  }
  const lower = left - equalLeft, upper = equalRight - right;
  const nLeft = Math.min(equalLeft - start, lower), nRight = Math.min(end - 1 - equalRight, upper);
  for (let i = 0; i < nLeft; i++) swap(hits, start + i, left - nLeft + i);
  for (let i = 0; i < nRight; i++) swap(hits, left + i, end - nRight + i);
  if (!exchanged && insertionSort(Math.floor(count / 4) + 1)) return;
  if (lower > 1) sortDistances(hits, start, start + lower, depth - 1);
  if (upper > 1) sortDistances(hits, end - upper, end, depth - 1);
}

export class KDTree3D {
  nodes = [];
  root = -1;

  insert(point, index) {
    this.nodes.push({ point: point.map(f32), index, axis: 0, left: -1, right: -1 });
  }

  balance() {
    const nodes = this.nodes;
    function split(start, end, axis) {
      if (start === end) return -1;
      // Blender leaves singleton nodes on their initial axis (X).
      if (end - start === 1) return start;
      const mid = start + Math.floor((end - start) / 2);
      let lo = start, hi = end - 1;
      while (lo < hi) {
        const pivot = nodes[hi].point[axis];
        let i = lo - 1, j = hi;
        while (true) {
          do { i++; } while (nodes[i].point[axis] < pivot);
          do { j--; } while (j > lo && nodes[j].point[axis] > pivot);
          if (i >= j) break;
          swap(nodes, i, j);
        }
        swap(nodes, i, hi);
        if (i >= mid) hi = i - 1;
        if (i <= mid) lo = i + 1;
      }
      const node = nodes[mid], next = (axis + 1) % 3;
      node.axis = axis;
      node.left = split(start, mid, next);
      node.right = split(mid + 1, end, next);
      return mid;
    }
    this.root = split(0, nodes.length, 0);
  }

  find(point, accept = () => true) {
    const query = point.map(f32);
    let best = 3.4028234663852886e38, hit = null;
    const visit = index => {
      if (index === -1) return;
      const node = this.nodes[index], delta = f32(node.point[node.axis] - query[node.axis]);
      const near = delta < 0 ? node.right : node.left;
      const far = delta < 0 ? node.left : node.right;
      if (f32(delta * delta) < best) {
        const d = distanceSquared(query, node.point);
        if (d < best && accept(node.index)) {
          best = d;
          hit = node;
        }
        visit(near);
        visit(far);
      } else {
        visit(near);
      }
    };
    visit(this.root);
    return hit && { index: hit.index, distance: f32(Math.sqrt(best)) };
  }

  findRange(point, radius) {
    const query = point.map(f32), hits = [];
    radius = f32(radius);
    const limit = f32(radius * radius);
    const visit = index => {
      if (index === -1) return;
      const node = this.nodes[index], center = query[node.axis], split = node.point[node.axis];
      if (f32(center + radius) < split) return visit(node.left);
      if (f32(center - radius) > split) return visit(node.right);
      const d = distanceSquared(query, node.point);
      if (d <= limit) hits.push({ index: node.index, distance: f32(Math.sqrt(d)) });
      visit(node.right);
      visit(node.left);
    };
    visit(this.root);
    sortDistances(hits);
    return hits;
  }
}
