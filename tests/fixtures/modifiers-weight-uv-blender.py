# Blender 5.3 reference data for weight, UV and Hook modifiers.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/modifiers-weight-uv-blender.py
import bpy, json, math, os
from mathutils import Vector


def clear():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.cameras):
        for data in list(block):
            block.remove(data)


def transform_data(obj):
    return {
        'location': [float(v) for v in obj.location],
        'rotation': [float(math.degrees(v)) for v in obj.rotation_euler],
        'scale': [float(v) for v in obj.scale],
    }


def raw_mesh(mesh):
    return {
        'verts': [[float(c) for c in v.co] for v in mesh.vertices],
        'edges': sorted(sorted(e.vertices) for e in mesh.edges),
        'faces': [face for face, _ in canonical_face_rows(mesh)],
    }


def canonical_face(face):
    face = list(face)
    return min(face[index:] + face[:index] for index in range(len(face)))


def canonical_face_rows(mesh):
    return sorted((canonical_face(polygon.vertices), polygon) for polygon in mesh.polygons)


def source(kind):
    clear()
    if kind == 'grid':
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=4, y_subdivisions=4, size=2)
    elif kind == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=1)
    else:
        bpy.ops.mesh.primitive_cube_add(size=2)
    obj = bpy.context.object
    obj.name = 'Source'
    obj.data.name = 'SourceMesh'
    transforms = {
        'grid': ((0.35, -0.25, 0.4), (9, 13, -7), (1.15, 0.82, 1.28)),
        'sphere': ((-0.45, 0.3, 0.65), (-11, 17, 6), (0.88, 1.12, 0.93)),
        'cube': ((0.6, 0.2, -0.15), (14, -8, 21), (0.9, 1.2, 0.75)),
    }
    loc, rot, scale = transforms[kind]
    obj.location = loc
    obj.rotation_euler = tuple(math.radians(v) for v in rot)
    obj.scale = scale
    groups = [obj.vertex_groups.new(name=name) for name in ('A', 'B', 'Mask')]
    for index, vertex in enumerate(obj.data.vertices):
        x, y, z = vertex.co
        wa = min(0.94, max(0.06, 0.17 + (index % 7) * 0.105 + 0.035 * (x + y + z)))
        wb = min(0.93, max(0.07, 0.82 - (index % 6) * 0.115 + 0.025 * (x - y + z)))
        wm = min(0.9, max(0.1, 0.2 + ((index * 3) % 8) * 0.095))
        if index % 5 != 0:
            groups[0].add([index], wa, 'REPLACE')
        if index % 4 != 1:
            groups[1].add([index], wb, 'REPLACE')
        if index % 3 != 0:
            groups[2].add([index], wm, 'REPLACE')
    layer = obj.data.uv_layers.get('UVMap') or obj.data.uv_layers.new(name='UVMap')
    for face_index, (face, polygon) in enumerate(canonical_face_rows(obj.data)):
        original_face = list(polygon.vertices)
        offset = next(index for index in range(len(original_face))
                      if original_face[index:] + original_face[:index] == face)
        loop_indices = list(polygon.loop_indices)
        loop_indices = loop_indices[offset:] + loop_indices[:offset]
        for corner_index, loop_index in enumerate(loop_indices):
            vertex = obj.data.vertices[obj.data.loops[loop_index].vertex_index].co
            layer.data[loop_index].uv = (0.23 + 0.19 * vertex.x + 0.031 * face_index + 0.007 * corner_index,
                                         0.41 + 0.17 * vertex.y - 0.023 * face_index + 0.005 * corner_index)
    obj.data.uv_layers.active = layer
    obj.data.update()
    return obj


