"""Record Blender 5.3 shading flags and split normals with stable JSON output."""
import bpy
import bmesh
import json
import math
import os
import struct
import sys
import tempfile
import zipfile

OUTPUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.splitext(__file__)[0] + '.json'
BLENDER = bpy.app.version_string

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def activate(obj):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

def cube():
    bpy.ops.mesh.primitive_cube_add(size=2)
    obj = bpy.context.object
    obj.name = 'Cube'
    return obj

def uv_sphere():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=1)
    obj = bpy.context.object
    obj.name = 'UVSphere'
    return obj

def cylinder():
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=1, depth=2, end_fill_type='NGON')
    obj = bpy.context.object
    obj.name = 'Cylinder'
    return obj

def beveled_cube():
    obj = cube()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.bevel(offset=0.18, segments=3, affect='EDGES', profile=0.5)
    bpy.ops.object.mode_set(mode='OBJECT')
    mesh = obj.data
    for i, polygon in enumerate(mesh.polygons):
        polygon.use_smooth = (i % 3) != 0
    for i, edge in enumerate(mesh.edges):
        if i % 11 == 0:
            edge.use_edge_sharp = True
    mesh.update()
    return obj

def edge_pairs(mesh):
    return [list(edge.vertices) for edge in mesh.edges if edge.use_edge_sharp]

def tuple_order(a, b):
    for left, right in zip(a, b):
        if left < right:
            return -1
        if left > right:
            return 1
    return 0

def canonical_cycle(corners):
    start = min(range(len(corners)), key=lambda i: corners[i]['vertex_index'])
    return corners[start:] + corners[:start]

def snapshot(obj):
    mesh = obj.data
    mesh.update()
    raw_vertices = [list(vertex.co) for vertex in mesh.vertices]
    vertex_order = sorted(range(len(raw_vertices)), key=lambda i: tuple(raw_vertices[i]))
    vertex_map = {old: new for new, old in enumerate(vertex_order)}
    vertices = [raw_vertices[old] for old in vertex_order]
    records = []
    custom_normal_attribute = mesh.attributes.get('custom_normal')
    for source_index, poly in enumerate(mesh.polygons):
        corners = []
        for vertex_index, loop_index in zip(poly.vertices, poly.loop_indices):
            normalized_index = vertex_map[vertex_index]
            corners.append({'vertex_index': normalized_index, 'vertex': vertices[normalized_index],
                            'loop_index': loop_index})
        corners = canonical_cycle(corners)
        cycle = [corner['vertex_index'] for corner in corners]
        center = [sum(vertices[v][axis] for v in cycle) / len(cycle) for axis in range(3)]
        for corner in corners:
            loop_index = corner['loop_index']
            loop = mesh.loops[loop_index]
            corner['normal'] = list(mesh.corner_normals[loop_index].vector)
            if custom_normal_attribute is not None and len(custom_normal_attribute.data) == len(mesh.loops):
                corner['customNormal'] = list(custom_normal_attribute.data[loop_index].value)
        records.append({'cycle': cycle, 'center': center, 'smooth': bool(poly.use_smooth),
                        'sourceIndex': source_index,
                        'corners': corners})
    records.sort(key=lambda item: (tuple(item['center']), tuple(item['cycle'])))
    faces = [record['cycle'] for record in records]
    corners = [{'face': record['center'], 'vertex': corner['vertex'], 'normal': corner['normal'],
                **({'customNormal': corner['customNormal']} if 'customNormal' in corner else {})}
               for record in records for corner in record['corners']]
    sharp_edges = [sorted(vertex_map[v] for v in edge.vertices) for edge in mesh.edges if edge.use_edge_sharp]
    sharp_edges.sort()
    result = {
        'verts': vertices,
        'faces': faces,
        'smoothFaces': [record['smooth'] for record in records],
        'sharpEdges': sharp_edges,
        'corners': corners,
    }
    if obj.name != 'UVSphere':
        result['sourceFaceOrder'] = [record['sourceIndex'] for record in records]
    if mesh.has_custom_normals and custom_normal_attribute is not None and len(custom_normal_attribute.data) == len(mesh.loops):
        result['customNormals'] = [[corner['customNormal'] for corner in record['corners']] for record in records]
    return result

def base_snapshot(obj):
    return snapshot(obj)

def case(name, category, obj, operation, settings=None):
    before = base_snapshot(obj)
    operation(obj)
    after = snapshot(obj)
    return {'name': name, 'category': category, 'settings': settings or {}, 'base': before, 'expected': after}

def object_op(name, operator, params=None, category='operator'):
    reset()
    obj = cube()
    activate(obj)
    args = params or {}
    def run(_):
        getattr(bpy.ops.object, operator)(**args)
        bpy.context.view_layer.update()
    return case(name, category, obj, run, args)

