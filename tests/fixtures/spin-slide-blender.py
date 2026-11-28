# Blender 5.3 ground truth for Spin, Edge Slide and Vertex Slide.
# Run: Blender --background --factory-startup --python tests/fixtures/spin-slide-blender.py
import bpy, bmesh, json, os, math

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
    if prim == 'profile':   # an open L-shaped profile in the XZ plane, offset from the Z axis
        me = bpy.data.meshes.new('Profile'); me.from_pydata([(1, 0, 0), (1.5, 0, 0), (1.5, 0, 0.5), (1.2, 0, 1)], [(0, 1), (1, 2), (2, 3)], [])
        o = bpy.data.objects.new('Profile', me); bpy.context.collection.objects.link(o); bpy.context.view_layer.objects.active = o; o.select_set(True)
    elif prim == 'plane': bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0)); bpy.context.object.data.transform(__import__('mathutils').Matrix.Translation((1.5, 0, 0)))
    elif prim == 'grid': bpy.ops.mesh.primitive_grid_add(x_subdivisions=4, y_subdivisions=4, size=2)
    elif prim == 'cube_cut':
        bpy.ops.mesh.primitive_cube_add(size=2); bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.subdivide(number_cuts=1); bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.mode_set(mode='EDIT')
    return bmesh.from_edit_mesh(bpy.context.object.data)

def centre(el):
    if hasattr(el, 'co'): return el.co
    if hasattr(el, 'calc_center_median'): return el.calc_center_median()
    return (el.verts[0].co + el.verts[1].co) / 2

def select(bm, mode, pick):
    bpy.ops.mesh.select_mode(type=mode); bpy.ops.mesh.select_all(action='DESELECT')
    for el in {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[mode]:
        if pick(centre(el)): el.select_set(True)
    bm.select_flush_mode(); bmesh.update_edit_mesh(bpy.context.object.data)

near = lambda p, q, tol=1e-3: all(abs(a - b) < tol for a, b in zip(p, q))
CASES = [
    ("spin-profile-360-12", 'profile', 'VERT', lambda c: True, 'mesh.spin', dict(steps=12, angle=math.tau, center=(0, 0, 0), axis=(0, 0, 1), dupli=False, use_auto_merge=True)),
    ("spin-profile-90-4", 'profile', 'VERT', lambda c: True, 'mesh.spin', dict(steps=4, angle=math.pi / 2, center=(0, 0, 0), axis=(0, 0, 1), dupli=False, use_auto_merge=True)),
    ("spin-profile-180-6-xaxis", 'profile', 'VERT', lambda c: True, 'mesh.spin', dict(steps=6, angle=math.pi, center=(0, 0, -0.5), axis=(1, 0, 0), dupli=False, use_auto_merge=True)),
    ("spin-plane-face-270-9", 'plane', 'FACE', lambda c: True, 'mesh.spin', dict(steps=9, angle=1.5 * math.pi, center=(0, 0, 0), axis=(0, 1, 0), dupli=False, use_auto_merge=True)),
    ("spin-dupli-plane-360-8", 'plane', 'FACE', lambda c: True, 'mesh.spin', dict(steps=8, angle=math.tau, center=(0, 0, 0), axis=(0, 0, 1), dupli=True, use_auto_merge=True)),
    ("edge-slide-grid-half", 'grid', 'EDGE', lambda c: abs(c.x) < 1e-3 and abs(c.y) < 0.99, 'transform.edge_slide', dict(value=0.5)),
    ("edge-slide-grid-neg", 'grid', 'EDGE', lambda c: abs(c.x) < 1e-3 and abs(c.y) < 0.99, 'transform.edge_slide', dict(value=-0.3)),
    ("edge-slide-grid-even", 'grid', 'EDGE', lambda c: abs(c.x) < 1e-3 and abs(c.y) < 0.99, 'transform.edge_slide', dict(value=0.25, use_even=True, flipped=False)),
    ("edge-slide-cube-loop", 'cube_cut', 'EDGE', lambda c: abs(c.z) < 1e-3 and (abs(abs(c.x) - 1) < 1e-3 or abs(abs(c.y) - 1) < 1e-3), 'transform.edge_slide', dict(value=0.4)),
    ("vert-slide-grid", 'grid', 'VERT', lambda c: near(c, (0, 0, 0)), 'transform.vert_slide', dict(value=0.5)),
]
out = {"blender": bpy.app.version_string, "note": "local == world. Edge/vertex slide direction is Blender's default (no mouse): record, don't guess.", "cases": []}
for name, prim, mode, pick, op, kw in CASES:
    bm = fresh(prim); select(bm, mode, pick)
    before = snapshot(bm)
    assert any(before["select"].values()), name + ": empty selection"
    mod, fn = op.split(".")
    try:
        res = getattr(getattr(bpy.ops, mod), fn)(**kw)
    except Exception as e:
        print("FAIL", name, e); continue
    after = snapshot(bmesh.from_edit_mesh(bpy.context.object.data))
    out["cases"].append({"name": name, "selectMode": mode, "operator": op, "params": {k: list(v) if isinstance(v, tuple) else v for k, v in kw.items()},
                         "result": list(res), "before": before, "after": after})
    moved = sum(1 for a, b in zip(before["verts"], after["verts"]) if a != b) if len(before["verts"]) == len(after["verts"]) else -1
    print("CASE", name, res, len(before["verts"]), "->", len(after["verts"]), "verts", len(after["faces"]), "faces moved", moved)
json.dump(out, open(os.path.join(os.path.dirname(__file__), "spin-slide-blender.json"), "w"), indent=1)