def empty(name, location, rotation=(0, 0, 0), scale=(1, 1, 1)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = tuple(math.radians(v) for v in rotation)
    obj.scale = scale
    return obj


def target_cube(name='TargetGeometry'):
    bpy.ops.mesh.primitive_cube_add(size=1.4, location=(1.3, -0.6, 0.45))
    obj = bpy.context.object
    obj.name = name
    obj.data.name = name + 'Mesh'
    obj.rotation_euler = tuple(math.radians(v) for v in (17, -12, 24))
    obj.scale = (1.1, 0.75, 1.25)
    return obj


def camera(name, kind, location, focus, ortho_scale=4.6):
    data = bpy.data.cameras.new(name + 'Data')
    data.type = kind
    data.lens = 42
    data.sensor_width = 31
    data.sensor_fit = 'AUTO'
    data.ortho_scale = ortho_scale
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = (Vector(focus) - obj.location).to_track_quat('-Z', 'Y').to_euler()
    return obj


def camera_data(obj):
    return {
        'type': obj.data.type,
        'lens': float(obj.data.lens),
        'sensor_width': float(obj.data.sensor_width),
        'sensor_height': float(obj.data.sensor_height),
        'sensor_fit': obj.data.sensor_fit,
        'ortho_scale': float(obj.data.ortho_scale),
        'shift_x': float(obj.data.shift_x),
        'shift_y': float(obj.data.shift_y),
    }


def target_data(obj):
    result = {'name': obj.name, 'transform': transform_data(obj)}
    if obj.type == 'MESH':
        result['mesh'] = raw_mesh(obj.data)
        result['world_verts'] = [[float(c) for c in (obj.matrix_world @ v.co)] for v in obj.data.vertices]
    if obj.type == 'CAMERA':
        result['camera'] = camera_data(obj)
    return result


def evaluated_weights(evaluated, names):
    result = []
    for vertex in evaluated.data.vertices:
        weights = {}
        for name in names:
            group = evaluated.vertex_groups.get(name)
            found = next((entry.weight for entry in vertex.groups if group and entry.group == group.index), None)
            weights[name] = None if found is None else float(found)
        result.append({'vertex_position': [float(c) for c in vertex.co], 'weights': weights})
    return result


def evaluated_uvs(mesh, name):
    layer = mesh.uv_layers.get(name)
    if not layer:
        return []
    result = []
    for face, polygon in canonical_face_rows(mesh):
        center = [float(v) for v in polygon.center]
        original_face = list(polygon.vertices)
        offset = next(index for index in range(len(original_face))
                      if original_face[index:] + original_face[:index] == face)
        loop_indices = list(polygon.loop_indices)
        loop_indices = loop_indices[offset:] + loop_indices[:offset]
        corners = []
        for loop_index in loop_indices:
            loop = mesh.loops[loop_index]
            corners.append({'vertex_position': [float(v) for v in mesh.vertices[loop.vertex_index].co],
                            'uv': [float(v) for v in layer.data[loop_index].uv]})
        result.append({'face_position': center, 'corners': corners})
    return result


def cases():
    result = []
    for falloff in ['LINEAR', 'SHARP', 'SMOOTH', 'ROOT', 'ICON_SPHERECURVE', 'STEP']:
        result.append((f'weight-edit-{falloff.lower()}', 'grid', 'VERTEX_WEIGHT_EDIT', {
            'vertex_group': 'A', 'falloff_type': falloff, 'invert_falloff': False,
            'default_weight': 0.36, 'use_add': False, 'add_threshold': 0.24,
            'use_remove': False, 'remove_threshold': 0.09, 'normalize': False,
            'mask_constant': 0.73,
            'mask_vertex_group': 'Mask', 'invert_mask_vertex_group': False,
        }))
    result.append(('weight-edit-add-remove-mask-inverted', 'grid', 'VERTEX_WEIGHT_EDIT', {
        'vertex_group': 'A', 'falloff_type': 'ROOT', 'invert_falloff': True,
        'default_weight': 0.61, 'use_add': True, 'add_threshold': 0.42,
        'use_remove': True, 'remove_threshold': 0.19, 'normalize': False,
        'mask_constant': 0.67,
        'mask_vertex_group': 'Mask', 'invert_mask_vertex_group': True,
    }))
    result.append(('weight-edit-normalize', 'grid', 'VERTEX_WEIGHT_EDIT', {
        'vertex_group': 'A', 'falloff_type': 'LINEAR', 'invert_falloff': False,
        'default_weight': 0.4, 'use_add': False, 'add_threshold': 0.01,
        'use_remove': False, 'remove_threshold': 0.01, 'normalize': True,
        'mask_constant': 1.0,
        'mask_vertex_group': '', 'invert_mask_vertex_group': False,
    }))
    result.append(('weight-edit-random', 'grid', 'VERTEX_WEIGHT_EDIT', {
        'vertex_group': 'A', 'falloff_type': 'RANDOM', 'invert_falloff': False,
        'default_weight': 0.4, 'use_add': False, 'add_threshold': 0.01,
        'use_remove': False, 'remove_threshold': 0.01, 'normalize': True,
        'mask_constant': 1.0, 'mask_vertex_group': '', 'invert_mask_vertex_group': False,
    }))
    for mode in ['SET', 'ADD', 'SUB', 'MUL', 'DIV', 'DIF', 'AVG', 'MIN', 'MAX']:
        result.append((f'weight-mix-{mode.lower()}', 'sphere', 'VERTEX_WEIGHT_MIX', {
            'vertex_group_a': 'A', 'vertex_group_b': 'B', 'default_weight_a': 0.27,
            'default_weight_b': 0.63, 'mix_mode': mode, 'mix_set': 'ALL',
            'normalize': False, 'mask_constant': 0.81, 'mask_vertex_group': 'Mask',
        }))
    for mix_set in ['ALL', 'A', 'B', 'OR', 'AND']:
        result.append((f'weight-mix-set-{mix_set.lower()}', 'sphere', 'VERTEX_WEIGHT_MIX', {
            'vertex_group_a': 'A', 'vertex_group_b': 'B', 'default_weight_a': 0.18,
            'default_weight_b': 0.77, 'mix_mode': 'ADD', 'mix_set': mix_set,
            'normalize': False, 'mask_constant': 0.69, 'mask_vertex_group': 'Mask',
        }))
    result.append(('weight-mix-normalize-invert-mask', 'cube', 'VERTEX_WEIGHT_MIX', {
        'vertex_group_a': 'A', 'vertex_group_b': 'B', 'default_weight_a': 0.33,
        'default_weight_b': 0.58, 'mix_mode': 'AVG', 'mix_set': 'ALL',
        'normalize': True, 'mask_constant': 0.78, 'mask_vertex_group': 'Mask',
        'invert_mask_vertex_group': True,
    }))
    for name, mode, geometry, falloff in [
        ('object', 'OBJECT', ['VERTEX'], 'SMOOTH'),
        ('vertex', 'GEOMETRY', ['VERTEX'], 'LINEAR'),
        ('random', 'GEOMETRY', ['VERTEX'], 'RANDOM'),
        ('edge', 'GEOMETRY', ['EDGE'], 'SHARP'),
        ('face', 'GEOMETRY', ['FACE'], 'ROOT'),
        ('vertex-face', 'GEOMETRY', ['VERTEX', 'FACE'], 'ICON_SPHERECURVE'),
    ]:
        result.append((f'weight-proximity-{name}', 'grid', 'VERTEX_WEIGHT_PROXIMITY', {
            'target': 'TargetGeometry', 'vertex_group': 'A', 'proximity_mode': mode,
            'proximity_geometry': geometry, 'min_dist': 0.17, 'max_dist': 2.35,
            'falloff_type': falloff, 'invert_falloff': name == 'edge', 'normalize': False,
            'mask_constant': 0.74, 'mask_vertex_group': 'Mask', 'invert_mask_vertex_group': name == 'face',
        }))
    result.append(('weight-proximity-step-reversed-distance', 'grid', 'VERTEX_WEIGHT_PROXIMITY', {
        'target': 'TargetGeometry', 'vertex_group': 'A', 'proximity_mode': 'GEOMETRY',
        'proximity_geometry': ['VERTEX'], 'min_dist': 2.1, 'max_dist': 0.13,
        'falloff_type': 'STEP', 'invert_falloff': False, 'normalize': False,
        'mask_constant': 0.87, 'mask_vertex_group': '',
    }))
    result.append(('weight-proximity-object-normalize', 'grid', 'VERTEX_WEIGHT_PROXIMITY', {
        'target': 'TargetGeometry', 'vertex_group': 'A', 'proximity_mode': 'OBJECT',
        'proximity_geometry': ['VERTEX'], 'min_dist': 0.13, 'max_dist': 2.1,
        'falloff_type': 'ROOT', 'invert_falloff': False, 'normalize': True,
        'mask_constant': 0.88, 'mask_vertex_group': '', 'invert_mask_vertex_group': False,
    }))
    for name, kind, scale in [('perspective', 'PERSP', (1.15, 0.78)), ('orthographic', 'ORTHO', (0.83, 1.21))]:
        result.append((f'uv-project-{name}', 'cube' if name == 'orthographic' else 'sphere', 'UV_PROJECT', {
            'projectors': ['Projector0' if kind == 'PERSP' else 'Projector1'],
            'aspect_x': 1.23, 'aspect_y': 0.91,
            'scale_x': scale[0], 'scale_y': scale[1], 'uv_layer': 'UVMap',
        }))
    result.append(('uv-project-three-projectors', 'grid', 'UV_PROJECT', {
        'projectors': ['Projector0', 'Projector1', 'Projector2'], 'aspect_x': 0.87,
        'aspect_y': 1.19, 'scale_x': 0.91, 'scale_y': 1.14, 'uv_layer': 'UVMap',
    }))
    result.append(('uv-project-three-projectors-cube', 'cube', 'UV_PROJECT', {
        'projectors': ['Projector0', 'Projector1', 'Projector2'], 'aspect_x': 1.17,
        'aspect_y': 0.84, 'scale_x': 0.93, 'scale_y': 1.08, 'uv_layer': 'UVMap',
    }))
    result.append(('uv-warp-xy-group', 'grid', 'UV_WARP', {
        'object_from': 'WarpFrom', 'object_to': 'WarpTo', 'center': [0.31, 0.42],
        'axis_u': 'X', 'axis_v': 'Y', 'offset': [0.13, -0.08], 'scale': [1.17, 0.76],
        'rotation': 0.31, 'vertex_group': 'Mask', 'invert_vertex_group': False, 'uv_layer': 'UVMap',
    }))
    result.append(('uv-warp-xz-inverted', 'cube', 'UV_WARP', {
        'object_from': 'WarpFrom', 'object_to': 'WarpTo', 'center': [0.47, 0.36],
        'axis_u': 'X', 'axis_v': 'Z', 'offset': [-0.09, 0.16], 'scale': [0.82, 1.23],
        'rotation': -0.27, 'vertex_group': 'Mask', 'invert_vertex_group': True, 'uv_layer': 'UVMap',
    }))
    for falloff in ['NONE', 'SMOOTH', 'SHARP', 'ROOT', 'LINEAR', 'SPHERE', 'INVERSE_SQUARE', 'CONSTANT']:
        result.append((f'hook-{falloff.lower()}', 'grid', 'HOOK', {
            'object': 'HookTarget', 'center': [0.0, 0.0, 0.0], 'falloff_type': falloff,
            'falloff_radius': 0.75, 'use_falloff_uniform': falloff in ('ROOT', 'INVERSE_SQUARE'),
            'strength': 0.73, 'vertex_indices': list(range(16)), 'vertex_group': 'Mask',
            'invert_vertex_group': False,
        }))
    result.append(('hook-root-nonuniform-scale', 'grid', 'HOOK', {
        'object': 'HookTarget', 'center': [0.0, 0.0, 0.0], 'falloff_type': 'ROOT',
        'falloff_radius': 0.75, 'use_falloff_uniform': False, 'strength': 0.73,
        'vertex_indices': list(range(16)), 'vertex_group': 'Mask', 'invert_vertex_group': False,
    }))
    return result


out = {
    'blender': bpy.app.version_string,
    'note': 'Full Python float precision; mesh positions are local and object transforms are stored separately. UVs are recorded per face center and corner vertex position.',
    'cases': [],
}

for name, kind, modifier_type, settings in cases():
    obj = source(kind)
    targets = []
    if modifier_type == 'VERTEX_WEIGHT_PROXIMITY':
        target = target_cube()
        targets.append(target)
    elif modifier_type == 'UV_PROJECT':
        focus = Vector(obj.location)
        positions = [focus + Vector((0, -6, 2.8)), focus + Vector((4.3, -4.2, 2.1)), focus + Vector((-4.1, -3.6, 2.7))]
        kinds = ['PERSP', 'ORTHO', 'PERSP']
        for i, (location, camera_type) in enumerate(zip(positions, kinds)):
            targets.append(camera('Projector' + str(i), camera_type, location, focus, 4.2 + i * 0.45))
    elif modifier_type == 'UV_WARP':
        targets.extend([empty('WarpFrom', (-0.8, 0.4, 0.6), (11, -7, 13), (1.1, 0.9, 1.2)),
                        empty('WarpTo', (0.5, -0.3, 0.25), (-8, 19, 31), (0.85, 1.25, 0.92))])
    elif modifier_type == 'HOOK':
        hook_scale = tuple(obj.scale[i] * factor for i, factor in enumerate((0.74, 1.27, 0.86)))
        target = empty('HookTarget', obj.location, tuple(math.degrees(v) for v in obj.rotation_euler), hook_scale)
        # This is the same inverse relationship installed by hook_add_selob.
        bpy.context.view_layer.update()
        inverse = target.matrix_world.inverted() @ obj.matrix_world
        target.location.x += 0.43
        settings['matrix_inverse'] = [[float(inverse[row][col]) for col in range(4)] for row in range(4)]
        targets.append(target)

    if modifier_type == 'UV_PROJECT':
        settings['projectors_data'] = [t.name for t in targets]
    bpy.context.view_layer.update()
    base = raw_mesh(obj.data)
    base['transform'] = transform_data(obj)
    base['object_name'] = obj.name
    base['world_verts'] = [[float(c) for c in (obj.matrix_world @ v.co)] for v in obj.data.vertices]
    base['vertex_groups'] = [g.name for g in obj.vertex_groups]
    base['vertex_group_weights'] = {
        group.name: [{'vertex_position': [float(c) for c in vertex.co],
                      'weight': next((float(entry.weight) for entry in vertex.groups
                                      if entry.group == group.index), None)}
                     for vertex in obj.data.vertices]
        for group in obj.vertex_groups
    }
    uv_faces = []
    for face, polygon in canonical_face_rows(obj.data):
        original_face = list(polygon.vertices)
        offset = next(index for index in range(len(original_face))
                      if original_face[index:] + original_face[:index] == face)
        loop_indices = list(polygon.loop_indices)
        loop_indices = loop_indices[offset:] + loop_indices[:offset]
        uv_faces.append([list(map(float, obj.data.uv_layers['UVMap'].data[loop].uv))
                         for loop in loop_indices])
    base['uv_layers'] = {'UVMap': uv_faces}

    modifier = obj.modifiers.new(name=settings.get('modifier_name', modifier_type.title()), type=modifier_type)
    if modifier_type == 'UV_PROJECT':
        modifier.projector_count = len(settings['projectors'])
        for i, projector_name in enumerate(settings['projectors']):
            modifier.projectors[i].object = bpy.data.objects[projector_name]
    if modifier_type == 'UV_WARP':
        modifier.object_from = bpy.data.objects[settings['object_from']]
        modifier.object_to = bpy.data.objects[settings['object_to']]
    if modifier_type == 'HOOK':
        modifier.object = bpy.data.objects[settings['object']]
        modifier.vertex_indices_set(settings['vertex_indices'])
        modifier.matrix_inverse = settings['matrix_inverse']
    if modifier_type == 'VERTEX_WEIGHT_PROXIMITY':
        modifier.target = bpy.data.objects[settings['target']]
        modifier.proximity_geometry = set(settings['proximity_geometry'])
    for key, value in settings.items():
        if key in ('projectors', 'projectors_data', 'object_from', 'object_to', 'object', 'vertex_indices',
                   'matrix_inverse', 'target', 'proximity_geometry', 'modifier_name'):
            continue
        if hasattr(modifier, key):
            setattr(modifier, key, value)

    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    evaluated_mesh = evaluated.to_mesh()
    output = {'positions': [[float(c) for c in v.co] for v in evaluated_mesh.vertices]}
    if modifier_type.startswith('VERTEX_WEIGHT_'):
        output['weights'] = evaluated_weights(evaluated, ['A', 'B', 'Mask'])
    if modifier_type in ('UV_PROJECT', 'UV_WARP'):
        output['uvs'] = evaluated_uvs(evaluated_mesh, settings.get('uv_layer') or 'UVMap')
    targets_json = [target_data(target) for target in targets]
    stored_settings = {key: value for key, value in settings.items() if key != 'projectors_data'}
    out['cases'].append({
        'name': name, 'modifier': modifier_type, 'kind': kind,
        'modifier_name': modifier.name,
        'settings': stored_settings, 'base': base, 'targets': targets_json, 'evaluated': output,
    })
    print('CASE', name, len(base['verts']), 'verts')
    evaluated.to_mesh_clear()

path = os.path.join(os.path.dirname(__file__), 'modifiers-weight-uv-blender.json')
with open(path, 'w') as file:
    json.dump(out, file, indent=1, sort_keys=False)
    file.write('\n')