def set_all_smooth(obj):
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    obj.data.update()

def angle_case(name, angle, keep=True, source=None):
    reset()
    obj = source() if source else cube()
    activate(obj)
    settings = {'angle': angle, 'keep_sharp_edges': keep}
    return case(name, 'shade_by_angle', obj, lambda _: bpy.ops.object.shade_smooth_by_angle(**settings), settings)

def select_all_edit(obj):
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.context.view_layer.update()

def selected_face_edit(obj):
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    for face in bm.faces:
        face.select = face.index == 0
    bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)

def edit_op(name, operator, category='operator', params=None, selected=True, custom=False):
    reset()
    obj = cube()
    if custom:
        values = []
        for loop in obj.data.loops:
            values.append((0.2, 0.3, 0.9))
        obj.data.normals_split_custom_set(values)
    selected_faces = list(range(len(obj.data.polygons))) if selected else [0]
    if selected:
        select_all_edit(obj)
    else:
        selected_face_edit(obj)
    settings = params or {}
    def run(_):
        getattr(bpy.ops.mesh, operator)(**settings)
        bpy.ops.object.mode_set(mode='OBJECT')
        bpy.context.view_layer.update()
    result = case(name, category, obj, run, settings)
    result['base']['selectedFaces'] = selected_faces
    return result

def weighted_case(name, mode, keep_sharp=False):
    reset()
    obj = beveled_cube()
    set_all_smooth(obj)
    # Keep a reproducible sharp barrier through a high-angle edge and a hand-marked edge.
    if obj.data.edges:
        obj.data.edges[0].use_edge_sharp = True
    obj.data.update()
    settings = {'mode': mode, 'weight': 50, 'thresh': 0.01,
                'keep_sharp': keep_sharp, 'use_face_influence': False}
    before = base_snapshot(obj)
    mod = obj.modifiers.new('Weighted Normal', 'WEIGHTED_NORMAL')
    for key, value in settings.items():
        setattr(mod, key, value)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    evaluated_mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    evaluated.data = evaluated_mesh
    after = snapshot(evaluated)
    evaluated.to_mesh_clear()
    return {'name': name, 'category': 'weighted_normal', 'settings': settings, 'base': before, 'expected': after}

def smooth_angle_modifier_case():
    reset()
    obj = cylinder()
    before = base_snapshot(obj)
    bpy.ops.object.shade_auto_smooth(use_auto_smooth=True, angle=math.radians(30))
    bpy.context.view_layer.update()
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=bpy.context.evaluated_depsgraph_get())
    evaluated.data = mesh
    after = snapshot(evaluated)
    evaluated.to_mesh_clear()
    return {'name': 'object-shade-auto-smooth', 'category': 'auto_smooth',
            'settings': {'angle': math.radians(30), 'use_auto_smooth': True}, 'base': before, 'expected': after}

def modifier_case(name, source, mode, angle=None):
    reset()
    obj = source()
    set_all_smooth(obj)
    before = base_snapshot(obj)
    if mode == 'WEIGHTED_NORMAL':
        mod = obj.modifiers.new(name, mode)
        mod.mode = 'FACE_AREA'
        mod.weight = 50
        mod.thresh = 0.01
        mod.keep_sharp = True
        mod.use_face_influence = False
    else:
        # Blender 5.3 shade_auto_smooth installs its geometry-nodes modifier.
        bpy.ops.object.shade_auto_smooth(use_auto_smooth=True, angle=angle)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    evaluated.data = mesh
    after = snapshot(evaluated)
    evaluated.to_mesh_clear()
    return {'name': name, 'category': 'modifier', 'settings': {'mode': mode, 'angle': angle},
            'base': before, 'expected': after}

def read_glb(path):
    data = open(path, 'rb').read()
    magic, version, length = struct.unpack_from('<III', data, 0)
    offset = 12
    document = None
    binary = b''
    while offset < length:
        chunk_length, chunk_type = struct.unpack_from('<II', data, offset)
        offset += 8
        chunk = data[offset:offset + chunk_length]
        offset += chunk_length
        if chunk_type == 0x4e4f534a:
            document = json.loads(chunk.rstrip(b' \t\r\n\0'))
        elif chunk_type == 0x004e4942:
            binary = chunk
    primitive = document['meshes'][0]['primitives'][0]
    accessors = document['accessors']
    def vectors(semantic):
        accessor = accessors[primitive['attributes'][semantic]]
        view = document['bufferViews'][accessor['bufferView']]
        start = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
        count = accessor['count']
        return [list(struct.unpack_from('<3f', binary, start + i * 12)) for i in range(count)]
    index_accessor = accessors[primitive['indices']]
    index_view = document['bufferViews'][index_accessor['bufferView']]
    index_start = index_view.get('byteOffset', 0) + index_accessor.get('byteOffset', 0)
    index_size = {5123: 2, 5125: 4}[index_accessor['componentType']]
    index_fmt = '<H' if index_size == 2 else '<I'
    indices = [struct.unpack_from(index_fmt, binary, index_start + i * index_size)[0]
               for i in range(index_accessor['count'])]
    positions, normals = vectors('POSITION'), vectors('NORMAL')
    order = sorted(range(len(positions)), key=lambda i: (tuple(positions[i]), tuple(normals[i])))
    remap = {old: new for new, old in enumerate(order)}
    triangles = []
    for i in range(0, len(indices), 3):
        triangle = [remap[vertex] for vertex in indices[i:i + 3]]
        start = triangle.index(min(triangle))
        triangles.append(triangle[start:] + triangle[:start])
    triangles.sort()
    return {'vertexCount': len(positions), 'normalCount': len(normals),
            'positions': [positions[i] for i in order], 'normals': [normals[i] for i in order],
            'indices': [index for triangle in triangles for index in triangle]}

