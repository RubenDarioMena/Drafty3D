# Blender 5.3 color attribute ground truth and FlashCraft GLB inspection.
# Run: Blender --background --factory-startup --python tests/fixtures/color-attributes/color-attributes-blender.py
import bpy
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def color_values(attribute):
    return [list(item.color) for item in attribute.data]


def export_color_mode():
    prop = bpy.ops.export_scene.gltf.get_rna_type().properties.get('export_vertex_color')
    if prop is None:
        raise RuntimeError('glTF exporter has no export_vertex_color property')
    choices = [item.identifier for item in prop.enum_items]
    if 'ACTIVE' not in choices:
        raise RuntimeError('glTF exporter does not expose ACTIVE vertex color export: ' + repr(choices))
    return 'ACTIVE', choices


def create_fixture():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    mesh = bpy.data.meshes.new('Color Attribute Fixture')
    mesh.from_pydata(
        [(0.0, 0.0, 0.0), (1.7, 0.1, 0.0), (1.35, 1.2, 0.15),
         (-0.25, 0.85, -0.1), (0.55, 0.42, 1.35)],
        [],
        [(0, 1, 4), (1, 2, 4), (2, 3, 4)],
    )
    mesh.update()
    obj = bpy.data.objects.new('Color Attribute Fixture', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    point = mesh.color_attributes.new(name='PointPaint', type='BYTE_COLOR', domain='POINT')
    point_values = [
        (0.07, 0.19, 0.81, 1.0), (0.91, 0.13, 0.26, 0.72),
        (0.22, 0.77, 0.31, 0.83), (0.58, 0.34, 0.96, 0.61),
        (0.11, 0.63, 0.49, 0.94),
    ]
    for item, value in zip(point.data, point_values):
        item.color = value

    corner = mesh.color_attributes.new(name='CornerPaint', type='FLOAT_COLOR', domain='CORNER')
    corner_values = [
        (0.13, 0.21, 0.37, 0.49), (0.83, 0.17, 0.29, 0.61), (0.31, 0.72, 0.18, 0.93),
        (0.67, 0.09, 0.88, 0.27), (0.24, 0.56, 0.91, 0.74), (0.95, 0.44, 0.12, 0.38),
        (0.42, 0.86, 0.33, 0.57), (0.18, 0.68, 0.79, 0.82), (0.74, 0.27, 0.51, 0.16),
    ]
    for item, value in zip(corner.data, corner_values):
        item.color = value

    active_mode, choices = export_color_mode()
    reports = {}
    for attribute in (point, corner):
        mesh.color_attributes.active_color_index = list(mesh.color_attributes).index(attribute)
        mesh.color_attributes.render_color_index = list(mesh.color_attributes).index(attribute)
        path = os.path.join(HERE, 'blender-point-byte.glb' if attribute == point else 'blender-corner-float.glb')
        result = bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_vertex_color=active_mode)
        if 'FINISHED' not in result:
            raise RuntimeError('Blender glTF export did not finish: ' + repr(result))
        reports[attribute.name] = {
            'glb': os.path.basename(path),
            'domain': attribute.domain,
            'dataType': attribute.data_type,
            'values': color_values(attribute),
            'activeColorAttribute': mesh.color_attributes.active_color.name,
            'renderColorAttribute': mesh.color_attributes[mesh.color_attributes.render_color_index].name,
            'mode': active_mode,
        }

    with open(os.path.join(HERE, 'color-attributes-blender.json'), 'w') as output:
        json.dump({
            'blender': bpy.app.version_string,
            'exportVertexColorChoices': choices,
            'vertices': [list(vertex.co) for vertex in mesh.vertices],
            'faces': [list(poly.vertices) for poly in mesh.polygons],
            'point': reports['PointPaint'],
            'corner': reports['CornerPaint'],
        }, output, indent=2)
        output.write('\n')


def inspect_glb(glb_path, report_path):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    result = bpy.ops.import_scene.gltf(filepath=glb_path)
    if 'FINISHED' not in result:
        raise RuntimeError('Blender glTF import did not finish: ' + repr(result))
    attributes = []
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        for attribute in obj.data.color_attributes:
            attributes.append({
                'object': obj.name,
                'name': attribute.name,
                'domain': attribute.domain,
                'dataType': attribute.data_type,
                'values': color_values(attribute),
            })
    with open(report_path, 'w') as output:
        json.dump({'blender': bpy.app.version_string, 'attributes': attributes}, output, indent=2)
        output.write('\n')


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if args and args[0] == 'inspect':
        inspect_glb(args[1], args[2])
    else:
        create_fixture()
