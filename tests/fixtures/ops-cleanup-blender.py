# Blender 5.3 ground truth for edit-mode cleanup operators.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/ops-cleanup-blender.py
import bpy, bmesh, json, math, os


def snapshot(bm, native_order=False):
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    ordered_verts = list(bm.verts) if native_order else sorted(bm.verts, key=lambda v: tuple(float(c) for c in v.co))
    vertex_index = {v: i for i, v in enumerate(ordered_verts)}
    edge_entries = [(tuple(sorted(vertex_index[v] for v in e.verts)), e) for e in bm.edges]
    if not native_order:
        edge_entries.sort(key=lambda entry: entry[0])
    edge_index = {e: i for i, (_, e) in enumerate(edge_entries)}
    face_entries = []
    for face in bm.faces:
        cycle = [vertex_index[v] for v in face.verts]
        first = cycle.index(min(cycle))
        canonical = cycle[first:] + cycle[:first]
        face_entries.append((tuple(canonical), tuple(cycle), face))
    face_entries.sort(key=lambda entry: entry[0])
    return {
        "verts": [[float(c) for c in v.co] for v in ordered_verts],
        "edges": [list(endpoints) for endpoints, _ in edge_entries],
        "faces": [list(cycle) for _, cycle, _ in face_entries],
        "select": {
            "verts": [vertex_index[v] for v in ordered_verts if v.select],
            "edges": [edge_index[e] for _, e in edge_entries if e.select],
            "faces": [i for i, (_, _, f) in enumerate(face_entries) if f.select],
        },
    }


def clear_scene():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)


def custom(verts, faces, edges=()):
    clear_scene()
    data = bpy.data.meshes.new('FixtureMesh')
    data.from_pydata(verts, list(edges), faces); data.update()
    obj = bpy.data.objects.new('Fixture', data); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    return bmesh.from_edit_mesh(data)


def triangulated_square(z=0.0):
    return custom([[-1,-1,0], [1,-1,0], [1,1,z], [-1,1,0]], [[0,1,2], [0,2,3]])


def subdivided_cube(cuts=1):
    clear_scene(); bpy.ops.mesh.primitive_cube_add(size=2)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.subdivide(number_cuts=cuts)
    bpy.ops.mesh.select_all(action='SELECT')
    return bmesh.from_edit_mesh(bpy.context.object.data)


def subdivided_cube_twice():
    clear_scene(); bpy.ops.mesh.primitive_cube_add(size=2)
    bpy.ops.object.mode_set(mode='EDIT')
    for _ in range(2):
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.subdivide(number_cuts=1)
    bpy.ops.mesh.select_all(action='SELECT')
    return bmesh.from_edit_mesh(bpy.context.object.data)


def quad_grid():
    verts = [[x - 1, y - 1, 0] for y in range(3) for x in range(3)]
    faces = [[y * 3 + x, y * 3 + x + 1, (y + 1) * 3 + x + 1, (y + 1) * 3 + x]
             for y in range(2) for x in range(2)]
    return custom(verts, faces)


def subdivided_grid_twice():
    clear_scene(); bpy.ops.mesh.primitive_grid_add(x_subdivisions=2, y_subdivisions=2, size=2)
    bpy.ops.object.mode_set(mode='EDIT')
    for _ in range(2):
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.subdivide(number_cuts=1)
    bpy.ops.mesh.select_all(action='SELECT')
    return bmesh.from_edit_mesh(bpy.context.object.data)


def triangulated_grid_4x4():
    verts = [[x - 2, y - 2, (((x * 3 + y * 5) % 4) - 1.5) * 0.06]
             for y in range(5) for x in range(5)]
    faces = []
    for y in range(4):
        for x in range(4):
            a, b, d, c = y * 5 + x, y * 5 + x + 1, (y + 1) * 5 + x, (y + 1) * 5 + x + 1
            if (x + y) % 2:
                faces.extend([[a, b, d], [b, c, d]])
            else:
                faces.extend([[a, b, c], [a, c, d]])
    return custom(verts, faces)


def triangulated_uv_sphere():
    clear_scene(); bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=1)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.quads_convert_to_tris(quad_method='FIXED', ngon_method='BEAUTY')
    bpy.ops.mesh.select_all(action='SELECT')
    return bmesh.from_edit_mesh(bpy.context.object.data)


def triangulated_cylinder():
    clear_scene(); bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=1, depth=2, end_fill_type='NGON')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.quads_convert_to_tris(quad_method='FIXED', ngon_method='BEAUTY')
    bpy.ops.mesh.select_all(action='SELECT')
    return bmesh.from_edit_mesh(bpy.context.object.data)


