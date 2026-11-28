# Blender 5.3 ground truth for Weld, Triangulate and Screw modifiers (evaluated mesh, local space).
# Run: Blender --background --factory-startup --python tests/fixtures/modifiers-extra-blender.py
import bpy, bmesh, json, os, math
from mathutils import Matrix

def clear():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes): bpy.data.meshes.remove(m)

def mesh_data(me):
    return {"verts": [[round(c, 6) for c in v.co] for v in me.vertices], "faces": [list(p.vertices) for p in me.polygons],
            "edges": [list(e.vertices) for e in me.edges]}

def base(kind):
    clear()
    if kind == 'two_grids':   # two grids whose borders nearly touch (gap 0.0005)
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=3, y_subdivisions=3, size=1, location=(0, 0, 0)); a = bpy.context.object
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=3, y_subdivisions=3, size=1, location=(1.0005, 0, 0)); b = bpy.context.object
        a.select_set(True); bpy.context.view_layer.objects.active = a; bpy.ops.object.join(); bpy.ops.object.transform_apply()
    elif kind == 'cube': bpy.ops.mesh.primitive_cube_add(size=2)
    elif kind == 'ngon': bpy.ops.mesh.primitive_circle_add(vertices=8, fill_type='NGON')
    elif kind == 'cylinder': bpy.ops.mesh.primitive_cylinder_add(vertices=6)
    elif kind == 'profile':
        me = bpy.data.meshes.new('Profile'); me.from_pydata([(1, 0, 0), (1.5, 0, 0.25), (1.2, 0, 0.8)], [(0, 1), (1, 2)], [])
        o = bpy.data.objects.new('Profile', me); bpy.context.collection.objects.link(o); bpy.context.view_layer.objects.active = o
    return bpy.context.view_layer.objects.active

CASES = [
    ("weld-all-two-grids", 'two_grids', 'WELD', dict(merge_threshold=0.001, mode='ALL')),
    ("weld-connected-two-grids", 'two_grids', 'WELD', dict(merge_threshold=0.001, mode='CONNECTED')),
    ("weld-big-threshold-cube", 'cube', 'WELD', dict(merge_threshold=2.5, mode='ALL')),
    ("triangulate-cube-beauty", 'cube', 'TRIANGULATE', dict(quad_method='BEAUTY', ngon_method='BEAUTY', min_vertices=4)),
    ("triangulate-cube-fixed", 'cube', 'TRIANGULATE', dict(quad_method='FIXED', ngon_method='BEAUTY', min_vertices=4)),
    ("triangulate-cube-alternate", 'cube', 'TRIANGULATE', dict(quad_method='FIXED_ALTERNATE', ngon_method='BEAUTY', min_vertices=4)),
    ("triangulate-cube-shortest", 'cube', 'TRIANGULATE', dict(quad_method='SHORTEST_DIAGONAL', ngon_method='BEAUTY', min_vertices=4)),
    ("triangulate-ngon-clip", 'ngon', 'TRIANGULATE', dict(quad_method='BEAUTY', ngon_method='CLIP', min_vertices=4)),
    ("triangulate-ngon-beauty", 'ngon', 'TRIANGULATE', dict(quad_method='BEAUTY', ngon_method='BEAUTY', min_vertices=4)),
    ("triangulate-cylinder-min5", 'cylinder', 'TRIANGULATE', dict(quad_method='BEAUTY', ngon_method='BEAUTY', min_vertices=5)),
    ("screw-profile-default", 'profile', 'SCREW', dict()),
    ("screw-profile-offset", 'profile', 'SCREW', dict(steps=12, render_steps=12, screw_offset=1.0, iterations=2, angle=math.tau)),
    ("screw-profile-half-x", 'profile', 'SCREW', dict(steps=8, render_steps=8, angle=math.pi, axis='X', use_merge_vertices=True)),
    ("screw-profile-merge", 'profile', 'SCREW', dict(steps=16, render_steps=16, use_merge_vertices=True, merge_threshold=0.01)),
]
out = {"blender": bpy.app.version_string, "note": "Object at origin with identity transform. 'base' and 'evaluated' are the mesh before and after the single modifier (local == world). Modifier settings not listed are Blender defaults.", "cases": []}
for name, kind, mtype, kw in CASES:
    o = base(kind)
    before = mesh_data(o.data)
    m = o.modifiers.new(name=mtype.title(), type=mtype)
    for k, v in kw.items(): setattr(m, k, v)
    dg = bpy.context.evaluated_depsgraph_get(); ev = o.evaluated_get(dg); me = ev.to_mesh()
    out["cases"].append({"name": name, "modifier": mtype, "settings": kw, "base": before, "evaluated": mesh_data(me)})
    print("CASE", name, len(before["verts"]), "->", len(me.vertices), "verts", len(me.polygons), "faces")
    ev.to_mesh_clear()
json.dump(out, open(os.path.join(os.path.dirname(__file__), "modifiers-extra-blender.json"), "w"), indent=1)
