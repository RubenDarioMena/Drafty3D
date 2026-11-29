# Blender 5.3 reference for FlashCraft's PBR material map support.
# Run to create the Blender-authored fixture:
#   Blender --background --factory-startup --python tests/fixtures/materials/pbr-blender.py
# Run to inspect a FlashCraft-authored GLB:
#   Blender --background --factory-startup --python tests/fixtures/materials/pbr-blender.py -- inspect file.glb report.json
import bpy
import json
import math
import os
import struct
import sys
from io_scene_gltf2.blender.com.material_helpers import create_settings_group

HERE = os.path.dirname(__file__)


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for material in list(bpy.data.materials):
        bpy.data.materials.remove(material)
    for image in list(bpy.data.images):
        if image.users == 0:
            bpy.data.images.remove(image)


def create_image(name, colors):
    image = bpy.data.images.new(name, width=2, height=2, alpha=True)
    image.pixels = [component for color in colors for component in color]
    image.pack()
    return image


def gltf_document(path):
    data = open(path, 'rb').read()
    json_length = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20 + json_length].decode('utf8').rstrip(' \t\r\n\0'))


def find_images(socket, seen=None):
    seen = seen or set()
    result = []
    for link in socket.links:
        node = link.from_node
        if node in seen:
            continue
        seen.add(node)
        if node.type == 'TEX_IMAGE' and node.image:
            result.append(node)
        else:
            for input_socket in node.inputs:
                if input_socket.is_linked:
                    result.extend(find_images(input_socket, seen))
    return result


def source_description(socket):
    images = find_images(socket)
    image_node = images[0] if images else None
    description = {'image': image_node.image.name if image_node else None}
    if image_node:
        vector_links = list(image_node.inputs['Vector'].links)
        if vector_links:
            vector_node = vector_links[0].from_node
            if vector_node.type == 'MAPPING':
                mapping = vector_node
                description['mapping'] = {
                    'location': [round(value, 6) for value in mapping.inputs['Location'].default_value[:]],
                    'rotation': [round(value, 6) for value in mapping.inputs['Rotation'].default_value[:]],
                    'scale': [round(value, 6) for value in mapping.inputs['Scale'].default_value[:]],
                }
                upstream = list(mapping.inputs['Vector'].links)
                if upstream and upstream[0].from_node.type == 'UVMAP':
                    description['uvMap'] = upstream[0].from_node.uv_map
            elif vector_node.type == 'UVMAP':
                description['uvMap'] = vector_node.uv_map
            else:
                description['vectorNode'] = vector_node.type
        else:
            description['uvMap'] = 'UVMap'
    return description


def linked_mix_strength(socket):
    if socket.is_linked:
        node = socket.links[0].from_node
        if node.type == 'MIX':
            return round(node.inputs['Factor'].default_value, 6)
    return round(socket.default_value, 6)


