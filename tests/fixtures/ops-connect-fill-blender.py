# Blender 5.3 ground truth for mesh connect, fill, subdivide and repair operators.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/ops-connect-fill-blender.py
import bpy, bmesh, json, math, os


def snapshot(bm):
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    ordered_verts = sorted(bm.verts, key=lambda v: tuple(float(c) for c in v.co))
    vertex_index = {v: i for i, v in enumerate(ordered_verts)}
    edge_entries = sorted((tuple(sorted(vertex_index[v] for v in e.verts)), e) for e in bm.edges)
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


def grid(nx=4, ny=4, warp=None):
    verts = []
    for y in range(ny + 1):
        for x in range(nx + 1):
            z = warp(x, y) if warp else 0.0
            verts.append([2 * x / nx - 1, 2 * y / ny - 1, z])
    faces = []
    for y in range(ny):
        for x in range(nx):
            a = y * (nx + 1) + x
            faces.append([a, a + 1, a + nx + 2, a + nx + 1])
    return custom(verts, faces)


def select(mode, predicate, ordered=None):
    bpy.ops.mesh.select_mode(type=mode)
    bpy.ops.mesh.select_all(action='DESELECT')
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    seq = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[mode]
    picked = [element for element in seq if predicate(element)]
    if ordered is not None:
        # The order key is explicitly supplied by predicate callers below.
        picked.sort(key=ordered)
    for element in picked:
        element.select_set(True)
    bm.select_flush_mode()
    if mode == 'VERT' and ordered is not None:
        bm.select_history.clear()
        for element in picked:
            bm.select_history.add(element)
    bmesh.update_edit_mesh(bpy.context.object.data)
    return bmesh.from_edit_mesh(bpy.context.object.data)


def by_coords(*points):
    wanted = [tuple(point) for point in points]
    return lambda v: any(all(abs(float(v.co[i]) - p[i]) < 1e-5 for i in range(3)) for p in wanted)


def hole_walls():
    verts, faces, top_edges = [], [], []
    for center_x, count, radius in [(-2.0, 4, 0.8), (2.0, 6, 0.9)]:
        start = len(verts)
        for z in [0.0, 1.0]:
            for i in range(count):
                angle = 2 * math.pi * i / count
                verts.append([center_x + radius * math.cos(angle), radius * math.sin(angle), z])
        for i in range(count):
            nxt = (i + 1) % count
            faces.append([start + i, start + count + i, start + count + nxt, start + nxt])
            top_edges.append((start + count + i, start + count + nxt))
    bm = custom(verts, faces)
    select('EDGE', lambda e: any(set(v.index for v in e.verts) == set(edge) for edge in top_edges))
    return bm


def subdiv_grid():
    bm = grid(4, 4)
    # A partial 2x2 face patch, leaving the outer ring untouched.
    return select('FACE', lambda f: abs(f.calc_center_median().x) < 0.51 and abs(f.calc_center_median().y) < 0.51)


def subdiv_edges():
    bm = grid(4, 4)
    # All internal grid edges exercise the four quad-corner routing choices.
    return select('EDGE', lambda e: abs((e.verts[0].co.x + e.verts[1].co.x) * 0.5) < 0.99 and
                  abs((e.verts[0].co.y + e.verts[1].co.y) * 0.5) < 0.99)


def uv_sphere():
    clear_scene(); bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT')
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    selected = max((face for face in bm.faces if len(face.verts) == 4),
                   key=lambda face: sum(face.calc_center_median()))
    selected.select_set(True); bm.select_flush_mode()
    bmesh.update_edit_mesh(bpy.context.object.data)
    return bmesh.from_edit_mesh(bpy.context.object.data)


