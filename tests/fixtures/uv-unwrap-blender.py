# Blender 5.3 ground truth for UV Unwrap (Conformal / Angle Based / Minimum Stretch) on seamed meshes.
# Run: Blender --background --factory-startup --python tests/fixtures/uv-unwrap-blender.py
import bpy, bmesh, json, os

def snapshot(o):
    me = o.data; uv = me.uv_layers.active
    return {"verts": [[round(c, 6) for c in v.co] for v in me.vertices], "faces": [list(p.vertices) for p in me.polygons],
            "seams": sorted([sorted(e.vertices) for e in me.edges if e.use_seam]),
            "uv": [[[round(c, 6) for c in uv.data[li].uv] for li in p.loop_indices] for p in me.polygons]}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)

def seam(pred):
    bm = bmesh.from_edit_mesh(bpy.context.object.data)
    bpy.ops.mesh.select_mode(type='EDGE'); bpy.ops.mesh.select_all(action='DESELECT')
    for e in bm.edges:
        if pred(e.verts[0].co, e.verts[1].co): e.select_set(True)
    bmesh.update_edit_mesh(bpy.context.object.data); bpy.ops.mesh.mark_seam(clear=False)

SETUPS = {
    # cube cut into a cross: 7 seams (the 4 top edges except one, 3 vertical edges)
    "cube-cross": (lambda: bpy.ops.mesh.primitive_cube_add(size=2),
                   lambda a, b: (a.z > .99 and b.z > .99 and not (a.y < -.99 and b.y < -.99)) or (abs(a.z - b.z) > 1 and not (a.x > .99 and a.y < -.99))),
    "cylinder-side": (lambda: bpy.ops.mesh.primitive_cylinder_add(vertices=12, depth=2),
                      lambda a, b: (abs(a.z - b.z) > 1 and a.x > .99) or (abs(a.z) > .99 and abs(b.z) > .99 and abs(a.z - b.z) < 1e-6 and (a.length > .99 and b.length > .99) and False) or (abs(a.z) > .99 and abs(b.z - a.z) < 1e-6 and a.xy.length > .99 and b.xy.length > .99)),
    "uvsphere-meridian": (lambda: bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=6),
                          lambda a, b: abs(a.y) < 1e-4 and abs(b.y) < 1e-4 and a.x >= -1e-4 and b.x >= -1e-4),
    "grid-wavy": (lambda: (bpy.ops.mesh.primitive_grid_add(x_subdivisions=6, y_subdivisions=6, size=2),
                           [setattr(v, 'co', (v.co.x, v.co.y, 0.3 * (v.co.x ** 2 - v.co.y ** 2))) for v in bpy.context.object.data.vertices]),
                  lambda a, b: False),
}
out = {"blender": bpy.app.version_string, "note": "Unwrap of all faces, margin 0.001, fill_holes off, correct_aspect on. Island layout comes from Blender's packer; compare island shapes up to similarity, and relative island scale.", "cases": []}
for setup, (make, pred) in SETUPS.items():
    for method in ('CONFORMAL', 'ANGLE_BASED', 'MINIMUM_STRETCH'):
        clear(); make(); o = bpy.context.object
        bpy.ops.object.mode_set(mode='EDIT'); seam(pred); bpy.ops.mesh.select_all(action='SELECT')
        kw = dict(method=method, fill_holes=False, correct_aspect=True, margin=0.001)
        try: bpy.ops.uv.unwrap(**kw)
        except Exception as e: print("FAIL", setup, method, e); continue
        bpy.ops.object.mode_set(mode='OBJECT')
        out["cases"].append({"name": setup + "-" + method.lower(), "method": method, "params": kw, "mesh": snapshot(o)})
        print("CASE", setup, method, "seams", len(out["cases"][-1]["mesh"]["seams"]))
json.dump(out, open(os.path.join(os.path.dirname(__file__), "uv-unwrap-blender.json"), "w"), indent=1)
