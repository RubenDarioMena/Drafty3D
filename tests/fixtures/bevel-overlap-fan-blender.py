import bpy
import bmesh
import json
import sys

BLENDER = bpy.app.version_string


def mesh_data(mesh):
    return {
        'verts': [[float(value) for value in vertex.co] for vertex in mesh.vertices],
        'faces': [list(polygon.vertices) for polygon in mesh.polygons],
    }


def add_base():
    verts = [(0, 0, 0), (0.6, 0, 0), (1, 2, 0), (1, 2, 2), (1, 0, 2)]
    faces = [[0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4], [1, 2, 3, 4]]
    mesh = bpy.data.meshes.new('Short-edge fan')
    mesh.from_pydata(verts, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new('Short-edge fan', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def bevel_case(width, segments, clamp_overlap):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    obj = add_base()
    base = mesh_data(obj.data)
    modifier = obj.modifiers.new('Overlap fan', 'BEVEL')
    modifier.limit_method = 'ANGLE'
    modifier.angle_limit = 0.5235987755982988
    modifier.offset_type = 'OFFSET'
    modifier.width = width
    modifier.segments = segments
    modifier.profile = 0.5
    modifier.affect = 'EDGES'
    modifier.use_clamp_overlap = clamp_overlap
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    result = evaluated.to_mesh()
    try:
        output = mesh_data(result)
    finally:
        evaluated.to_mesh_clear()
    return {
        'base': base,
        'width': width,
        'segments': segments,
        'clamp_overlap': clamp_overlap,
        'output': output,
        'counts': {'verts': len(output['verts']), 'faces': len(output['faces'])},
    }


probe = bevel_case(0.15, 1, False)['base']
edges = {tuple(sorted((face[index], face[(index + 1) % len(face)])))
         for face in probe['faces'] for index in range(len(face))}
edge_lengths = [
    sum((probe['verts'][a][axis] - probe['verts'][b][axis]) ** 2 for axis in range(3)) ** 0.5
    for a, b in edges
]
threshold = min(edge_lengths) / 2
cases = [
    bevel_case(width, segments, clamp_overlap)
    for width in (threshold / 2, threshold, threshold * 1.5)
    for segments in (1, 3)
    for clamp_overlap in (False, True)
]
base = cases[0].pop('base')
for case in cases[1:]:
    case.pop('base')
fixture = {
    'blender': BLENDER,
    'base': base,
    'overlap_threshold': threshold,
    'cases': cases,
}
output_path = sys.argv[sys.argv.index('--') + 1]
with open(output_path, 'w', encoding='utf-8', newline='\n') as stream:
    json.dump(fixture, stream, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(',', ':'))
    stream.write('\n')