def smooth_sphere_edge():
    clear_scene(); bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
    bpy.ops.object.mode_set(mode='EDIT')
    # The selected pole-to-ring edge has endpoint normals approximately
    # (0, 0, 1) and (0, 0.54517025, 0.83832538) in Blender 5.3.
    start, end = (0.0, 0.0, 1.0), (0.0, 0.5, 0.8660253882408142)
    return select('EDGE', lambda edge: any(all(abs(float(v.co[i]) - start[i]) < 1e-5 for i in range(3))
                                             for v in edge.verts) and
                          any(all(abs(float(v.co[i]) - end[i]) < 1e-5 for i in range(3))
                              for v in edge.verts))


def path_grid():
    bm = grid(2, 2)
    coords = [(-1, -1, 0), (0, 0, 0), (1, -1, 0), (1, 1, 0)]
    return select('VERT', by_coords(*coords), ordered=lambda v: coords.index(tuple(float(c) for c in v.co)))


def path_grid_other_order():
    bm = path_grid()
    bm.select_history.clear()
    lookup = {tuple(float(c) for c in v.co): v for v in bm.verts}
    for point in [(-1, -1, 0), (1, -1, 0), (0, 0, 0), (1, 1, 0)]:
        bm.select_history.add(lookup[point])
    bmesh.update_edit_mesh(bpy.context.object.data)
    return bmesh.from_edit_mesh(bpy.context.object.data)


def connect_pair():
    bm = grid(1, 1)
    return select('VERT', by_coords((-1, -1, 0), (1, 1, 0)))


def collapse_grid():
    bm = grid(2, 1)
    return select('EDGE', lambda e: all(abs(v.co.x) < 1e-5 for v in e.verts))


def beautify_fan():
    outer = [[-1.2, -0.8, 0], [-0.2, -1.1, 0], [0.9, -0.8, 0], [1.2, 0.3, 0], [0.4, 1.1, 0], [-0.8, 0.8, 0]]
    verts = outer + [[0.5, 0.2, 0]]
    center = len(outer)
    faces = [[center, i, (i + 1) % len(outer)] for i in range(len(outer))]
    bm = custom(verts, faces)
    return select('FACE', lambda f: True)


