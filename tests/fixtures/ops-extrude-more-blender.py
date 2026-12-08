# Blender 5.3 ground truth for the remaining extrusion and normal transforms.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/ops-extrude-more-blender.py
import bpy, bmesh, json, os


def snapshot(bm):
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    verts = [[float(c) for c in v.co] for v in bm.verts]
    vert_order = sorted(range(len(verts)), key=lambda index: tuple(verts[index]))
    vert_map = {old: new for new, old in enumerate(vert_order)}

    edges = [tuple(sorted(vert_map[v.index] for v in edge.verts)) for edge in bm.edges]
    edge_order = sorted(range(len(edges)), key=lambda index: edges[index])
    edge_map = {old: new for new, old in enumerate(edge_order)}

    def rotate_cycle(cycle):
        start = cycle.index(min(cycle))
        return tuple(cycle[start:] + cycle[:start])

    faces = [rotate_cycle([vert_map[v.index] for v in face.verts]) for face in bm.faces]
    face_order = sorted(range(len(faces)), key=lambda index: faces[index])
    face_map = {old: new for new, old in enumerate(face_order)}
    return {
        "verts": [verts[index] for index in vert_order],
        "edges": [list(edges[index]) for index in edge_order],
        "faces": [list(faces[index]) for index in face_order],
        "select": {
            "verts": sorted(vert_map[v.index] for v in bm.verts if v.select),
            "edges": sorted(edge_map[e.index] for e in bm.edges if e.select),
            "faces": sorted(face_map[f.index] for f in bm.faces if f.select),
        },
    }


def fresh(primitive, warped=False):
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    if primitive == 'cube':
        bpy.ops.mesh.primitive_cube_add(size=2)
    elif primitive == 'grid':
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=5, y_subdivisions=5, size=2)
    elif primitive == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
    elif primitive == 'cylinder':
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=1, depth=2, end_fill_type='NGON')
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    if warped:
        for vert in bm.verts:
            x, y, _ = vert.co
            vert.co.z = 0.18 * x * x + 0.11 * x * y - 0.07 * y * y
        bm.normal_update()
        bmesh.update_edit_mesh(bpy.context.object.data)
        bm = bmesh.from_edit_mesh(bpy.context.object.data)
    return bm


def select(bm, mode, predicate):
    bpy.ops.mesh.select_mode(type=mode)
    bpy.ops.mesh.select_all(action='DESELECT')
    values = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[mode]
    for element in values:
        if mode == 'VERT':
            center = element.co
        elif mode == 'EDGE':
            center = (element.verts[0].co + element.verts[1].co) * 0.5
        else:
            center = element.calc_center_median()
        if predicate(center):
            element.select_set(True)
    bm.select_flush_mode()
    bmesh.update_edit_mesh(bpy.context.object.data)


