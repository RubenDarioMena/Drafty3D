# Blender 5.3 ground truth for Make Edge/Face (F), Fill (Alt+F) and Grid Fill.
# Run: Blender --background --factory-startup --python tests/fixtures/fill-ops-blender.py
import bpy, bmesh, json, os

def snapshot(bm):
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    return {"verts": [[round(c, 6) for c in v.co] for v in bm.verts],
            "edges": [[e.verts[0].index, e.verts[1].index] for e in bm.edges],
            "faces": [[v.index for v in f.verts] for f in bm.faces],
            "select": {"verts": [v.index for v in bm.verts if v.select], "edges": [e.index for e in bm.edges if e.select],
                       "faces": [f.index for f in bm.faces if f.select]}}

def fresh(prim):
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    if prim.startswith('cube'): bpy.ops.mesh.primitive_cube_add(size=2)
    elif prim == 'grid': bpy.ops.mesh.primitive_grid_add(x_subdivisions=5, y_subdivisions=5, size=2)
    elif prim == 'cylinder': bpy.ops.mesh.primitive_cylinder_add(vertices=12, end_fill_type='NOTHING')
    elif prim == 'circle': bpy.ops.mesh.primitive_circle_add(vertices=8)
    bpy.ops.object.mode_set(mode='EDIT'); bm = bmesh.from_edit_mesh(bpy.context.object.data)
    if prim == 'cube_open':      # delete top face
        bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT')
        for f in bm.faces: f.select_set(f.calc_center_median().z > 0.99)
        bpy.ops.mesh.delete(type='ONLY_FACE')
    if prim == 'cube_sub_open':  # subdivide twice, delete the 3x3 top
        bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.subdivide(number_cuts=2)
        bm = bmesh.from_edit_mesh(bpy.context.object.data)
        bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT')
        for f in bm.faces: f.select_set(f.calc_center_median().z > 0.99)
        bpy.ops.mesh.delete(type='FACE')
    if prim == 'grid':           # delete the central 2x2... keep a 4x4 vertex hole
        bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT')
        for f in bm.faces:
            c = f.calc_center_median(); f.select_set(abs(c.x) < 0.5 and abs(c.y) < 0.5)
        bpy.ops.mesh.delete(type='FACE')
    return bmesh.from_edit_mesh(bpy.context.object.data)

def select(bm, mode, pick):
    bpy.ops.mesh.select_mode(type=mode); bpy.ops.mesh.select_all(action='DESELECT')
    seq = {'VERT': bm.verts, 'EDGE': bm.edges}[mode]
    for el in seq:
        c = el.co if mode == 'VERT' else (el.verts[0].co + el.verts[1].co) / 2
        if pick(c): el.select_set(True)
    bm.select_flush_mode(); bmesh.update_edit_mesh(bpy.context.object.data)

top = lambda c: c.z > 0.99
CASES = [
    ("make-face-cube-open-top", 'cube_open', 'EDGE', top, 'edge_face_add', {}),
    ("make-edge-two-verts", 'cube', 'VERT', lambda c: c.z > 0.99 and ((c.x > 0 and c.y > 0) or (c.x < 0 and c.y < 0)), 'edge_face_add', {}),
    ("make-face-three-verts", 'cube_open', 'VERT', lambda c: c.z > 0.99 and not (c.x < 0 and c.y < 0), 'edge_face_add', {}),
    ("make-face-circle", 'circle', 'VERT', lambda c: True, 'edge_face_add', {}),
    ("fill-cube-open-top", 'cube_open', 'EDGE', top, 'fill', dict(use_beauty=True)),
    ("fill-circle", 'circle', 'EDGE', lambda c: True, 'fill', dict(use_beauty=True)),
    ("fill-cylinder-cap", 'cylinder', 'EDGE', top, 'fill', dict(use_beauty=True)),
    ("grid-fill-cube-sub-top", 'cube_sub_open', 'EDGE', top, 'fill_grid', dict(span=3, offset=0)),
    ("grid-fill-cylinder-cap", 'cylinder', 'EDGE', top, 'fill_grid', dict(span=3, offset=0)),
    ("grid-fill-cylinder-cap-offset", 'cylinder', 'EDGE', top, 'fill_grid', dict(span=2, offset=1)),
    ("grid-fill-grid-hole", 'grid', 'EDGE', lambda c: abs(c.x) < 0.61 and abs(c.y) < 0.61 and (abs(abs(c.x) - 0.6) < 0.01 or abs(abs(c.y) - 0.6) < 0.01), 'fill_grid', dict(span=3, offset=0)),
]
out = {"blender": bpy.app.version_string, "note": "local == world. Operator defaults unless listed.", "cases": []}
for name, prim, mode, pick, op, kw in CASES:
    bm = fresh(prim); select(bm, mode, pick)
    before = snapshot(bm)
    assert any(before["select"].values()), name + ": empty selection"
    res = getattr(bpy.ops.mesh, op)(**kw)
    after = snapshot(bmesh.from_edit_mesh(bpy.context.object.data))
    out["cases"].append({"name": name, "selectMode": mode, "operator": "mesh." + op, "params": kw, "result": list(res), "before": before, "after": after})
    print("CASE", name, res, len(before["verts"]), len(before["faces"]), "->", len(after["verts"]), len(after["faces"]))
json.dump(out, open(os.path.join(os.path.dirname(__file__), "fill-ops-blender.json"), "w"), indent=1)