def loose_mesh():
    # A supported quad, an isolated triangle face, a wire edge and an isolated vertex.
    return custom(
        [[-2,-1,0], [-1,-1,0], [-1,0,0], [-2,0,0],
         [1,-1,0], [2,-1,0], [1.5,0,0], [3,0,0], [4,0,0], [5,0,0]],
        [[0,1,2,3], [4,5,6]], edges=[(7,8)])


def select(mode, pick):
    bpy.ops.mesh.select_mode(type=mode); bpy.ops.mesh.select_all(action='DESELECT')
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    seq = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[mode]
    for element in seq:
        if pick(element): element.select_set(True)
    bm.select_flush_mode(); bmesh.update_edit_mesh(bpy.context.object.data)
    return bmesh.from_edit_mesh(bpy.context.object.data)


# One native Blender 5.3 edge buffer, recorded before running Limited Dissolve.
# Entries index the coordinate-sorted input edges. UV sphere construction varies
# allocation order between processes, so replay this capture for the tie test.
sphere_edge_order = (
    204, 200, 181, 224, 241, 269, 266, 237, 221, 202, 209, 207, 198, 247, 289, 310, 307, 286, 244,
    222, 238, 267, 279, 271, 242, 225, 265, 306, 329, 326, 302, 261, 288, 246, 243, 285, 308, 319,
    311, 277, 317, 334, 332, 315, 275, 260, 301, 325, 335, 328, 305, 263, 258, 299, 322, 320, 297,
    256, 257, 254, 296, 321, 331, 323, 298, 235, 282, 293, 291, 280, 233, 281, 292, 313, 294, 283,
    234, 232, 218, 229, 251, 248, 227, 216, 217, 228, 250, 273, 252, 230, 219, 173, 167, 161, 160,
    164, 170, 166, 163, 168, 174, 179, 177, 172, 132, 111, 95, 94, 108, 128, 150, 129, 109, 96,
    113, 134, 153, 86, 58, 39, 38, 54, 81, 40, 60, 85, 137, 135, 80, 55, 66, 30, 8, 7, 25, 62,
    114, 61, 24, 9, 29, 64, 116, 48, 18, 2, 1, 14, 44, 16, 46, 101, 98, 42, 12, 0, 72, 35, 21, 20,
    33, 70, 99, 43, 13, 3, 17, 47, 102, 91, 77, 51, 50, 74, 89, 71, 120, 118, 68, 34, 22, 36, 147,
    125, 105, 104, 122, 144, 140, 90, 76, 52, 78, 92, 142, 210, 159, 146, 149, 189, 205, 201, 197,
    191, 183, 215, 211, 212, 193, 185, 195, 187, 196, 188, 194, 186, 192, 184, 190, 182, 178, 176,
    154, 151, 138, 136, 117, 115, 103, 100, 121, 119, 143, 141, 158, 155, 156, 123, 107, 126, 203,
    206, 213, 208, 214, 199, 239, 278, 240, 223, 268, 270, 264, 245, 309, 304, 287, 318, 262, 327,
    316, 303, 333, 276, 314, 324, 259, 274, 330, 300, 290, 295, 236, 255, 312, 284, 226, 272, 231,
    249, 253, 220, 162, 175, 165, 169, 180, 171, 110, 112, 152, 130, 97, 133, 59, 131, 82, 41, 83,
    56, 63, 10, 57, 26, 27, 84, 28, 15, 6, 65, 45, 4, 31, 5, 49, 69, 11, 19, 73, 87, 32, 37, 67,
    23, 139, 75, 79, 88, 53, 93, 145, 106, 148, 157, 124, 127,
)


def replay_sphere():
    bm = triangulated_uv_sphere()
    verts = {v: i for i, v in enumerate(sorted(bm.verts, key=lambda v: tuple(v.co)))}
    edges = sorted(bm.edges, key=lambda e: tuple(sorted(verts[v] for v in e.verts)))
    assert sorted(sphere_edge_order) == list(range(len(edges)))
    order = {edges[index]: i for i, index in enumerate(sphere_edge_order)}
    bm.edges.sort(key=order.__getitem__)
    return bm


def run_case(name, setup, mode, picker, operator, params=None):
    bm = setup(); bm = select(mode, picker(bm))
    # Equal heap keys and the boundary pass depend on BMesh iteration order.
    before = snapshot(bm, native_order=operator == 'dissolve_limited')
    assert any(before['select'].values()), name + ': empty selection'
    result = getattr(bpy.ops.mesh, operator)(**(params or {}))
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    after = snapshot(bm)
    if setup == replay_sphere:
        # Check that replay still gives the original, unmodified primitive's result.
        bm = triangulated_uv_sphere()
        select(mode, picker(bm))
        bpy.ops.mesh.dissolve_limited(**params)
        assert snapshot(bmesh.from_edit_mesh(bpy.context.object.data)) == after
    print('CASE', name, result, len(before['verts']), '->', len(after['verts']),
          'verts;', len(before['faces']), '->', len(after['faces']), 'faces')
    json_params = {key: sorted(value) if isinstance(value, set) else value
                   for key, value in (params or {}).items()}
    return {"name": name, "selectMode": mode, "operator": 'mesh.' + operator,
            "params": json_params, "result": list(result), "before": before, "after": after}


