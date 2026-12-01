# Blender 5.3 ground truth for UV island packing.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/uv-pack-blender.py
import bpy, bmesh, json, math, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fixture_mesh import sort_edit_faces

out = {"blender": bpy.app.version_string, "note": "UV coordinates are per face corner in Blender loop order; each before snapshot is captured immediately before uv.pack_islands.", "cases": []}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects): bpy.data.objects.remove(obj, do_unlink=True)

def snapshot(obj):
    mesh = obj.data
    uv = mesh.uv_layers.active
    return {
        "verts": [[round(float(c), 6) for c in v.co] for v in mesh.vertices],
        "faces": [list(poly.vertices) for poly in mesh.polygons],
        "uv": [[[round(float(c), 6) for c in uv.data[li].uv] for li in poly.loop_indices] for poly in mesh.polygons],
    }

def grid_object(components):
    verts, faces, uvs = [], [], []
    for comp_index, comp in enumerate(components):
        coord_to_index = {}
        cells = comp["cells"]
        origin = comp.get("origin", (-0.2 + comp_index * 0.17, 0.6 - comp_index * 0.11))
        scale = comp.get("scale", (0.24, 0.19))
        shear = comp.get("shear", 0.0)
        def vertex(x, y):
            key = (x, y)
            if key not in coord_to_index:
                coord_to_index[key] = len(verts)
                verts.append((comp_index * 4.0 + x, y, 0.0))
            return coord_to_index[key]
        for x, y in cells:
            corners = [(x, y), (x + 1, y), (x + 1, y + 1), (x, y + 1)]
            faces.append([vertex(*p) for p in corners])
            uvs.append([[origin[0] + scale[0] * px + shear * py, origin[1] + scale[1] * py] for px, py in corners])
    mesh = bpy.data.meshes.new("PackFixture")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("PackFixture", mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    layer = mesh.uv_layers.new(name="UVMap")
    for poly, coords in zip(mesh.polygons, uvs):
        for loop_index, point in zip(poly.loop_indices, coords): layer.data[loop_index].uv = point
    return obj

def perturb_uvs(obj, factor, offset):
    layer = obj.data.uv_layers.active
    for loop in layer.data:
        loop.uv.x = loop.uv.x * factor + offset[0]
        loop.uv.y = loop.uv.y * factor + offset[1]

def cube_unwrap():
    bpy.ops.mesh.primitive_cube_add(size=2)
    obj = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    for edge in bm.edges: edge.seam = True
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.02)
    bpy.ops.object.mode_set(mode='OBJECT')
    perturb_uvs(obj, 0.48, (-0.28, 0.37))
    return obj

def sphere_strips():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8)
    obj = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    sort_edit_faces(bm)
    for edge in bm.edges:
        a, b = (v.co for v in edge.verts)
        if abs(a.z) > 0.999 or abs(b.z) > 0.999:
            other = b if abs(a.z) > 0.999 else a
            theta = math.atan2(other.y, other.x) % (2 * math.pi)
            boundary = round(theta / (math.pi / 2)) * (math.pi / 2)
            if abs((theta - boundary + math.pi) % (2 * math.pi) - math.pi) < 1e-4: edge.seam = True
            continue
        ta, tb = math.atan2(a.y, a.x) % (2 * math.pi), math.atan2(b.y, b.x) % (2 * math.pi)
        delta = abs((ta - tb + math.pi) % (2 * math.pi) - math.pi)
        nearest = round(ta / (math.pi / 2)) * (math.pi / 2)
        if delta < 1e-4 and abs((ta - nearest + math.pi) % (2 * math.pi) - math.pi) < 1e-4:
            edge.seam = True
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.02)
    bpy.ops.object.mode_set(mode='OBJECT')
    perturb_uvs(obj, 0.56, (-0.18, 0.29))
    return obj

def case(name, make, params):
    clear()
    obj = make()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.object.mode_set(mode='OBJECT')
    before = snapshot(obj)
    bpy.ops.object.mode_set(mode='EDIT')
    try:
        bpy.ops.uv.pack_islands(**params)
    except Exception as exc:
        print("FAIL", name, repr(exc))
        raise
    bpy.ops.object.mode_set(mode='OBJECT')
    after = snapshot(obj)
    out["cases"].append({"name": name, "operator": "uv.pack_islands", "params": params, "before": before, "after": after})
    area = sum(abs(sum(after["uv"][i][j][0] * after["uv"][i][(j + 1) % len(after["uv"][i])][1] - after["uv"][i][(j + 1) % len(after["uv"][i])][0] * after["uv"][i][j][1] for j in range(len(after["uv"][i]))) / 2) for i in range(len(after["uv"])))
    print("CASE", name, "uv_area", round(area, 6))