near = lambda a, b, eps=1e-5: abs(a - b) < eps
CASES = [
    ("extrude-edges-cube-edge", 'cube', False, 'EDGE', lambda c: near(c.x, 0) and near(c.y, -1) and near(c.z, 1),
     'mesh.extrude_edges_move', {'TRANSFORM_OT_translate': {'value': [0.13, -0.07, 0.31]}}),
    ("extrude-edges-grid-interior", 'grid', False, 'EDGE', lambda c: near(c.x, 0.2) and near(c.y, -0.8),
     'mesh.extrude_edges_move', {'TRANSFORM_OT_translate': {'value': [-0.08, 0.12, 0.2]}}),
    ("extrude-vertices-cube-pair", 'cube', False, 'VERT', lambda c: near(c.z, 1) and near(c.y, 1),
     'mesh.extrude_vertices_move', {'TRANSFORM_OT_translate': {'value': [0.1, -0.2, 0.35]}}),
    ("extrude-vertices-sphere-patch", 'sphere', False, 'VERT', lambda c: c.x > 0.55 and c.z > 0.3,
     'mesh.extrude_vertices_move', {'TRANSFORM_OT_translate': {'value': [-0.15, 0.04, 0.22]}}),
    ("extrude-faces-individual-cube-corner", 'cube', False, 'FACE', lambda c: near(c.z, 1) or near(c.x, 1),
     'mesh.extrude_faces_move', {'TRANSFORM_OT_shrink_fatten': {'value': 0.28, 'use_even_offset': False}}),
    ("extrude-faces-individual-sphere-patch", 'sphere', False, 'FACE', lambda c: c.z > 0.55 and c.x > 0,
     'mesh.extrude_faces_move', {'TRANSFORM_OT_shrink_fatten': {'value': 0.19, 'use_even_offset': False}}),
    ("extrude-region-cube-top", 'cube', False, 'FACE', lambda c: c.z > 0.99,
     'mesh.extrude_region_shrink_fatten', {'TRANSFORM_OT_shrink_fatten': {'value': 0.32}}),
    ("extrude-region-warped-grid-even", 'grid', True, 'FACE', lambda c: abs(c.x) < 0.41 and abs(c.y) < 0.41,
     'mesh.extrude_region_shrink_fatten', {'TRANSFORM_OT_shrink_fatten': {'value': 0.24, 'use_even_offset': True}}),
    ("extrude-region-warped-grid-default", 'grid', True, 'FACE', lambda c: abs(c.x) < 0.41 and abs(c.y) < 0.41,
     'mesh.extrude_region_shrink_fatten', {'TRANSFORM_OT_shrink_fatten': {'value': 0.24}}),
    ("extrude-region-sphere-patch", 'sphere', False, 'FACE', lambda c: c.z > 0.55 and c.x > 0,
     'mesh.extrude_region_shrink_fatten', {'TRANSFORM_OT_shrink_fatten': {'value': 0.16, 'use_even_offset': True}}),
    ("shrink-fatten-warped-grid-normal", 'grid', True, 'VERT', lambda c: abs(c.x) < 0.51 and abs(c.y) < 0.51,
     'transform.shrink_fatten', {'value': 0.21, 'use_even_offset': False}),
    ("shrink-fatten-warped-grid-even", 'grid', True, 'VERT', lambda c: abs(c.x) < 0.51 and abs(c.y) < 0.51,
     'transform.shrink_fatten', {'value': 0.21, 'use_even_offset': True}),
    ("shrink-fatten-cylinder-rim-even", 'cylinder', False, 'VERT', lambda c: near(c.z, 1) and c.x > 0,
     'transform.shrink_fatten', {'value': -0.17, 'use_even_offset': True}),
    ("to-sphere-cube-top-blend", 'cube', False, 'VERT', lambda c: near(c.y, -1) and (near(c.x, -1) or near(c.z, 1)),
     'transform.tosphere', {'value': 0.65}),
    ("to-sphere-warped-grid-full", 'grid', True, 'VERT', lambda c: c.x > -0.61 and c.x < 0.21 and abs(c.y) <= 0.6,
     'transform.tosphere', {'value': 1.0}),
]

out = {"blender": bpy.app.version_string,
       "note": "Local coordinates; operator defaults unless a parameter is listed. Coordinates retain Blender float precision.",
       "cases": []}
for name, primitive, warped, mode, predicate, operator, params in CASES:
    bm = fresh(primitive, warped)
    select(bm, mode, predicate)
    before = snapshot(bm)
    assert any(before['select'].values()), name + ': empty selection'
    module, function = operator.split('.')
    kwargs = {}
    if module == 'mesh':
        for key, value in params.items():
            kwargs[key] = {k: tuple(v) if isinstance(v, list) else v for k, v in value.items()}
    else:
        kwargs = params
    result = getattr(getattr(bpy.ops, module), function)(**kwargs)
    after = snapshot(bmesh.from_edit_mesh(bpy.context.object.data))
    out['cases'].append({"name": name, "primitive": primitive, "warped": warped,
                         "selectMode": mode, "operator": operator, "params": params,
                         "result": list(result), "before": before, "after": after})
    print("CASE", name, result, len(before['verts']), len(before['faces']),
          "->", len(after['verts']), len(after['faces']))

path = os.path.join(os.path.dirname(__file__), 'ops-extrude-more-blender.json')
with open(path, 'w', encoding='utf-8', newline='\n') as handle:
    json.dump(out, handle, indent=1, ensure_ascii=False)
    handle.write('\n')