def gltf_case():
    reset()
    obj = cylinder()
    activate(obj)
    set_all_smooth(obj)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(30), keep_sharp_edges=True)
    bpy.context.view_layer.update()
    source = snapshot(obj)
    fd, path = tempfile.mkstemp(suffix='.glb')
    os.close(fd)
    try:
        result = bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
            export_normals=True, export_texcoords=False, export_materials='NONE', export_cameras=False,
            export_lights=False)
        if 'FINISHED' not in result:
            raise RuntimeError('Blender glTF export failed: ' + str(result))
        exported = read_glb(path)
    finally:
        if os.path.exists(path):
            os.unlink(path)
    return {'name': 'gltf-cylinder-smooth-by-angle', 'category': 'gltf', 'base': source,
            'exported': exported}

cases = []
for name, source in [('cube', cube), ('uv-sphere', uv_sphere), ('cylinder', cylinder), ('beveled-cube', beveled_cube)]:
    reset()
    obj = source()
    cases.append({'name': name + '-default', 'category': 'geometry', 'base': base_snapshot(obj), 'expected': snapshot(obj)})

reset()
mixed_bevel = beveled_cube()
mixed_snapshot = snapshot(mixed_bevel)
cases.append({'name': 'beveled-cube-mixed', 'category': 'geometry',
              'base': mixed_snapshot, 'expected': mixed_snapshot})

cases.extend([
    object_op('object-shade-smooth', 'shade_smooth'),
    object_op('object-shade-flat', 'shade_flat'),
    angle_case('object-shade-smooth-by-angle-30', math.radians(30)),
    angle_case('object-shade-smooth-by-angle-60', math.radians(60)),
    edit_op('mesh-faces-shade-smooth', 'faces_shade_smooth'),
    edit_op('mesh-faces-shade-flat', 'faces_shade_flat'),
    edit_op('mesh-set-normals-from-faces', 'set_normals_from_faces'),
    edit_op('mesh-average-normals-custom', 'average_normals', params={'average_type': 'CUSTOM_NORMAL'}),
    edit_op('mesh-average-normals-face-area', 'average_normals', params={'average_type': 'FACE_AREA'}),
    edit_op('mesh-average-normals-corner-angle', 'average_normals', params={'average_type': 'CORNER_ANGLE'}),
    edit_op('mesh-clear-custom-splitnormals', 'customdata_custom_splitnormals_clear', custom=True),
    weighted_case('weighted-normal-face-area', 'FACE_AREA', keep_sharp=True),
    weighted_case('weighted-normal-corner-angle', 'CORNER_ANGLE', keep_sharp=True),
    weighted_case('weighted-normal-face-area-with-angle', 'FACE_AREA_WITH_ANGLE', keep_sharp=True),
    weighted_case('weighted-normal-ignore-sharp', 'FACE_AREA', keep_sharp=False),
    smooth_angle_modifier_case(),
])

# Record both angle thresholds from identical mixed bevel input.
cases.append(angle_case('beveled-cube-smooth-by-angle-30', math.radians(30), source=beveled_cube))
cases.append(angle_case('beveled-cube-smooth-by-angle-60', math.radians(60), source=beveled_cube))

# The Smooth by Angle modifier and the Weighted Normal modifier each have a
# separate Blender stack path; record their evaluated corner normals as well.
cases.append(modifier_case('modifier-smooth-by-angle', cylinder, 'SMOOTH_BY_ANGLE', math.radians(30)))

fixture = {'blender': BLENDER, 'cases': cases, 'gltf': gltf_case()}
with open(OUTPUT, 'w', encoding='utf-8', newline='\n') as stream:
    json.dump(fixture, stream, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(',', ':'))
    stream.write('\n')
print('Wrote', OUTPUT)