rect = lambda x, y, w, h, cells=None, **kw: {"cells": cells or [(0, 0)], "origin": (x, y), "scale": (w, h), **kw}
case("single-island-exact", lambda: grid_object([rect(-0.34, 0.62, 0.31, 0.19)]), dict(margin=0.01, margin_method='ADD', rotate=False, scale=False, shape_method='AABB', udim_source='CLOSEST_UDIM'))
case("single-island-scaled", lambda: grid_object([rect(-0.34, 0.62, 0.31, 0.19)]), dict(margin=0.01, margin_method='SCALED', rotate=False, scale=True, shape_method='AABB', udim_source='CLOSEST_UDIM'))
case("cube-unwrap-islands", cube_unwrap, dict(margin=0.008, margin_method='SCALED', rotate=True, rotate_method='CARDINAL', scale=True, shape_method='CONVEX', udim_source='CLOSEST_UDIM'))
case("uv-sphere-cut-strips", sphere_strips, dict(margin=0.006, margin_method='ADD', rotate=True, rotate_method='ANY', scale=True, shape_method='CONCAVE', udim_source='CLOSEST_UDIM'))
case("mixed-island-sizes-add", lambda: grid_object([
    rect(-0.31, 0.72, 0.32, 0.17), rect(0.54, -0.21, 0.19, 0.29), rect(0.68, 0.81, 0.11, 0.13),
    rect(-0.12, -0.34, 0.27, 0.12), rect(0.42, 0.36, 0.15, 0.22),
]), dict(margin=0.012, margin_method='ADD', rotate=True, rotate_method='ANY', scale=True, shape_method='CONVEX', udim_source='CLOSEST_UDIM'))
case("concave-l-shape", lambda: grid_object([
    {"cells": [(0, 0), (1, 0), (0, 1)], "origin": (-0.27, 0.67), "scale": (0.29, 0.22), "shear": 0.04},
    rect(0.43, -0.19, 0.23, 0.16), rect(0.69, 0.79, 0.14, 0.19),
]), dict(margin=0.01, margin_method='FRACTION', rotate=True, rotate_method='ANY', scale=True, shape_method='CONCAVE', udim_source='CLOSEST_UDIM'))
case("equal-squares-aabb-no-rotate", lambda: grid_object([
    rect(-0.3, 0.73, 0.39, 0.39), rect(0.58, -0.2, 0.39, 0.39),
    rect(0.67, 0.77, 0.39, 0.39), rect(-0.12, -0.3, 0.39, 0.39),
]), dict(margin=0.01, margin_method='ADD', rotate=False, scale=False, shape_method='AABB', udim_source='CLOSEST_UDIM'))
case("already-fits", lambda: grid_object([
    rect(0.08, 0.09, 0.31, 0.24), rect(0.59, 0.61, 0.22, 0.25),
]), dict(margin=0.01, margin_method='ADD', rotate=False, scale=False, shape_method='AABB', udim_source='CLOSEST_UDIM'))
case("scaled-margin-any-rotation", lambda: grid_object([
    {"cells": [(0, 0), (1, 0)], "origin": (-0.27, 0.75), "scale": (0.14, 0.25), "shear": 0.08},
    rect(0.61, -0.2, 0.21, 0.3), rect(-0.11, -0.28, 0.16, 0.11), rect(0.74, 0.77, 0.1, 0.18),
]), dict(margin=0.015, margin_method='SCALED', rotate=True, rotate_method='AXIS_ALIGNED', scale=True, shape_method='AABB', udim_source='CLOSEST_UDIM'))
case("axis-aligned-scale-off", lambda: grid_object([
    rect(-0.29, 0.7, 0.25, 0.12), rect(0.61, -0.18, 0.12, 0.31), rect(0.74, 0.76, 0.21, 0.13),
]), dict(margin=0.008, margin_method='FRACTION', rotate=True, rotate_method='AXIS_ALIGNED', scale=False, shape_method='AABB', udim_source='CLOSEST_UDIM'))
case("cardinal-rotation-convex", lambda: grid_object([
    {"cells": [(0, 0), (1, 0), (1, 1)], "origin": (-0.34, 0.73), "scale": (0.16, 0.23)},
    rect(0.61, -0.23, 0.3, 0.13), rect(0.68, 0.79, 0.14, 0.2), rect(-0.1, -0.3, 0.19, 0.12),
]), dict(margin=0.01, margin_method='ADD', rotate=True, rotate_method='CARDINAL', scale=True, shape_method='CONVEX', udim_source='CLOSEST_UDIM'))
case("merge-overlapping-islands", lambda: grid_object([
    rect(0.12, 0.14, 0.29, 0.22), rect(0.12, 0.14, 0.29, 0.22), rect(0.66, 0.73, 0.17, 0.31),
]), dict(margin=0.01, margin_method='SCALED', rotate=False, scale=True, merge_overlap=True, shape_method='AABB', udim_source='CLOSEST_UDIM'))
case("pinned-locked-closest-udim", lambda: grid_object([
    rect(-0.21, 0.64, 0.24, 0.18), rect(0.62, -0.22, 0.15, 0.27), rect(0.7, 0.8, 0.11, 0.15),
]), dict(margin=0.009, margin_method='SCALED', rotate=True, rotate_method='CARDINAL', scale=True, pin=True, pin_method='LOCKED', shape_method='CONCAVE', udim_source='CLOSEST_UDIM'))

json.dump(out, open(os.path.join(os.path.dirname(__file__), "uv-pack-blender.json"), "w"), indent=1)
