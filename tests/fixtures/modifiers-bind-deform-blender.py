# Blender 5.3 reference data for bind-based deform modifiers.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/modifiers-bind-deform-blender.py
import bpy
import ctypes
import json
import math
import os
import struct


def clear():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.curves, bpy.data.cameras):
        for data in list(block):
            block.remove(data)


def mesh_data(obj):
    data = obj.data
    data.calc_loop_triangles()
    faces = []
    for polygon in data.polygons:
        row = list(map(int, polygon.vertices))
        faces.append(min(row[index:] + row[:index] for index in range(len(row))))
    return {
        'verts': [[float(c) for c in vertex.co] for vertex in data.vertices],
        'edges': sorted(sorted(int(i) for i in edge.vertices) for edge in data.edges),
        'faces': sorted(faces),
        'triangles': [[int(triangle.polygon_index), list(map(int, triangle.vertices))]
                      for triangle in data.loop_triangles],
        'transform': {
            'location': [float(c) for c in obj.location],
            'rotation': [float(math.degrees(c)) for c in obj.rotation_euler],
            'scale': [float(c) for c in obj.scale],
        },
    }


def canonicalize_mesh(obj):
    old = obj.data
    vertices = [[float(c) for c in vertex.co] for vertex in old.vertices]
    faces = []
    for polygon in old.polygons:
        row = list(map(int, polygon.vertices))
        faces.append(min(row[index:] + row[:index] for index in range(len(row))))
    replacement = bpy.data.meshes.new(old.name + 'Canonical')
    replacement.from_pydata(vertices, [], sorted(faces))
    replacement.update()
    obj.data = replacement
    if old.users == 0:
        bpy.data.meshes.remove(old)


def positions_evaluated(obj):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        return [[float(c) for c in vertex.co] for vertex in mesh.vertices]
    finally:
        evaluated.to_mesh_clear()


def surface_bind_data(modifier, source_obj, target_obj):
    """Expose Blender's bound records for parity diagnostics and regression tests."""
    pointer = ctypes.c_void_p.from_address(modifier.as_pointer() + 144).value
    if not pointer:
        raise RuntimeError('Surface Deform bind records are unavailable')
    target_faces = [list(map(int, polygon.vertices)) for polygon in target_obj.data.polygons]
    records = []
    for source_index in range(len(source_obj.data.vertices)):
        binds_pointer, bind_count, vertex_index = struct.unpack(
            '<Qii', ctypes.string_at(pointer + source_index * 16, 16))
        binds = []
        for bind_index in range(bind_count):
            indices_pointer, index_count, mode, weights_pointer, normal_dist, influence = struct.unpack(
                '<QiiQff', ctypes.string_at(binds_pointer + bind_index * 32, 32))
            indices = list(struct.unpack('<' + 'i' * index_count,
                                         ctypes.string_at(indices_pointer, index_count * 4)))
            weight_count = 3 if mode in (0, 2) else index_count
            weights = list(struct.unpack('<' + 'f' * weight_count,
                                         ctypes.string_at(weights_pointer, weight_count * 4)))
            face = next(index for index, row in enumerate(target_faces)
                        if set(row) == set(indices))
            binds.append({
                'face': face,
                'mode': mode,
                'indices': indices[:3] if mode == 0 else indices[:2] if mode == 2 else indices,
                'weights': weights,
                'normal_dist': normal_dist,
                'influence': influence,
            })
        records.append({'source': vertex_index, 'binds': binds})
    return records


def source(kind):
    clear()
    if kind == 'grid':
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=7, y_subdivisions=7, size=2)
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=1)
    obj = bpy.context.object
    canonicalize_mesh(obj)
    obj.name = 'Source'
    group = obj.vertex_groups.new(name='Anchors')
    for vertex in obj.data.vertices:
        x, y, z = vertex.co
        if (kind == 'grid' and abs(x) <= 0.34 and abs(y) <= 0.34) or (kind == 'sphere' and z >= 0.58):
            group.add([vertex.index], 1.0, 'REPLACE')
    return obj


def transform_anchors(obj, kind):
    group = obj.vertex_groups['Anchors']
    anchor_ids = {vertex.index for vertex in obj.data.vertices
                  if any(item.group == group.index and item.weight > 0.0 for item in vertex.groups)}
    points = [obj.data.vertices[index].co.copy() for index in anchor_ids]
    center = sum(points, start=points[0].copy() * 0.0) / len(points)
    angle = math.radians(21.0 if kind == 'grid' else -17.0)
    cosine, sine = math.cos(angle), math.sin(angle)
    for index in anchor_ids:
        vertex = obj.data.vertices[index]
        point = vertex.co - center
        if kind == 'grid':
            point = (cosine * point.x - sine * point.y, sine * point.x + cosine * point.y, point.z)
        else:
            point = (cosine * point.x + sine * point.z, point.y, -sine * point.x + cosine * point.z)
        vertex.co = (point[0] + center.x + 0.13, point[1] + center.y - 0.09, point[2] + center.z + 0.2)


