# Blender 5.3 ground truth for Smart UV Project.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/uv-smart-project-blender.py
import bpy, bmesh, json, math, os

out = {
    "blender": bpy.app.version_string,
    "note": "UVs are per face corner in Blender loop order. Inputs are deformed deterministically before uv.smart_project.",
    "cases": [],
}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)

def distort(obj, kind):
    for vertex in obj.data.vertices:
        x, y, z = vertex.co
        if kind == 'cube':
            vertex.co = (1.25*x + 0.12*y*z, 0.78*y + 0.08*x*z, 1.06*z + 0.11*x*y)
        elif kind == 'bevel':
            vertex.co = (1.18*x + 0.09*y*z, 0.83*y + 0.06*x*z, 0.94*z + 0.08*x*y)
        elif kind == 'cylinder':
            angle = math.atan2(y, x)
            radius = 1.0 + 0.13*math.sin(3*angle) + 0.07*math.cos(5*angle)
            vertex.co = (x*radius*1.21 + 0.07*z, y*radius*0.83, z*0.88 + 0.09*x*y)
        elif kind == 'sphere':
            vertex.co = (1.13*x + 0.08*y*z, 0.89*y + 0.05*x*z, 0.96*z + 0.04*x*y)
        elif kind == 'monkey':
            vertex.co = (1.14*x + 0.055*y*z, 0.84*y + 0.07*x*z, 0.91*z + 0.045*x*y)
    obj.data.update()

def cube():
    bpy.ops.mesh.primitive_cube_add(size=2)
    obj = bpy.context.object
    distort(obj, 'cube')
    return obj

def beveled_cube():
    bpy.ops.mesh.primitive_cube_add(size=2)
    obj = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.bevel(offset=0.24, segments=2, affect='EDGES', profile=0.63)
    bpy.ops.object.mode_set(mode='OBJECT')
    distort(obj, 'bevel')
    return obj

def cylinder():
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=1, depth=2)
    obj = bpy.context.object
    distort(obj, 'cylinder')
    return obj

def sphere():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=1)
    obj = bpy.context.object
    distort(obj, 'sphere')
    return obj

def monkey():
    bpy.ops.mesh.primitive_monkey_add()
    obj = bpy.context.object
    distort(obj, 'monkey')
    return obj

def stable_topology(obj):
    old = obj.data
    verts = [tuple(vertex.co) for vertex in old.vertices]
    faces = []
    for polygon in old.polygons:
        cycle = list(polygon.vertices)
        start = cycle.index(min(cycle))
        faces.append(cycle[start:] + cycle[:start])
    faces.sort(key=tuple)
    mesh = bpy.data.meshes.new(old.name + '_Stable')
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj.data = mesh
    if old.users == 0:
        bpy.data.meshes.remove(old)

def flipped_cube():
    obj = cube()
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    # Flip a deterministic connected patch so the fixture contains inconsistent winding.
    faces = sorted(bm.faces, key=lambda face: face.index)
    bmesh.ops.reverse_faces(bm, faces=faces[:2])
    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj

def seed_uvs(obj):
    layer = obj.data.uv_layers.new(name='UVMap')
    for poly in obj.data.polygons:
        for local, loop_index in enumerate(poly.loop_indices):
            layer.data[loop_index].uv = (
                -0.31 + 0.017*poly.index + 0.12*local,
                0.68 - 0.011*poly.index + 0.075*((local + poly.index) % 3),
            )

def snapshot(obj):
    mesh = obj.data
    uv = mesh.uv_layers.active
    return {
        "verts": [[round(float(c), 7) for c in v.co] for v in mesh.vertices],
        "faces": [list(poly.vertices) for poly in mesh.polygons],
        "normals": [[round(float(c), 9) for c in poly.normal] for poly in mesh.polygons],
        "uv": [[[round(float(c), 7) for c in uv.data[li].uv] for li in poly.loop_indices] for poly in mesh.polygons],
    }

def run_smart_project(obj, params):
    for selected in bpy.context.selected_objects:
        selected.select_set(False)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(**params)
    bpy.ops.object.mode_set(mode='OBJECT')

def case(name, make, angle, margin_method, margin, area_weight, correct_aspect, scale_to_bounds):
    clear()
    obj = make()
    stable_topology(obj)
    seed_uvs(obj)
    before = snapshot(obj)
    params = {
        "angle_limit": math.radians(angle),
        "margin_method": margin_method,
        "island_margin": margin,
        "area_weight": area_weight,
        "correct_aspect": correct_aspect,
        "scale_to_bounds": scale_to_bounds,
    }
    projected_obj = obj.copy()
    projected_obj.data = obj.data.copy()
    bpy.context.collection.objects.link(projected_obj)
    projected_params = dict(params, margin_method='ADD', island_margin=0.0, scale_to_bounds=False)
    run_smart_project(projected_obj, projected_params)
    projected = snapshot(projected_obj)
    bpy.data.objects.remove(projected_obj, do_unlink=True)
    run_smart_project(obj, params)
    after = snapshot(obj)
    out['cases'].append({
        "name": name,
        "operator": "uv.smart_project",
        "params": params,
        "before": before,
        "projected": projected,
        "after": after,
    })

case('cube-angle-66-zero-add', cube, 66, 'ADD', 0.0, 0.0, True, False)
case('cube-angle-30-fraction', cube, 30, 'FRACTION', 0.0, 1.0, False, True)
case('beveled-cube-angle-66-scaled', beveled_cube, 66, 'SCALED', 0.0, 0.0, True, True)
case('beveled-cube-angle-30-add', beveled_cube, 30, 'ADD', 0.0, 1.0, True, True)
case('cylinder-angle-30-fraction', cylinder, 30, 'FRACTION', 0.02, 1.0, False, False)
case('uv-sphere-angle-66-zero-scaled', sphere, 66, 'SCALED', 0.0, 0.0, True, False)
case('suzanne-irregular-angle-66-add', monkey, 66, 'ADD', 0.0, 1.0, True, True)
case('flipped-cube-angle-30-scaled', flipped_cube, 30, 'SCALED', 0.0, 0.0, False, True)

with open(os.path.join(os.path.dirname(__file__), 'uv-smart-project-blender.json'), 'w') as handle:
    json.dump(out, handle, indent=1, sort_keys=False)
    handle.write('\n')