def inspect_material(material):
    principled = next(node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
    inputs = principled.inputs
    base = source_description(inputs['Base Color'])
    rough = source_description(inputs['Roughness'])
    metallic = source_description(inputs['Metallic'])
    normal = source_description(inputs['Normal'])
    emission = source_description(inputs['Emission Color'])
    settings = next((node for node in material.node_tree.nodes
                     if node.type == 'GROUP' and node.node_tree and node.node_tree.name.startswith('glTF Material Output')), None)
    occlusion = source_description(settings.inputs['Occlusion']) if settings and 'Occlusion' in settings.inputs else {'image': None}
    return {
        'name': material.name,
        'baseColor': base,
        'metallicRoughness': {
            'image': metallic['image'] or rough['image'],
            'metallicImage': metallic['image'], 'roughnessImage': rough['image'],
            'uvMap': metallic.get('uvMap') or rough.get('uvMap'),
        },
        'normal': {**normal, 'strength': round(inputs['Normal'].links[0].from_node.inputs['Strength'].default_value, 6)
                   if inputs['Normal'].is_linked and inputs['Normal'].links[0].from_node.type == 'NORMAL_MAP' else 1.0},
        'occlusion': {**occlusion, 'strength': linked_mix_strength(settings.inputs['Occlusion'])
                      if settings else None},
        'emissive': {**emission, 'strength': round(inputs['Emission Strength'].default_value, 6)},
    }


def material_report(materials):
    return [inspect_material(material) for material in sorted(materials, key=lambda item: item.name)
            if material.use_nodes and any(node.type == 'BSDF_PRINCIPLED' for node in material.node_tree.nodes)]


def make_fixture():
    clear_scene()
    images = {
        'PBR Base': create_image('PBR Base', [(0.8, 0.25, 0.1, 1), (0.6, 0.15, 0.05, 1),
                                              (0.9, 0.35, 0.1, 1), (0.7, 0.2, 0.08, 1)]),
        'PBR MetallicRoughness': create_image('PBR MetallicRoughness', [(0.0, 0.25, 0.75, 1)] * 4),
        'PBR Normal': create_image('PBR Normal', [(0.5, 0.5, 1, 1)] * 4),
        'PBR Occlusion': create_image('PBR Occlusion', [(0.7, 0.7, 0.7, 1)] * 4),
        'PBR Emissive': create_image('PBR Emissive', [(0.2, 0.4, 0.8, 1)] * 4),
    }

    mesh = bpy.data.meshes.new('PBR Mesh')
    mesh.from_pydata([(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0)], [], [(0, 1, 2, 3)])
    mesh.update()
    uv0 = mesh.uv_layers.new(name='UV Main')
    uv1 = mesh.uv_layers.new(name='UV Detail')
    values0 = [(0, 0), (1, 0), (1, 1), (0, 1)]
    values1 = [(0.1, 0.2), (0.9, 0.1), (0.8, 0.95), (0.05, 0.85)]
    for polygon in mesh.polygons:
        for corner, loop_index in enumerate(polygon.loop_indices):
            uv0.data[loop_index].uv = values0[corner]
            uv1.data[loop_index].uv = values1[corner]
    obj = bpy.data.objects.new('PBR Fixture', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    material = bpy.data.materials.new('PBR Fixture')
    material.use_nodes = True
    obj.data.materials.append(material)
    tree = material.node_tree
    tree.nodes.clear()
    output = tree.nodes.new('ShaderNodeOutputMaterial')
    principled = tree.nodes.new('ShaderNodeBsdfPrincipled')
    principled.inputs['Base Color'].default_value = (0.75, 0.8, 0.9, 1)
    principled.inputs['Metallic'].default_value = 0.35
    principled.inputs['Roughness'].default_value = 0.6
    principled.inputs['Emission Strength'].default_value = 1.75
    tree.links.new(principled.outputs['BSDF'], output.inputs['Surface'])

    def uv_node(name):
        node = tree.nodes.new('ShaderNodeUVMap')
        node.uv_map = name
        return node

    def image_node(name, uv_name, interpolation='Linear', mapping=None):
        image = tree.nodes.new('ShaderNodeTexImage')
        image.image = images[name]
        image.interpolation = interpolation
        image.image.colorspace_settings.name = 'Non-Color' if name in ('PBR MetallicRoughness', 'PBR Normal', 'PBR Occlusion') else 'sRGB'
        if mapping:
            map_node = tree.nodes.new('ShaderNodeMapping')
            map_node.vector_type = 'POINT'
            map_node.inputs['Location'].default_value = (0.13, 0.27, 0)
            map_node.inputs['Rotation'].default_value = (0, 0, math.radians(30))
            map_node.inputs['Scale'].default_value = (1.5, 0.75, 1)
            tree.links.new(uv_node(uv_name).outputs['UV'], map_node.inputs['Vector'])
            tree.links.new(map_node.outputs['Vector'], image.inputs['Vector'])
        else:
            tree.links.new(uv_node(uv_name).outputs['UV'], image.inputs['Vector'])
        return image

    base = image_node('PBR Base', 'UV Main', mapping=True)
    tree.links.new(base.outputs['Color'], principled.inputs['Base Color'])

    mr = image_node('PBR MetallicRoughness', 'UV Detail')
    separate = tree.nodes.new('ShaderNodeSeparateColor')
    separate.mode = 'RGB'
    tree.links.new(mr.outputs['Color'], separate.inputs['Color'])
    tree.links.new(separate.outputs['Green'], principled.inputs['Roughness'])
    tree.links.new(separate.outputs['Blue'], principled.inputs['Metallic'])

    normal_image = image_node('PBR Normal', 'UV Main')
    normal_map = tree.nodes.new('ShaderNodeNormalMap')
    normal_map.inputs['Strength'].default_value = 0.65
    tree.links.new(normal_image.outputs['Color'], normal_map.inputs['Color'])
    tree.links.new(normal_map.outputs['Normal'], principled.inputs['Normal'])

    settings_group = create_settings_group('glTF Material Output')
    settings = tree.nodes.new('ShaderNodeGroup')
    settings.node_tree = settings_group
    settings.inputs['Occlusion'].default_value = 0.8
    occlusion = image_node('PBR Occlusion', 'UV Main')
    occlusion_mix = tree.nodes.new('ShaderNodeMix')
    occlusion_mix.data_type = 'RGBA'
    occlusion_mix.inputs['Factor'].default_value = 0.8
    occlusion_mix.inputs['A'].default_value = (1, 1, 1, 1)
    tree.links.new(occlusion.outputs['Color'], occlusion_mix.inputs['B'])
    tree.links.new(occlusion_mix.outputs['Result'], settings.inputs['Occlusion'])

    emissive = image_node('PBR Emissive', 'UV Detail')
    tree.links.new(emissive.outputs['Color'], principled.inputs['Emission Color'])

    authored = material_report([material])
    bpy.ops.export_scene.gltf(filepath=os.path.join(HERE, 'pbr.glb'), export_format='GLB',
                              export_draco_mesh_compression_enable=False)
    raw = gltf_document(os.path.join(HERE, 'pbr.glb'))
    exported = raw['materials'][0]

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, 'pbr.glb'))
    roundtrip = material_report(bpy.data.materials)
    report = {
        'blender': bpy.app.version_string,
        'authored': authored,
        'exportedMaterial': exported,
        'exportedExtensionsUsed': raw.get('extensionsUsed', []),
        'texCoordAttributes': sorted(set(key for mesh_data in raw.get('meshes', [])
                                         for primitive in mesh_data.get('primitives', [])
                                         for key in primitive.get('attributes', {}) if key.startswith('TEXCOORD_'))),
        'roundTripUVMaps': [layer.name for obj in bpy.data.objects if obj.type == 'MESH' for layer in obj.data.uv_layers],
        'afterGltfRoundTrip': roundtrip,
    }
    with open(os.path.join(HERE, 'pbr.json'), 'w') as stream:
        json.dump(report, stream, indent=2)
        stream.write('\n')
    print('PBR fixture written:', report['exportedExtensionsUsed'])


def inspect_glb(path, report_path):
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    report = {
        'blender': bpy.app.version_string,
        'materials': material_report(bpy.data.materials),
        'uvMaps': {obj.name: [layer.name for layer in obj.data.uv_layers]
                   for obj in bpy.data.objects if obj.type == 'MESH'},
    }
    with open(report_path, 'w') as stream:
        json.dump(report, stream, indent=2)
        stream.write('\n')
    print('PBR import report written:', report_path)


args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if args and args[0] == 'inspect':
    inspect_glb(args[1], args[2])
else:
    make_fixture()
