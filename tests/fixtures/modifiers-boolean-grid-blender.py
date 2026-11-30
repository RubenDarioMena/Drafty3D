import bpy
import json
import sys

BLENDER = bpy.app.version_string


def mesh_data(obj):
    return {
        'verts': [[float(value) for value in vertex.co] for vertex in obj.data.vertices],
        'faces': [list(polygon.vertices) for polygon in obj.data.polygons],
    }


def make_case(name, cutter_size, location, divisions=4):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=divisions, y_subdivisions=divisions, size=2)
    base = bpy.context.object
    base_data = mesh_data(base)
    bpy.ops.mesh.primitive_cube_add(size=cutter_size, location=location)
    cutter = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    cutter_data = mesh_data(cutter)
    modifier = base.modifiers.new('Exact Boolean', 'BOOLEAN')
    modifier.operation = 'DIFFERENCE'
    modifier.solver = 'EXACT'
    modifier.object = cutter
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = base.evaluated_get(depsgraph)
    result = evaluated.to_mesh()
    try:
        output = {
            'verts': [[float(value) for value in vertex.co] for vertex in result.vertices],
            'faces': [list(polygon.vertices) for polygon in result.polygons],
        }
    finally:
        evaluated.to_mesh_clear()
    sizes = sorted(len(face) for face in output['faces'])
    return {
        'name': name,
        'base': base_data,
        'cutter': cutter_data,
        'output': output,
        'counts': {'verts': len(output['verts']), 'faces': len(output['faces']), 'face_sizes': sizes},
    }


cases = [
    make_case('grid-cut-across-faces', 0.6, (0.3, 0.3, 0)),
    # This cutter stays inside the grid cell [0, .5] x [0, .5], leaving an
    # interior hole in one original grid face.
    make_case('grid-hole-inside-one-face', 0.2, (0.25, 0.25, 0)),
]
fixture = {'blender': BLENDER, 'cases': cases}
output_path = sys.argv[sys.argv.index('--') + 1]
with open(output_path, 'w', encoding='utf-8', newline='\n') as stream:
    json.dump(fixture, stream, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(',', ':'))
    stream.write('\n')
