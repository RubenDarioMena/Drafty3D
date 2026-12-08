# Blender 5.3 ground truth for Follow Active Quads, Average Islands Scale and UV seams-from-islands.
# Run: Blender --background --factory-startup --python tests/fixtures/uv-ops-blender.py
import bpy, bmesh, json, os

def snapshot(o, sort_faces=False):
    me = o.data; uv = me.uv_layers.active
    # The UV sphere primitive emits faces in variable order. Keep its loops
    # paired with their polygon when serializing the seams-only case.
    faces = sorted(me.polygons, key=lambda p: tuple(p.vertices)) if sort_faces else me.polygons
    return {"verts": [list(v.co) for v in me.vertices], "faces": [list(p.vertices) for p in faces],
            "seams": sorted([sorted(e.vertices) for e in me.edges if e.use_seam]),
            "uv": [[list(uv.data[li].uv) for li in p.loop_indices] for p in faces]}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)

def wavy_grid():
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=5, y_subdivisions=4, size=2, calc_uvs=True)
    for v in bpy.context.object.data.vertices: v.co.z = 0.25 * v.co.x * v.co.x + 0.1 * v.co.y; v.co.x *= 1 + 0.15 * v.co.y

out = {"blender": bpy.app.version_string, "note": "uv per face corner in Blender loop order; before = mesh state right before the operator (all faces selected, active face index given).", "cases": []}
def case(name, make, active_pick, op, kw, prep=None):
    clear(); make(); o = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT'); bm = bmesh.from_edit_mesh(o.data); bm.faces.ensure_lookup_table()
    if prep: prep(bm)
    bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='SELECT')
    act = min(bm.faces, key=active_pick) if active_pick else None
    if act: bm.faces.active = act
    act_index = act.index if act else None
    bmesh.update_edit_mesh(o.data); bpy.ops.object.mode_set(mode='OBJECT'); before = snapshot(o, sort_faces=op == "seams_from_islands"); bpy.ops.object.mode_set(mode='EDIT')
    if getattr(bpy.ops.uv, op)(**kw) != {'FINISHED'}:
        raise RuntimeError(f"{name}: operator did not finish")
    bpy.ops.object.mode_set(mode='OBJECT')
    out["cases"].append({"name": name, "operator": "uv." + op, "params": kw, "activeFace": act_index, "before": before, "after": snapshot(o, sort_faces=op == "seams_from_islands")})
    print("CASE", name)

def scramble_active(bm):  # give the active (corner) face a rotated, scaled square UV so FAQ has a non-trivial start
    uv = bm.loops.layers.uv.active
    f = min(bm.faces, key=lambda f: (f.calc_center_median().x + f.calc_center_median().y))
    for l, (u, v) in zip(f.loops, [(0.2, 0.1), (0.35, 0.18), (0.27, 0.33), (0.12, 0.25)]): l[uv].uv = (u, v)
corner = lambda f: f.calc_center_median().x + f.calc_center_median().y
case("faq-even-grid", wavy_grid, corner, "follow_active_quads", dict(mode='EVEN'), scramble_active)
case("faq-length-grid", wavy_grid, corner, "follow_active_quads", dict(mode='LENGTH'), scramble_active)
case("faq-length-average-grid", wavy_grid, corner, "follow_active_quads", dict(mode='LENGTH_AVERAGE'), scramble_active)
case("faq-length-average-cylinder", lambda: bpy.ops.mesh.primitive_cylinder_add(vertices=10, end_fill_type='NOTHING', calc_uvs=True), lambda f: f.calc_center_median().x * -1, "follow_active_quads", dict(mode='LENGTH_AVERAGE'))
# Two columns of unequal height. Horizontal edges in the left column have
# 3D lengths 1, 2, 5 (the last is a 3-4-5 triangle); on the right, 3, 1.
def stepped_grid():
    verts = [(0, 0, 0), (1, 0, 0), (4, 0, 0),
             (0, 1, 0), (2, 1, 0), (3, 1, 0),
             (0, 2, 0), (3, 2, 4)]
    faces = [(0, 1, 4, 3), (1, 2, 5, 4), (3, 4, 7, 6)]
    me = bpy.data.meshes.new("Stepped grid")
    me.from_pydata(verts, [], faces)
    me.uv_layers.new()
    obj = bpy.data.objects.new(me.name, me)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

case("faq-length-average-step", stepped_grid, corner, "follow_active_quads", dict(mode='LENGTH_AVERAGE'), scramble_active)
def two_islands(bm):  # shrink one cube face island so the average has work to do
    uv = bm.loops.layers.uv.active
    for f in bm.faces:
        if f.calc_center_median().z > 0.99:
            for l in f.loops: l[uv].uv = (l[uv].uv[0] * 0.3 + 0.1, l[uv].uv[1] * 0.3 + 0.1)
case("average-islands-scale-cube", lambda: bpy.ops.mesh.primitive_cube_add(size=2, calc_uvs=True), None, "average_islands_scale", dict(scale_uv=False, shear=False), two_islands)
case("seams-from-islands-cube", lambda: bpy.ops.mesh.primitive_cube_add(size=2, calc_uvs=True), None, "seams_from_islands", dict(mark_seams=True, mark_sharp=False))
case("seams-from-islands-uvsphere", lambda: bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=4, calc_uvs=True), None, "seams_from_islands", dict(mark_seams=True, mark_sharp=False))
json.dump(out, open(os.path.join(os.path.dirname(__file__), "uv-ops-blender.json"), "w"), indent=1)
