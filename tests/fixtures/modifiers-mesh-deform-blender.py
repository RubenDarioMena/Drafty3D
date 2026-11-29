# Blender 5.3 reference data for Mesh Deform harmonic-coordinate binding.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/modifiers-mesh-deform-blender.py
import bpy
import json
import math
from pathlib import Path


OUTPUT = Path(__file__).with_suffix('.json')


def clear():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.curves, bpy.data.cameras):
        for data in list(block):
            block.remove(data)


def mesh_data(obj):
    data = obj.data
    faces = [list(map(int, polygon.vertices)) for polygon in data.polygons]
    return {
        'verts': [[float(c) for c in vertex.co] for vertex in data.vertices],
        'edges': sorted(sorted(map(int, edge.vertices)) for edge in data.edges),
        'faces': faces,
        'transform': {
            'location': [float(c) for c in obj.location],
            'rotation': [float(math.degrees(c)) for c in obj.rotation_euler],
            'scale': [float(c) for c in obj.scale],
        },
    }


def cage(kind):
    if kind == 'sphere':
        bpy.ops.mesh.primitive_cube_add(size=2.15)
        obj = bpy.context.object
        obj.name = 'Cage'
        return obj

    # Surface of a 3 x 3 x 3 lattice, with six 2 x 2 quad patches per side.
    # The lattice's center point is interior and is not part of the cage mesh.
    coords = [-1.05, 0.0, 1.05]
    lattice = [(x, y, z) for z in coords for y in coords for x in coords]
    center = 13
    verts = [point for index, point in enumerate(lattice) if index != center]
    faces = []
    at = lambda x, y, z: (z * 9 + y * 3 + x) - int(z * 9 + y * 3 + x > center)
    for side in range(2):
        for y in range(2):
            for x in range(2):
                faces.append([at(x, y, side * 2), at(x + 1, y, side * 2),
                              at(x + 1, y + 1, side * 2), at(x, y + 1, side * 2)])
                faces.append([at(x, side * 2, y), at(x + 1, side * 2, y),
                              at(x + 1, side * 2, y + 1), at(x, side * 2, y + 1)])
                faces.append([at(side * 2, x, y), at(side * 2, x + 1, y),
                              at(side * 2, x + 1, y + 1), at(side * 2, x, y + 1)])
    data = bpy.data.meshes.new('CageMesh')
    data.from_pydata(verts, [], faces)
    data.update()
    obj = bpy.data.objects.new('Cage', data)
    bpy.context.collection.objects.link(obj)
    return obj


def subdivided_sphere_mesh(mesh):
    """One deterministic Catmull-Clark step, with stable vertex ordering."""
    verts = [tuple(map(float, vertex.co)) for vertex in mesh.vertices]
    faces = []
    for polygon in mesh.polygons:
        face = tuple(map(int, polygon.vertices))
        offset = face.index(min(face))
        faces.append(face[offset:] + face[:offset])
    faces.sort(key=lambda face: tuple(sorted(face)))
    edge_faces = {}
    vertex_faces = [[] for _ in verts]
    vertex_edges = [[] for _ in verts]
    face_points = []
    for face_index, face in enumerate(faces):
        face_points.append(tuple(sum(verts[index][axis] for index in face) / len(face) for axis in range(3)))
        for index in face:
            vertex_faces[index].append(face_index)
        for corner, first in enumerate(face):
            second = face[(corner + 1) % len(face)]
            edge = tuple(sorted((first, second)))
            edge_faces.setdefault(edge, []).append(face_index)
    for edge in edge_faces:
        vertex_edges[edge[0]].append(edge)
        vertex_edges[edge[1]].append(edge)

    new_verts = []
    for index, point in enumerate(verts):
        incident_faces = vertex_faces[index]
        incident_edges = vertex_edges[index]
        face_average = [sum(face_points[row][axis] for row in incident_faces) / len(incident_faces) for axis in range(3)]
        edge_average = [sum((verts[edge[0]][axis] + verts[edge[1]][axis]) * 0.5 for edge in incident_edges) / len(incident_edges) for axis in range(3)]
        count = len(incident_faces)
        new_verts.append(tuple((face_average[axis] + 2 * edge_average[axis] + (count - 3) * point[axis]) / count for axis in range(3)))

    edge_index = {}
    for edge, incident_faces in edge_faces.items():
        first, second = edge
        if len(incident_faces) == 2:
            coordinates = tuple((verts[first][axis] + verts[second][axis] + face_points[incident_faces[0]][axis] + face_points[incident_faces[1]][axis]) * 0.25 for axis in range(3))
        else:
            coordinates = tuple((verts[first][axis] + verts[second][axis]) * 0.5 for axis in range(3))
        edge_index[edge] = len(new_verts)
        new_verts.append(coordinates)
    face_index = []
    for point in face_points:
        face_index.append(len(new_verts))
        new_verts.append(point)

    new_faces = []
    for face_id, face in enumerate(faces):
        for corner, vertex in enumerate(face):
            following = face[(corner + 1) % len(face)]
            previous = face[(corner - 1) % len(face)]
            new_faces.append((
                vertex,
                edge_index[tuple(sorted((vertex, following)))],
                face_index[face_id],
                edge_index[tuple(sorted((previous, vertex)))],
            ))
    # Original vertex indices remain stable, now carrying Catmull-Clark positions.
    result = bpy.data.meshes.new('SubdividedSphereMesh')
    result.from_pydata(new_verts, [], new_faces)
    result.update()
    return result