cases = [
    run_case('tris-to-quads-default-square', lambda: triangulated_square(), 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads'),
    run_case('tris-to-quads-high-threshold-folded-square', lambda: triangulated_square(3.0), 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads',
             {'face_threshold': 1.4, 'shape_threshold': 1.4, 'uvs': False, 'vcols': False,
              'seam': False, 'sharp': False, 'materials': False}),
    run_case('tris-to-quads-mixed-diagonal-grid-default', triangulated_grid_4x4, 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads'),
    run_case('tris-to-quads-mixed-diagonal-grid-strict', triangulated_grid_4x4, 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads',
             {'face_threshold': 0.1, 'shape_threshold': 0.1}),
    run_case('tris-to-quads-uv-sphere-default', triangulated_uv_sphere, 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads'),
    run_case('tris-to-quads-uv-sphere-strict', triangulated_uv_sphere, 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads',
             {'face_threshold': 0.1, 'shape_threshold': 0.1}),
    run_case('tris-to-quads-cylinder-default', triangulated_cylinder, 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads'),
    run_case('tris-to-quads-cylinder-strict', triangulated_cylinder, 'FACE',
             lambda bm: lambda f: True, 'tris_convert_to_quads',
             {'face_threshold': 0.1, 'shape_threshold': 0.1}),
    run_case('dissolve-limited-default-subdivided-cube', lambda: subdivided_cube(1), 'FACE',
             lambda bm: lambda f: True, 'dissolve_limited', {'delimit': {'NORMAL'}}),
    run_case('dissolve-limited-wide-angle-grid', lambda: custom(
        [[-1,-1,0], [0,-1,0], [1,-1,0], [-1,0,0], [0,0,0.45], [1,0,0], [-1,1,0], [0,1,0], [1,1,0]],
        [[0,1,4,3], [1,2,5,4], [3,4,7,6], [4,5,8,7]]), 'FACE',
             lambda bm: lambda f: True, 'dissolve_limited',
             {'angle_limit': 0.9, 'use_dissolve_boundaries': False, 'delimit': {'NORMAL'}}),
    run_case('dissolve-limited-triangulated-uv-sphere-5-degrees', replay_sphere, 'FACE',
             lambda bm: lambda f: True, 'dissolve_limited',
             {'angle_limit': math.radians(5), 'use_dissolve_boundaries': False, 'delimit': {'NORMAL'}}),
    run_case('dissolve-limited-boundary-warped-grid', lambda: custom(
        [[-1,-1,0], [0,-1,0], [1,-1,0], [-1,0,0], [0,0,0.45], [1,0,0], [-1,1,0], [0,1,0], [1,1,0]],
        [[0,1,4,3], [1,2,5,4], [3,4,7,6], [4,5,8,7]]), 'FACE',
             lambda bm: lambda f: True, 'dissolve_limited',
             {'angle_limit': 0.9, 'use_dissolve_boundaries': True, 'delimit': {'NORMAL'}}),
    run_case('dissolve-limited-equal-angle-fan', lambda: custom(
        [(0,0,1),(1,0,0),(0,1,0),(-1,0,0),(0,-1,0)],
        [(0,1,2),(0,2,3),(0,3,4),(0,4,1)]), 'FACE',
        lambda bm: lambda f: True, 'dissolve_limited', {'angle_limit': 1.3}),
    *[run_case('dissolve-limited-warped-strip-boundary-' + str(boundary).lower(),
               lambda: custom([(0,0,0),(1,0,0),(2,0,0),(0,1,0),(1,1,.25),(2,1,0)],
                              [(0,1,4,3),(1,2,5,4)]), 'FACE',
               lambda bm: lambda f: True, 'dissolve_limited',
               {'angle_limit': .3, 'use_dissolve_boundaries': boundary})
      for boundary in (False, True)],
    run_case('quads-to-tris-default-quad', lambda: custom(
        [[-1,-1,0], [1,-1,0.2], [1,1,0], [-1,1,-0.1]], [[0,1,2,3]]), 'FACE',
             lambda bm: lambda f: True, 'quads_convert_to_tris'),
    run_case('quads-to-tris-fixed-quad-and-ngon', lambda: custom(
        [[-1,-1,0], [1,-1,0.2], [2,0,0.1], [1,1,0], [-1,1,-0.1], [-2,0,0.2]],
        [[0,1,2,3], [0,3,4,5]]), 'FACE', lambda bm: lambda f: True,
             'quads_convert_to_tris', {'quad_method': 'FIXED', 'ngon_method': 'CLIP'}),
    run_case('unsubdivide-iteration-1', quad_grid, 'FACE',
             lambda bm: lambda f: True, 'unsubdivide', {'iterations': 1}),
    run_case('unsubdivide-iteration-1-twice-subdivided-grid', subdivided_grid_twice, 'FACE',
             lambda bm: lambda f: True, 'unsubdivide', {'iterations': 1}),
    run_case('unsubdivide-iteration-2-twice-subdivided-grid', subdivided_grid_twice, 'FACE',
             lambda bm: lambda f: True, 'unsubdivide', {'iterations': 2}),
    run_case('unsubdivide-iteration-1-subdivided-cube', subdivided_cube_twice, 'FACE',
             lambda bm: lambda f: True, 'unsubdivide', {'iterations': 1}),
    run_case('unsubdivide-iteration-2-subdivided-cube', subdivided_cube_twice, 'FACE',
             lambda bm: lambda f: True, 'unsubdivide', {'iterations': 2}),
    run_case('edge-rotate-clockwise', lambda: custom(
        [[-1,0,0], [1,0,0], [0,1,0], [0,-1,0]], [[0,1,2], [1,0,3]]), 'EDGE',
             lambda bm: lambda e: all(abs(v.co.y) < 1e-6 for v in e.verts), 'edge_rotate',
             {'use_ccw': False}),
    run_case('edge-rotate-counterclockwise', lambda: custom(
        [[-1,0,0], [1,0,0], [0,1,0], [0,-1,0]], [[0,1,2], [1,0,3]]), 'EDGE',
             lambda bm: lambda e: all(abs(v.co.y) < 1e-6 for v in e.verts), 'edge_rotate',
             {'use_ccw': True}),
    run_case('edge-rotate-quads-clockwise', lambda: custom(
        [[-2,-1,0], [0,-1,0], [0,1,0], [-2,1,0], [2,-1,0], [2,1,0]],
        [[0,1,2,3], [1,4,5,2]]), 'EDGE',
             lambda bm: lambda e: all(abs(v.co.x) < 1e-6 for v in e.verts), 'edge_rotate',
             {'use_ccw': False}),
    run_case('edge-rotate-quads-counterclockwise', lambda: custom(
        [[-2,-1,0], [0,-1,0], [0,1,0], [-2,1,0], [2,-1,0], [2,1,0]],
        [[0,1,2,3], [1,4,5,2]]), 'EDGE',
             lambda bm: lambda e: all(abs(v.co.x) < 1e-6 for v in e.verts), 'edge_rotate',
             {'use_ccw': True}),
    run_case('edge-rotate-quad-ngon-clockwise', lambda: custom(
        [[-2,-1,0], [0,-1,0], [0,1,0], [-2,1,0], [2,-1,0], [3,0,0], [2,1,0], [1.5,0.5,0]],
        [[0,1,2,3], [1,4,5,6,7,2]]), 'EDGE',
             lambda bm: lambda e: all(abs(v.co.x) < 1e-6 for v in e.verts), 'edge_rotate',
             {'use_ccw': False}),
    run_case('edge-rotate-quad-ngon-counterclockwise', lambda: custom(
        [[-2,-1,0], [0,-1,0], [0,1,0], [-2,1,0], [2,-1,0], [3,0,0], [2,1,0], [1.5,0.5,0]],
        [[0,1,2,3], [1,4,5,6,7,2]]), 'EDGE',
             lambda bm: lambda e: all(abs(v.co.x) < 1e-6 for v in e.verts), 'edge_rotate',
             {'use_ccw': True}),
    run_case('delete-loose-verts-only', loose_mesh, 'VERT', lambda bm: lambda v: True,
             'delete_loose', {'use_verts': True, 'use_edges': False, 'use_faces': False}),
    run_case('delete-loose-edges-only', loose_mesh, 'VERT', lambda bm: lambda v: True,
             'delete_loose', {'use_verts': False, 'use_edges': True, 'use_faces': False}),
    run_case('delete-loose-faces-only', loose_mesh, 'VERT', lambda bm: lambda v: True,
             'delete_loose', {'use_verts': False, 'use_edges': False, 'use_faces': True}),
]

out = {"blender": bpy.app.version_string,
       "note": "Direct Blender 5.3 edit-mode snapshots. Coordinates use Python's full float representation; no rounding is applied.",
       "cases": cases}
path = os.path.join(os.path.dirname(__file__), 'ops-cleanup-blender.json')
with open(path, 'w', encoding='utf-8', newline='\n') as handle:
    json.dump(out, handle, indent=1, ensure_ascii=False)
    handle.write('\n')
print('WROTE', path)
