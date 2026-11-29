"""Generate macOS Blender mathutils KDTree tie-order references in background mode."""
import json
import math
from itertools import product
from pathlib import Path

from mathutils.kdtree import KDTree


def probe(points, query, radius):
    ids = list(range(len(points)))
    runs = []
    distances = [None] * len(points)
    for order in (ids, ids[::-1], ids[::2] + ids[1::2]):
        tree = KDTree(len(points))
        for index in order:
            tree.insert(points[index], index)
        tree.balance()
        # Excluding each match in turn exposes the traversal's tie rule.
        nearest = []
        for _ in ids:
            _, index, distance = tree.find(query, filter=lambda i: i not in nearest)
            nearest.append(index)
            distances[index] = distance
        hits = tree.find_range(query, radius)
        runs.append(dict(order=order, first=tree.find(query)[1], nearest=nearest, within=[i for _, i, _ in hits]))
    return dict(points=points, query=query, radius=radius, distances=distances, runs=runs)


cases = {
    'square': probe(list(product((-1, 1), (-1, 1), (0,))), (0, 0, 0), 2),
    'hexagon': probe([(math.cos(i*math.pi/3), math.sin(i*math.pi/3), 0)
                      for i in range(6)], (0, 0, 0), 1),
    'coincident': probe([(1, 1, 1)] * 8, (1, 1, 1), 0),
    'lattice': probe(list(product(range(-1, 2), repeat=3)), (0, 0, 0), 1.5),
    'offset lattice': probe(list(product(range(-2, 2), repeat=3)), (0.5, 0, 0), 4),
}
Path(__file__).with_suffix('.json').write_text(json.dumps(cases) + '\n')
