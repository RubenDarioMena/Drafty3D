# Blender 5.3 ground truth for mesh primitives and normal operators.
# Run: Blender --background --factory-startup --python tests/fixtures/primitives-blender.py
import bpy, bmesh, json, os

def snapshot(bm):
    bm.verts.index_update(); bm.faces.index_update()
    return {"verts": [[round(c, 6) for c in v.co] for v in bm.verts],
            "edges": [[e.verts[0].index, e.verts[1].index] for e in bm.edges],
            "faces": [[v.index for v in f.verts] for f in bm.faces],
            "select": {"verts": [v.index for v in bm.verts if v.select], "edges": [e.index for e in bm.edges if e.select],
                       "faces": [f.index for f in bm.faces if f.select]}}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)

PRIMS = [
    ("circle", {}), ("circle", dict(vertices=12, radius=0.5, fill_type='NGON')), ("circle", dict(vertices=8, fill_type='TRIFAN')),
    ("cone", {}), ("cone", dict(vertices=8, radius1=1, radius2=0.5, depth=1.5)), ("cone", dict(vertices=6, end_fill_type='NOTHING')),
    ("cylinder", dict(vertices=8, end_fill_type='TRIFAN')), ("cylinder", dict(vertices=8, end_fill_type='NOTHING')),
    ("torus", {}), ("torus", dict(major_segments=12, minor_segments=6, major_radius=1.5, minor_radius=0.4)),
    ("ico_sphere", {}), ("ico_sphere", dict(subdivisions=1)), ("ico_sphere", dict(subdivisions=3, radius=0.5)),
    ("plane", dict(size=3)), ("grid", dict(x_subdivisions=3, y_subdivisions=5, size=1)),
    ("uv_sphere", dict(segments=8, ring_count=4)),
]
out = {"blender": bpy.app.version_string, "note": "Added at the origin in Object Mode, then read in Edit Mode (everything selected). local == world.", "primitives": [], "normals": []}
for name, kw in PRIMS:
    clear()
    getattr(bpy.ops.mesh, "primitive_%s_add" % name)(**kw)
    bpy.ops.object.mode_set(mode='EDIT')
    snap = snapshot(bmesh.from_edit_mesh(bpy.context.object.data))
    out["primitives"].append({"primitive": name, "params": kw, "mesh": snap})
    print("PRIM", name, kw, len(snap["verts"]), len(snap["faces"]))

# Normals: flip selected faces, and recalc outside on a cube with some faces flipped.
for case, flip_pick, op, kw in [
    ("flip-top", lambda f: f.calc_center_median().z > 0.99, "flip_normals", {}),
    ("recalc-outside-after-flipping-two", lambda f: f.calc_center_median().z > 0.99 or f.calc_center_median().x > 0.99, "normals_make_consistent", dict(inside=False)),
    ("recalc-inside", lambda f: False, "normals_make_consistent", dict(inside=True)),
]:
    clear(); bpy.ops.mesh.primitive_cube_add(size=2); bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT')
    if op == "flip_normals":
        for f in bm.faces: f.select_set(flip_pick(f))
    else:
        for f in bm.faces:
            if flip_pick(f): f.normal_flip()
        for f in bm.faces: f.select_set(True)
    bm.select_flush_mode(); bmesh.update_edit_mesh(bpy.context.object.data)
    before = snapshot(bm)
    getattr(bpy.ops.mesh, op)(**kw)
    after = snapshot(bmesh.from_edit_mesh(bpy.context.object.data))
    out["normals"].append({"name": case, "operator": "mesh." + op, "params": kw, "before": before, "after": after})
    print("NORM", case)
json.dump(out, open(os.path.join(os.path.dirname(__file__), "primitives-blender.json"), "w"), indent=1)