def degenerate():
    custom([[0, 0, 0], [0.00005, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
           [[0, 1, 2, 3, 4]])
    return select('VERT', by_coords((0, 0, 0), (0.00005, 0, 0)))


def planar_grid():
    bm = grid(2, 2, lambda x, y: ((x * 7 + y * 3) % 5) * 0.11)
    return select('FACE', lambda f: True)


def planar_patch():
    verts = [(-1, -1, 0.0), (0, -1, 0.3), (1, -1, -0.1),
             (-1, 1, 0.2), (0, 1, -0.2), (1, 1, 0.4)]
    custom(verts, [(0, 1, 4, 3), (1, 2, 5, 4)])
    return select('FACE', lambda f: True)


def offset_grid():
    bm = grid(3, 3)
    # Select the interior vertical edge loop.
    return select('EDGE', lambda e: all(abs(float(v.co.x) + 1 / 3) < 1e-5 for v in e.verts))


def run_case(name, setup, mode, operator, params=None, call=None):
    bm = setup()
    before = snapshot(bm)
    assert any(before['select'].values()), name + ': empty selection'
    result = call(params or {}) if call else getattr(bpy.ops.mesh, operator)(**(params or {}))
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    after = snapshot(bm)
    print('CASE', name, result, len(before['verts']), '->', len(after['verts']),
          'verts;', len(before['faces']), '->', len(after['faces']), 'faces')
    return {"name": name, "selectMode": mode, "operator": 'mesh.' + operator,
            "params": params or {}, "result": list(result), "before": before, "after": after}


cases = []
for mode in ['INNERVERT', 'PATH', 'STRAIGHT_CUT', 'FAN']:
    cases.append(run_case('subdivide-partial-grid-' + mode.lower(), subdiv_edges, 'EDGE', 'subdivide',
                          {'number_cuts': 2, 'smoothness': 0.0, 'ngon': True, 'quadcorner': mode}))
for mode in ['INNERVERT', 'PATH', 'STRAIGHT_CUT', 'FAN']:
    cases.append(run_case('subdivide-partial-face-grid-' + mode.lower(), subdiv_grid, 'FACE', 'subdivide',
                          {'number_cuts': 2, 'smoothness': 0.0, 'ngon': True, 'quadcorner': mode}))
cases.append(run_case('subdivide-partial-face-grid-straight', subdiv_grid, 'FACE', 'subdivide',
                      {'number_cuts': 2, 'smoothness': 0.0, 'ngon': False, 'quadcorner': 'STRAIGHT_CUT'}))
cases.append(run_case('subdivide-smooth-uv-sphere', uv_sphere, 'FACE', 'subdivide',
                      {'number_cuts': 1, 'smoothness': 0.5, 'ngon': True, 'quadcorner': 'STRAIGHT_CUT'}))
for label, smoothness in [('zero', 0.0), ('quarter', 0.25), ('half', 0.5), ('one', 1.0)]:
    cases.append(run_case('subdivide-smooth-edge-' + label, smooth_sphere_edge, 'EDGE', 'subdivide',
                          {'number_cuts': 1, 'smoothness': smoothness, 'ngon': True,
                           'quadcorner': 'STRAIGHT_CUT'}))
cases.append(run_case('vert-connect-path-three-face-order', path_grid, 'VERT', 'vert_connect_path'))
cases[-1]['selectionOrder'] = [0, 4, 6, 8]
cases.append(run_case('vert-connect-path-other-order', path_grid_other_order, 'VERT', 'vert_connect_path'))
cases[-1]['selectionOrder'] = [0, 6, 4, 8]
cases.append(run_case('vert-connect-pair-on-quad', connect_pair, 'VERT', 'vert_connect'))
cases.append(run_case('edge-collapse-selected-grid-edge', collapse_grid, 'EDGE', 'edge_collapse'))
cases.append(run_case('fill-holes-unlimited-four-and-six', hole_walls, 'EDGE', 'fill_holes', {'sides': 0}))
cases.append(run_case('fill-holes-sides-four', hole_walls, 'EDGE', 'fill_holes', {'sides': 4}))
cases.append(run_case('beautify-fill-default-fan-ngon', beautify_fan, 'FACE', 'beautify_fill'))
cases.append(run_case('dissolve-degenerate-default-threshold', degenerate, 'VERT', 'dissolve_degenerate'))
cases.append(run_case('face-make-planar-warped-grid', planar_grid, 'FACE', 'face_make_planar', {'factor': 1.0, 'repeat': 1}))
for repeat in [1, 2, 3]:
    cases.append(run_case('face-make-planar-warped-patch-repeat-' + str(repeat), planar_patch, 'FACE',
                          'face_make_planar', {'factor': 0.5, 'repeat': repeat}))
for cap in [False, True]:
    args = {'MESH_OT_offset_edge_loops': {'use_cap_endpoint': cap},
            'TRANSFORM_OT_edge_slide': {'value': 0.25}}
    cases.append(run_case('offset-edge-loops-slide-cap-' + str(cap).lower(), offset_grid, 'EDGE',
                          'offset_edge_loops_slide', {'use_cap_endpoint': cap, 'factor': 0.25},
                          call=lambda unused, args=args: bpy.ops.mesh.offset_edge_loops_slide(
                              MESH_OT_offset_edge_loops={'use_cap_endpoint': args['MESH_OT_offset_edge_loops']['use_cap_endpoint']},
                              TRANSFORM_OT_edge_slide=args['TRANSFORM_OT_edge_slide'])))

out = {"blender": bpy.app.version_string,
       "note": "Direct Blender 5.3 edit-mode snapshots. Coordinates use Python full float representation; no rounding is applied.",
       "cases": cases}
path = os.path.join(os.path.dirname(__file__), 'ops-connect-fill-blender.json')
with open(path, 'w', encoding='utf-8', newline='\n') as handle:
    json.dump(out, handle, indent=1, ensure_ascii=False)
    handle.write('\n')
print('WROTE', path)