def laplacian_case(kind, iterations):
    obj = source(kind)
    base = mesh_data(obj)
    base['vertex_groups'] = ['Anchors']
    base['vertex_group_weights'] = [
        1.0 if any(item.group == 0 and item.weight > 0.0 for item in vertex.groups) else None
        for vertex in obj.data.vertices
    ]
    modifier = obj.modifiers.new('Laplacian Deform', 'LAPLACIANDEFORM')
    modifier.vertex_group = 'Anchors'
    modifier.iterations = iterations
    with bpy.context.temp_override(object=obj, active_object=obj):
        result = bpy.ops.object.laplaciandeform_bind(modifier=modifier.name)
    if 'FINISHED' not in result:
        raise RuntimeError('Laplacian Deform bind failed: ' + repr(result))
    transform_anchors(obj, kind)
    bpy.context.view_layer.update()
    changed = [[float(c) for c in vertex.co] for vertex in obj.data.vertices]
    return {
        'name': f'laplacian-{kind}-{iterations}',
        'modifier': 'LAPLACIANDEFORM',
        'base': base,
        'settings': {'vertex_group': 'Anchors', 'iterations': iterations, 'is_bind': True},
        'changed_positions': changed,
        'evaluated': {'positions': positions_evaluated(obj)},
    }


def surface_objects(kind):
    clear()
    if kind == 'grid':
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=5, y_subdivisions=5, size=2.4, location=(0, 0, 0.22))
        source_obj = bpy.context.object
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=3, y_subdivisions=3, size=2.4)
        target_obj = bpy.context.object
        for vertex in target_obj.data.vertices:
            x, y, z = vertex.co
            vertex.co.x += 0.035 * x * y
            vertex.co.z = z + 0.25 * math.sin(x * 1.7) * math.cos(y * 1.3)
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=0.88)
        source_obj = bpy.context.object
        bpy.ops.mesh.primitive_cube_add(size=2.4)
        target_obj = bpy.context.object
        for vertex in target_obj.data.vertices:
            x, y, z = vertex.co
            vertex.co.x = x * 1.12 + 0.04 * y
            vertex.co.y = y * 0.91
            vertex.co.z = z * 1.08 + 0.18 * x * y
    canonicalize_mesh(source_obj)
    canonicalize_mesh(target_obj)
    source_obj.name = 'Source'
    target_obj.name = 'Target'
    group = source_obj.vertex_groups.new(name='Mask')
    for vertex in source_obj.data.vertices:
        weight = min(0.93, max(0.12, 0.19 + 0.11 * ((vertex.index * 5) % 7)))
        group.add([vertex.index], weight, 'REPLACE')
    return source_obj, target_obj


def surface_case(kind, falloff, strength, sparse, invert):
    source_obj, target_obj = surface_objects(kind)
    source_data = mesh_data(source_obj)
    source_data['vertex_groups'] = ['Mask']
    source_data['vertex_group_weights'] = [float(group.weight) for group in source_obj.data.vertices
        for group in group.groups if group.group == 0]
    target_bind = mesh_data(target_obj)
    modifier = source_obj.modifiers.new('Surface Deform', 'SURFACE_DEFORM')
    modifier.target = target_obj
    modifier.falloff = falloff
    modifier.strength = strength
    modifier.use_sparse_bind = sparse
    modifier.vertex_group = 'Mask'
    modifier.invert_vertex_group = invert
    with bpy.context.temp_override(object=source_obj, active_object=source_obj):
        result = bpy.ops.object.surfacedeform_bind(modifier=modifier.name)
    if 'FINISHED' not in result:
        raise RuntimeError('Surface Deform bind failed: ' + repr(result))
    blender_bind = surface_bind_data(modifier, source_obj, target_obj)
    for vertex in target_obj.data.vertices:
        # Change the target after binding. The evaluated source must follow the
        # captured per-vertex polygon bindings, not a fresh nearest-surface query.
        vertex.co.x += 0.025 * vertex.co.y * vertex.co.z
        vertex.co.y -= 0.018 * vertex.co.x * vertex.co.z
        vertex.co.z += 0.21 * math.sin(vertex.co.x * 1.6) * math.cos(vertex.co.y * 1.2)
    bpy.context.view_layer.update()
    target_deformed = mesh_data(target_obj)
    return {
        'name': f'surface-{kind}-f{falloff}-s{strength:g}-sparse{int(sparse)}-invert{int(invert)}',
        'modifier': 'SURFACE_DEFORM',
        'base': source_data,
        'target_bind': target_bind,
        'target_deformed': target_deformed,
        'blender_bind': blender_bind,
        'settings': {
            'target': 'Target', 'falloff': falloff, 'strength': strength,
            'use_sparse_bind': sparse, 'vertex_group': 'Mask', 'invert_vertex_group': invert,
            'is_bound': True,
        },
        'evaluated': {'positions': positions_evaluated(source_obj)},
    }


