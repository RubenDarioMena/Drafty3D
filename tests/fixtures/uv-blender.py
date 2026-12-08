# Blender 5.3 ground truth for UV maps: primitive default UVs, seams and simple projections.
# Run: Blender --background --factory-startup --python tests/fixtures/uv-blender.py
import bpy, bmesh, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fixture_mesh import NONDETERMINISTIC_PRIMITIVE_ORDER

def snapshot(o, primitive):
    me = o.data; uv = me.uv_layers.active
    polygons = me.polygons
    if primitive in NONDETERMINISTIC_PRIMITIVE_ORDER:
        polygons = sorted(polygons, key=lambda polygon: tuple(polygon.vertices))
    return {"verts": [[round(c, 6) for c in v.co] for v in me.vertices],
            "faces": [list(p.vertices) for p in polygons],
            # per face corner, same order as faces
            "uv": [[[round(c, 6) for c in uv.data[li].uv] for li in p.loop_indices] for p in polygons] if uv else None,
            "seams": sorted([list(e.vertices) for e in me.edges if e.use_seam])}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)

out = {"blender": bpy.app.version_string, "note": "uv is per face corner in face order (Blender loop order). UV origin bottom-left.", "primitives": [], "projections": []}
for name, kw in [("cube", dict(size=2)), ("plane", dict(size=2)), ("grid", dict(x_subdivisions=3, y_subdivisions=3, size=2)),
                 ("cylinder", dict(vertices=8)), ("cone", dict(vertices=8)), ("uv_sphere", dict(segments=8, ring_count=4)),
                 ("ico_sphere", dict(subdivisions=1)), ("circle", dict(vertices=8, fill_type='NGON')), ("torus", dict(major_segments=8, minor_segments=4))]:
    clear(); getattr(bpy.ops.mesh, "primitive_%s_add" % name)(**({} if name == "torus" else dict(calc_uvs=True)), **kw)
    out["primitives"].append({"primitive": name, "params": kw, "mesh": snapshot(bpy.context.object, name)})
    print("PRIM", name)

def proj_case(name, prim, op, kw):
    clear(); getattr(bpy.ops.mesh, "primitive_%s_add" % prim[0])(**prim[1]); o = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    try:
        getattr(bpy.ops.uv, op)(**kw)
    except Exception as e:
        print("FAIL", name, e); return
    bpy.ops.object.mode_set(mode='OBJECT')
    out["projections"].append({"name": name, "primitive": prim[0], "primitiveParams": prim[1], "operator": "uv." + op, "params": kw, "mesh": snapshot(o, prim[0])})
    print("PROJ", name)

proj_case("cube-project-cube", ("cube", dict(size=2)), "cube_project", dict(cube_size=2.0, correct_aspect=True, clip_to_bounds=False, scale_to_bounds=False))
proj_case("cube-project-cube-scaled", ("cube", dict(size=2)), "cube_project", dict(cube_size=1.0, correct_aspect=True, clip_to_bounds=False, scale_to_bounds=True))
proj_case("cube-project-cylinder", ("cylinder", dict(vertices=8)), "cube_project", dict(cube_size=2.0))
proj_case("cylinder-project-cylinder", ("cylinder", dict(vertices=8)), "cylinder_project", dict(direction='ALIGN_TO_OBJECT', align='POLAR_ZX', radius=1.0, correct_aspect=True, clip_to_bounds=False, scale_to_bounds=False))
proj_case("sphere-project-uvsphere", ("uv_sphere", dict(segments=8, ring_count=4)), "sphere_project", dict(direction='ALIGN_TO_OBJECT', align='POLAR_ZX', correct_aspect=True, clip_to_bounds=False, scale_to_bounds=False))
proj_case("sphere-project-ico", ("ico_sphere", dict(subdivisions=1)), "sphere_project", dict(direction='ALIGN_TO_OBJECT', align='POLAR_ZX'))
proj_case("reset-cube", ("cube", dict(size=2)), "reset", {})

# seams: mark the 4 vertical edges + top ring split of a cube
clear(); bpy.ops.mesh.primitive_cube_add(size=2); o = bpy.context.object
bpy.ops.object.mode_set(mode='EDIT'); bm = bmesh.from_edit_mesh(o.data)
bpy.ops.mesh.select_mode(type='EDGE'); bpy.ops.mesh.select_all(action='DESELECT')
for e in bm.edges:
    a, b = e.verts[0].co, e.verts[1].co
    if abs(a.z - b.z) > 1 and a.x > 0 and a.y > 0: e.select_set(True)      # one vertical edge
    if a.z > 0.99 and b.z > 0.99 and not (abs(a.x - b.x) < 1e-6 and a.x < 0): e.select_set(True)  # 3 of 4 top edges
bmesh.update_edit_mesh(o.data); bpy.ops.mesh.mark_seam(clear=False); bpy.ops.object.mode_set(mode='OBJECT')
out["seams"] = {"name": "cube-mark-seam", "mesh": snapshot(o, "cube")}
json.dump(out, open(os.path.join(os.path.dirname(__file__), "uv-blender.json"), "w"), indent=1)
print("DONE")