def source(kind):
    if kind == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=0.68)
        obj = bpy.context.object
        # Remove trigonometric residue at exact pole/axis coordinates so the
        # stored reference is independent of libm's last-bit sin/cos results.
        for vertex in obj.data.vertices:
            for axis in range(3):
                if abs(vertex.co[axis]) < 1e-8:
                    vertex.co[axis] = 0.0
        obj.data.update()
        previous_mesh = obj.data
        obj.data = subdivided_sphere_mesh(previous_mesh)
        bpy.data.meshes.remove(previous_mesh)
    else:
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.68, depth=1.48)
        obj = bpy.context.object
    obj.name = 'Source'
    obj.location = (0.035, -0.025, 0.015)
    obj.rotation_euler = (0.025, -0.035, 0.04)
    obj.scale = (0.97, 1.02, 0.96)
    group = obj.vertex_groups.new(name='Mask')
    for vertex in obj.data.vertices:
        # Include zero, partial, and full mask values in every case.
        weight = ((vertex.index * 7 + 3) % 11) / 10.0
        if weight > 0.0:
            group.add([vertex.index], weight, 'REPLACE')
    return obj


def deform_cage(obj):
    for vertex in obj.data.vertices:
        x, y, z = map(float, vertex.co)
        vertex.co.x = 1.045 * x + 0.018 * y
        vertex.co.y = 0.965 * y - 0.012 * x
        vertex.co.z = 1.075 * z + 0.035 * math.sin(x * 1.3) * math.sin(y * 1.1)
        corner = max(0.0, x) * max(0.0, y) * max(0.0, z)
        if corner:
            angle = math.radians(19.0) * min(1.0, corner / 1.05 ** 3)
            cx, cy = float(vertex.co.x), float(vertex.co.y)
            vertex.co.x = cx * math.cos(angle) - cy * math.sin(angle) + 0.10 * corner
            vertex.co.y = cx * math.sin(angle) + cy * math.cos(angle) - 0.055 * corner
            vertex.co.z += 0.14 * corner
    obj.data.update()


def evaluated_positions(obj):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        return [[float(c) for c in vertex.co] for vertex in mesh.vertices]
    finally:
        evaluated.to_mesh_clear()


def case(kind, precision, dynamic):
    clear()
    source_obj = source(kind)
    cage_obj = cage(kind)
    cage_obj.location = (0.12, -0.075, 0.095)
    cage_obj.rotation_euler = (0.055, -0.035, 0.085)
    cage_obj.scale = (1.025, 0.985, 1.04)
    source_obj.data.update()
    base = mesh_data(source_obj)
    base['vertex_groups'] = ['Mask']
    base['vertex_group_weights'] = [
        next((float(item.weight) for item in vertex.groups if item.group == 0), None)
        for vertex in source_obj.data.vertices
    ]
    cage_bind = mesh_data(cage_obj)

    modifier = source_obj.modifiers.new('Mesh Deform', 'MESH_DEFORM')
    modifier.object = cage_obj
    modifier.precision = precision
    modifier.use_dynamic_bind = dynamic
    modifier.vertex_group = 'Mask'
    modifier.invert_vertex_group = precision % 2 == 0
    with bpy.context.temp_override(object=source_obj, active_object=source_obj):
        result = bpy.ops.object.meshdeform_bind(modifier=modifier.name)
    if 'FINISHED' not in result or not modifier.is_bound:
        raise RuntimeError('Mesh Deform bind failed: ' + repr(result))

    deform_cage(cage_obj)
    bpy.context.view_layer.update()
    return {
        'name': f'{kind}-p{precision}-dynamic{int(dynamic)}',
        'modifier': 'MESH_DEFORM',
        'base': base,
        'cage_bind': cage_bind,
        'cage_deformed': mesh_data(cage_obj),
        'settings': {
            'object': 'Cage', 'precision': precision, 'use_dynamic_bind': dynamic,
            'vertex_group': 'Mask', 'invert_vertex_group': modifier.invert_vertex_group,
            'is_bound': True,
        },
        'evaluated': {'positions': evaluated_positions(source_obj)},
    }


cases = []
for kind in ('sphere', 'cylinder'):
    for precision in (3, 4, 5):
        for dynamic in (False, True):
            cases.append(case(kind, precision, dynamic))

payload = {'blender_version': bpy.app.version_string, 'cases': cases}
OUTPUT.write_text(json.dumps(payload, separators=(',', ':'), ensure_ascii=False, allow_nan=False) + '\n')
print(f'Wrote {len(cases)} Mesh Deform cases to {OUTPUT}')
