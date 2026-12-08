# Blender 5.3 ground truth for Subdivide, Dissolve and Delete.
# Run: Blender --background --factory-startup --python tests/fixtures/topology-ops-blender.py
import bpy, bmesh, json, os

def snapshot(bm):
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    return {
        "verts": [[round(c, 6) for c in v.co] for v in bm.verts],
        "edges": [[e.verts[0].index, e.verts[1].index] for e in bm.edges],
        "faces": [[v.index for v in f.verts] for f in bm.faces],
        "select": {
            "verts": [v.index for v in bm.verts if v.select],
            "edges": [e.index for e in bm.edges if e.select],
            "faces": [f.index for f in bm.faces if f.select],
        },
    }

def fresh(prim):
    bpy.ops.object.mode_set(mode='OBJECT') if bpy.context.object and bpy.context.object.mode != 'OBJECT' else None
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    if prim == 'cube': bpy.ops.mesh.primitive_cube_add(size=2)
    elif prim == 'grid': bpy.ops.mesh.primitive_grid_add(x_subdivisions=4, y_subdivisions=4, size=2)
    elif prim == 'cube_sub':
        bpy.ops.mesh.primitive_cube_add(size=2); bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.subdivide(number_cuts=1)
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.mode_set(mode='EDIT')
    return bmesh.from_edit_mesh(bpy.context.object.data)

def select(bm, mode, pick):
    bpy.ops.mesh.select_mode(type=mode)
    bpy.ops.mesh.select_all(action='DESELECT')
    bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    seq = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[mode]
    for el in seq:
        if pick(el): el.select_set(True)
    bm.select_flush_mode(); bmesh.update_edit_mesh(bpy.context.object.data)

def centre(el):
    if hasattr(el, 'co'): return el.co
    if hasattr(el, 'calc_center_median'): return el.calc_center_median()
    return (el.verts[0].co + el.verts[1].co) / 2

near = lambda p, q, tol=1e-4: all(abs(a - b) < tol for a, b in zip(p, q))
CASES = [
    # name, primitive, select mode, picker (by element centre), operator, kwargs
    ("subdivide-cube-all-1", 'cube', 'FACE', lambda c: True, 'subdivide', dict(number_cuts=1)),
    ("subdivide-cube-all-2", 'cube', 'FACE', lambda c: True, 'subdivide', dict(number_cuts=2)),
    ("subdivide-cube-top-1", 'cube', 'FACE', lambda c: c.z > 0.99, 'subdivide', dict(number_cuts=1)),
    ("subdivide-cube-top-3", 'cube', 'FACE', lambda c: c.z > 0.99, 'subdivide', dict(number_cuts=3)),
    ("subdivide-grid-edge-1", 'grid', 'EDGE', lambda c: near(c, (0, 0, 0)) is False and abs(c.x) < 1e-4 and 0 < c.y < 0.5, 'subdivide', dict(number_cuts=1)),
    ("subdivide-grid-two-faces-1", 'grid', 'FACE', lambda c: 0 < c.y < 0.5 and -0.5 < c.x < 0.5, 'subdivide', dict(number_cuts=1)),
    ("dissolve-faces-grid-centre", 'grid', 'FACE', lambda c: abs(c.x) < 0.5 and abs(c.y) < 0.5, 'dissolve_faces', {}),
    ("dissolve-edges-grid-cross", 'grid', 'EDGE', lambda c: (abs(c.x) < 1e-4 or abs(c.y) < 1e-4) and abs(c.x) < 0.5 and abs(c.y) < 0.5, 'dissolve_edges', {}),
    ("dissolve-verts-cube-face-centre", 'cube_sub', 'VERT', lambda c: near(c, (0, 0, 1)), 'dissolve_verts', {}),
    ("dissolve-verts-cube-edge-mid", 'cube_sub', 'VERT', lambda c: near(c, (1, 0, 1)), 'dissolve_verts', {}),
    ("delete-vert-cube", 'cube', 'VERT', lambda c: near(c, (1, 1, 1)), 'delete', dict(type='VERT')),
    ("delete-edge-cube", 'cube', 'EDGE', lambda c: near(c, (1, 0, 1)), 'delete', dict(type='EDGE')),
    ("delete-face-cube-top", 'cube', 'FACE', lambda c: c.z > 0.99, 'delete', dict(type='FACE')),
    ("delete-only-faces-cube-top", 'cube', 'FACE', lambda c: c.z > 0.99, 'delete', dict(type='ONLY_FACE')),
    ("delete-edges-faces-cube-top", 'cube', 'FACE', lambda c: c.z > 0.99, 'delete', dict(type='EDGE_FACE')),
]
out = {"blender": bpy.app.version_string, "note": "Object at origin, no transform: local == world. Operator defaults unless listed.", "cases": []}
for name, prim, mode, pick, op, kw in CASES:
    bm = fresh(prim)
    select(bm, mode, lambda el: pick(centre(el)))
    before = snapshot(bm)
    assert any(before["select"].values()), name + ": empty selection"
    getattr(bpy.ops.mesh, op)(**kw)
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    out["cases"].append({"name": name, "selectMode": mode, "operator": "mesh." + op, "params": kw, "before": before, "after": snapshot(bm)})
    print("CASE", name, len(before["verts"]), "->", len(out["cases"][-1]["after"]["verts"]), "verts", len(out["cases"][-1]["after"]["faces"]), "faces")
json.dump(out, open(os.path.join(os.path.dirname(__file__), "topology-ops-blender.json"), "w"), indent=1)