def surface_probe_case(name, source_points, target_vertices, target_faces, deformed_vertices):
    clear()
    source_mesh = bpy.data.meshes.new('ProbeSourceMesh')
    source_mesh.from_pydata(source_points, [], [])
    source_obj = bpy.data.objects.new('ProbeSource', source_mesh)
    bpy.context.collection.objects.link(source_obj)
    target_mesh = bpy.data.meshes.new('ProbeTargetMesh')
    target_mesh.from_pydata(target_vertices, [], target_faces)
    target_mesh.update()
    target_obj = bpy.data.objects.new('ProbeTarget', target_mesh)
    bpy.context.collection.objects.link(target_obj)
    canonicalize_mesh(target_obj)
    source_data = mesh_data(source_obj)
    target_bind = mesh_data(target_obj)
    modifier = source_obj.modifiers.new('Surface Deform Probe', 'SURFACE_DEFORM')
    modifier.target = target_obj
    modifier.falloff = 4.0
    modifier.strength = 1.0
    with bpy.context.temp_override(object=source_obj, active_object=source_obj):
        result = bpy.ops.object.surfacedeform_bind(modifier=modifier.name)
    if 'FINISHED' not in result:
        raise RuntimeError('Surface Deform probe bind failed: ' + repr(result))
    blender_bind = surface_bind_data(modifier, source_obj, target_obj)
    for vertex, coordinate in zip(target_obj.data.vertices, deformed_vertices):
        vertex.co = coordinate
    bpy.context.view_layer.update()
    return {
        'name': name,
        'modifier': 'SURFACE_DEFORM',
        'base': source_data,
        'target_bind': target_bind,
        'target_deformed': mesh_data(target_obj),
        'blender_bind': blender_bind,
        'settings': {
            'target': 'ProbeTarget', 'falloff': 4.0, 'strength': 1.0,
            'use_sparse_bind': False, 'vertex_group': '', 'invert_vertex_group': False,
            'is_bound': True,
        },
        'evaluated': {'positions': positions_evaluated(source_obj)},
    }


cases = []
for kind in ('grid', 'sphere'):
    for iterations in (1, 5, 20):
        cases.append(laplacian_case(kind, iterations))

# Gray-code walks keep all non-sparse controls changing from case to case. The
# two sparse blocks are separated by a falloff change, because sparse bind is a
# storage choice and Blender intentionally produces the same positions for it.
gray = [(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0),
        (1, 1, 0), (1, 1, 1), (1, 0, 1), (1, 0, 0)]
for kind in ('grid', 'sphere'):
    for sparse in (False, True):
        for falloff_bit, strength_bit, invert_bit in gray:
            cases.append(surface_case(kind, (2, 8)[falloff_bit], (0.5, 1.0)[strength_bit], sparse, bool(invert_bit)))

quad = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]]
cases.extend([
    surface_probe_case('surface-probe-quad-inside', [[0.3, 0.25, 0.4]], quad,
                       [[0, 1, 2, 3]], [[-1, -1, 0], [1, -1, 0.05], [1, 1, 0.4], [-1, 1, -0.1]]),
    surface_probe_case('surface-probe-triangle-inside', [[0.2, 0.2, 0.4]],
                       [[-1, -1, 0], [1, -1, 0], [0, 1, 0]], [[0, 1, 2]],
                       [[-1, -1, 0], [1, -1, 0.05], [0, 1, 0.4]]),
    surface_probe_case('surface-probe-quad-outside', [[1.45, 0.35, 0.4]], quad,
                       [[0, 1, 2, 3]], [[-1, -1, 0], [1, -1, 0.05], [1, 1, 0.4], [-1, 1, -0.1]]),
])

grid_target = [[x, y, 0] for y in (-1, 0, 1) for x in (-1, 0, 1)]
grid_faces = [[0, 1, 4, 3], [1, 2, 5, 4], [3, 4, 7, 6], [4, 5, 8, 7]]
grid_deformed = [[x, y, 0.17 * math.sin(x + 0.3) * math.cos(y - 0.2)] for x, y, _ in grid_target]
grid_source = [[x, y, 0.32] for y in (-0.8, -0.2, 0.4, 0.85) for x in (-0.8, -0.2, 0.4, 0.85)]
cases.append(surface_probe_case('surface-probe-grid-2x2', grid_source, grid_target, grid_faces, grid_deformed))

output = {'blender': bpy.app.version_string, 'cases': cases}
path = os.path.join(os.path.dirname(__file__), 'modifiers-bind-deform-blender.json')
with open(path, 'w', encoding='utf8', newline='\n') as stream:
    json.dump(output, stream, separators=(',', ':'), ensure_ascii=False, allow_nan=False)
    stream.write('\n')
