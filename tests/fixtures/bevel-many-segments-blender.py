"""Regenerate with Blender --background --factory-startup --python <this file>."""
import json
from pathlib import Path

import bmesh
import bpy


# Shear the cube so that the selected corner takes the general ADJ path.
verts = [(x + 2 * z, y, z) for z in (-1, 1)
         for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5],
         [2, 3, 7, 6], [3, 0, 4, 7]]


def bevel(offset, segments, profile):
    bm = bmesh.new()
    points = [bm.verts.new(co) for co in verts]
    for face in faces:
        bm.faces.new([points[i] for i in face])
    bm.normal_update()
    bmesh.ops.bevel(bm, geom=list(points[0].link_edges), offset=offset,
                    offset_type='OFFSET', segments=segments, profile=profile,
                    affect='EDGES', clamp_overlap=True)
    # Canonical indices, face starts and order, preserving winding and float values.
    ordered = sorted(bm.verts, key=lambda v: tuple(v.co))
    indices = {v: i for i, v in enumerate(ordered)}
    cycles = []
    for face in bm.faces:
        cycle = [indices[v] for v in face.verts]
        first = cycle.index(min(cycle))
        cycles.append(cycle[first:] + cycle[:first])
    result = dict(offset=offset, segments=segments, profile=profile,
                  verts=[list(v.co) for v in ordered], faces=sorted(cycles))
    bm.free()
    return result


cases = [bevel(offset, segments, 0.5) for segments in (12, 15, 20, 32)
         for offset in (0.2, 0.35)]
cases.append(bevel(0.2, 12, 0.7))
fixture = dict(blender=bpy.app.version_string, base=dict(verts=verts, faces=faces),
               corner=0, cases=cases)
Path(__file__).with_suffix('.json').write_text(json.dumps(fixture, indent=1, allow_nan=False) + '\n', encoding='utf-8')
