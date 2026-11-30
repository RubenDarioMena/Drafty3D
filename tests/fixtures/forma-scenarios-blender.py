"""Generate deterministic, end-to-end Forma scene references in Blender 5.3.

Run with:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/forma-scenarios-blender.py

The session list is also consumed by tests/forma-scenarios.test.mjs. Every
standard command is dispatched to bpy.ops using its Forma command id and
parameters. ``forma.select``, ``material.new`` and modifier settings are
Forma conveniences, so the small adapter below expresses them through the
matching Blender data API and/or BMesh selection state.
"""
import bpy
import bmesh
import json
import math
from pathlib import Path

OUTPUT = Path(__file__).with_suffix('.json')


def op(operator, **params):
    namespace, name = operator.split('.', 1)
    return getattr(getattr(bpy.ops, namespace), name)(**params)


def tuple_params(value):
    if isinstance(value, list):
        return tuple(tuple_params(item) for item in value)
    if isinstance(value, dict):
        return {key: tuple_params(item) for key, item in value.items()}
    return value


def element_center(element, domain):
    if domain == 'VERT':
        return element.co.copy()
    if domain == 'EDGE':
        return (element.verts[0].co + element.verts[1].co) * 0.5
    return element.calc_center_median()


def selected_indices(elements, domain, selector):
    if 'extreme' in selector:
        axis = 'xyz'.index(selector['extreme']['axis'])
        centers = [element_center(element, domain) for element in elements]
        values = [point[axis] for point in centers]
        bound = max(values) if selector['extreme']['side'] == 'MAX' else min(values)
        return [index for index, value in enumerate(values) if abs(value - bound) <= 1e-6]
    if 'nearest' in selector:
        target = selector['nearest']
        centers = [element_center(element, domain) for element in elements]
        distances = [(point.x-target[0])**2 + (point.y-target[1])**2 + (point.z-target[2])**2
                     for point in centers]
        nearest = min(distances)
        return [index for index, distance in enumerate(distances) if abs(distance-nearest) <= 1e-12]
    if selector.get('all'):
        return list(range(len(elements)))
    raise ValueError('Unknown Forma selection selector: ' + repr(selector))


def select_forma(params, selector):
    domain = params.get('domain', 'VERT').upper()
    operation = params.get('operation', 'SET').upper()
    if domain == 'OBJECT':
        names = selector.get('names', [obj.name for obj in bpy.context.scene.objects])
        if names == 'ALL':
            names = [obj.name for obj in bpy.context.scene.objects]
        for obj in bpy.context.scene.objects:
            obj.select_set(obj.name in names)
        active_name = params.get('active')
        bpy.context.view_layer.objects.active = bpy.data.objects.get(active_name) if active_name else None
        return

    obj = bpy.context.view_layer.objects.active
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    elements = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[domain]
    indices = selected_indices(elements, domain, selector)
    if operation == 'SET':
        for elem in bm.verts: elem.select_set(False)
        for elem in bm.edges: elem.select_set(False)
        for elem in bm.faces: elem.select_set(False)
    for index in indices:
        elements[index].select_set(operation != 'SUBTRACT')
    bm.select_flush_mode()
    bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)


def modifier_settings(modifier, settings):
    for key, value in settings.items():
        value = tuple_params(value)
        if modifier.type == 'BEVEL' and key == 'amount':
            key = 'width'
        elif modifier.type == 'BEVEL' and key == 'clamp_overlap':
            key = 'use_clamp_overlap'
        elif modifier.type == 'SOLIDIFY' and key == 'rim_fill':
            key = 'use_rim'
        elif modifier.type == 'MIRROR' and key == 'merge':
            key = 'use_mirror_merge'
        elif modifier.type == 'MIRROR' and key == 'merge_distance':
            key = 'merge_threshold'
        elif modifier.type == 'SIMPLE_DEFORM' and key == 'mode':
            key = 'deform_method'
        elif modifier.type == 'SIMPLE_DEFORM' and key == 'axis':
            key = 'deform_axis'
        elif modifier.type == 'BOOLEAN' and key == 'object' and isinstance(value, str):
            value = bpy.data.objects[value]

        if modifier.type == 'ARRAY' and key.startswith('factor_'):
            offset = list(modifier.relative_offset_displace)
            offset['xyz'.index(key[-1])] = value
            modifier.relative_offset_displace = offset
        elif modifier.type == 'MIRROR' and key.startswith('axis_'):
            axis = 'xyz'.index(key[-1])
            enabled = list(modifier.use_axis)
            enabled[axis] = value
            modifier.use_axis = enabled
        elif modifier.type == 'SIMPLE_DEFORM' and key == 'angle':
            modifier.angle = math.radians(value)
        else:
            setattr(modifier, key, value)


def run_step(step):
    operator = step['operator']
    params = tuple_params(step.get('params', {}))
    if operator == 'forma.select':
        select_forma(step['params'], step['selector'])
    elif operator == 'material.new':
        obj = bpy.context.view_layer.objects.active
        material = bpy.data.materials.new(name=params.get('name', 'Material'))
        obj.data.materials.append(material)
        obj.active_material_index = len(obj.data.materials) - 1
    elif operator == 'object.modifier_add':
        bpy.ops.object.modifier_add(type=params.get('type', 'BEVEL'))
        modifier = bpy.context.view_layer.objects.active.modifiers[-1]
        if params.get('name'):
            modifier.name = params['name']
        modifier_settings(modifier, params.get('settings', {}))
    elif operator == 'object.modifier_set_property':
        obj = bpy.context.view_layer.objects.active
        modifier = obj.modifiers.get(params['modifier'])
        prop = params['property']
        value = params.get('value')
        if modifier.type == 'BEVEL' and prop == 'amount':
            prop = 'width'
        elif modifier.type == 'BEVEL' and prop == 'clamp_overlap':
            prop = 'use_clamp_overlap'
        elif modifier.type == 'SIMPLE_DEFORM' and prop == 'mode':
            prop = 'deform_method'
        elif modifier.type == 'SIMPLE_DEFORM' and prop == 'axis':
            prop = 'deform_axis'
        elif modifier.type == 'SIMPLE_DEFORM' and prop == 'angle':
            value = math.radians(value)
        setattr(modifier, prop, tuple_params(value))
    elif operator == 'object.shape_key_set_property':
        obj = bpy.context.view_layer.objects.active
        block = obj.data.shape_keys.key_blocks[params['key']]
        setattr(block, params['property'], params.get('value'))
    else:
        op(operator, **params)


def clear_scene():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.materials):
        for datablock in list(datablocks):
            if datablock.users == 0:
                datablocks.remove(datablock)


def canonical_cycle(points):
    """Normalize a polygon's starting corner while preserving its winding."""
    rotations = [points[offset:] + points[:offset] for offset in range(len(points))]
    return min(rotations)


def step(operator, params=None, selector=None):
    result = {'operator': operator, 'params': params or {}}
    if selector is not None:
        result['selector'] = selector
    return result


def sessions():
    chair = [
        step('mesh.primitive_cube_add', {'size': 2}),
        step('transform.resize', {'value': [.9, .9, .14]}),
        step('transform.translate', {'value': [0, 0, 1]}),
        step('object.transform_apply', {'location': False, 'rotation': False, 'scale': True}),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('mesh.select_mode', {'type': 'FACE'}),
        step('forma.select', {'domain': 'FACE', 'operation': 'SET'},
             {'extreme': {'axis': 'z', 'side': 'MAX'}}),
        step('mesh.inset', {'thickness': .18, 'depth': 0, 'use_individual': False}),
        step('mesh.extrude_region_move', {'TRANSFORM_OT_translate': {'value': [0, 0, -.035]}}),
        step('object.mode_set', {'mode': 'OBJECT'}),
        step('object.modifier_add', {'type': 'BEVEL', 'name': 'Seat Edges',
                                     'settings': {'amount': .025, 'segments': 2, 'clamp_overlap': False}}),
        step('object.modifier_apply', {'modifier': 'Seat Edges'}),
    ]
    chair_parts = [
        ([.70, .70, .50], [.13, .13, .50]),
        ([-.70, .70, .50], [.13, .13, .50]),
        ([.70, -.70, .50], [.13, .13, .50]),
        ([-.70, -.70, .50], [.13, .13, .50]),
        ([0, -.73, 1.65], [.82, .13, .65]),
    ]
    for location, scale in chair_parts:
        chair.extend([step('mesh.primitive_cube_add', {'size': 2, 'location': location}),
                      step('transform.resize', {'value': scale})])
    chair.extend([
        step('forma.select', {'domain': 'OBJECT', 'operation': 'SET', 'active': 'Cube'}, {'names': 'ALL'}),
        step('object.join'),
    ])

    mug = [
        step('mesh.primitive_cylinder_add', {'vertices': 16, 'radius': .65, 'depth': 1.4,
                                            'end_fill_type': 'NGON'}),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('mesh.select_mode', {'type': 'FACE'}),
        step('forma.select', {'domain': 'FACE', 'operation': 'SET'},
             {'extreme': {'axis': 'z', 'side': 'MAX'}}),
        step('mesh.delete', {'type': 'ONLY_FACE'}),
        step('object.mode_set', {'mode': 'OBJECT'}),
        step('object.modifier_add', {'type': 'SOLIDIFY', 'name': 'Ceramic Wall',
                                     'settings': {'thickness': .075, 'offset': -1, 'rim_fill': True}}),
        step('object.modifier_apply', {'modifier': 'Ceramic Wall'}),
        step('mesh.primitive_torus_add', {'major_segments': 16, 'minor_segments': 8,
                                          'major_radius': .45, 'minor_radius': .07,
                                          'location': [.75, 0, 0], 'rotation': [math.pi/2, 0, 0]}),
        step('forma.select', {'domain': 'OBJECT', 'operation': 'SET', 'active': 'Cylinder'}, {'names': 'ALL'}),
        step('object.join'),
    ]

    table = [
        step('mesh.primitive_cube_add', {'size': 2, 'location': [0, 0, 1.5]}),
        step('transform.resize', {'value': [1.5, 1.2, .12]}),
        step('mesh.primitive_cube_add', {'size': 2}),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('transform.resize', {'value': [.15, .15, .615]}),
        step('transform.translate', {'value': [.75, .65, .765]}),
        step('object.mode_set', {'mode': 'OBJECT'}),
        step('object.modifier_add', {'type': 'ARRAY', 'name': 'Opposite Leg',
                                     'settings': {'count': 2, 'factor_x': -5, 'factor_y': 0, 'factor_z': 0}}),
        step('object.modifier_add', {'type': 'MIRROR', 'name': 'Far Legs',
                                     'settings': {'axis_x': False, 'axis_y': True, 'axis_z': False,
                                                  'merge': True, 'merge_distance': .001}}),
    ]

    terrain = [
        step('mesh.primitive_grid_add', {'x_subdivisions': 4, 'y_subdivisions': 4, 'size': 2}),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('mesh.select_mode', {'type': 'VERT'}),
        step('mesh.subdivide', {'number_cuts': 1, 'smoothness': 0}),
        step('forma.select', {'domain': 'VERT', 'operation': 'SET'}, {'nearest': [0, 0, 0]}),
        step('transform.translate', {'value': [0, 0, .6], 'orient_type': 'GLOBAL',
                                     'use_proportional_edit': True, 'proportional_size': 1.4,
                                     'proportional_edit_falloff': 'SMOOTH',
                                     'use_proportional_connected': True}),
    ]

    proportional_bent_grid = [
        step('mesh.primitive_grid_add', {'x_subdivisions': 2, 'y_subdivisions': 2, 'size': 2}),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('mesh.select_mode', {'type': 'VERT'}),
        step('forma.select', {'domain': 'VERT', 'operation': 'SET'}, {'nearest': [1, 1, 0]}),
        step('transform.translate', {'value': [0, 0, .8]}),
        step('forma.select', {'domain': 'VERT', 'operation': 'SET'}, {'nearest': [-1, -1, 0]}),
        step('transform.translate', {'value': [0, 0, .6], 'orient_type': 'GLOBAL',
                                     'use_proportional_edit': True, 'proportional_size': 3,
                                     'proportional_edit_falloff': 'SMOOTH',
                                     'use_proportional_connected': True}),
    ]

    vase = [
        step('mesh.primitive_circle_add', {'vertices': 12, 'radius': .36, 'fill_type': 'NOTHING'}),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('mesh.select_mode', {'type': 'VERT'}),
        step('mesh.select_all', {'action': 'SELECT'}),
        step('transform.rotate', {'value': math.pi/2, 'orient_axis': 'Y'}),
        step('transform.translate', {'value': [.48, 0, 0]}),
        step('mesh.spin', {'angle': math.tau, 'axis': [0, 0, 1], 'center': [0, 0, 0],
                           'steps': 16, 'use_auto_merge': True}),
        step('object.mode_set', {'mode': 'OBJECT'}),
        step('object.shade_smooth_by_angle', {'angle': math.pi/6, 'keep_sharp_edges': True}),
    ]

    materials_shape = [
        step('mesh.primitive_cube_add', {'size': 2}),
        step('material.new', {'name': 'Glaze'}),
        step('material.new', {'name': 'Inlay'}),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('mesh.select_mode', {'type': 'FACE'}),
        step('forma.select', {'domain': 'FACE', 'operation': 'SET'},
             {'extreme': {'axis': 'z', 'side': 'MAX'}}),
        step('object.material_slot_assign'),
        step('object.mode_set', {'mode': 'OBJECT'}),
        step('object.modifier_add', {'type': 'SIMPLE_DEFORM', 'name': 'Twist Relief',
                                     'settings': {'mode': 'TWIST', 'axis': 'Z', 'angle': 40}}),
        step('object.modifier_apply_as_shapekey', {'modifier': 'Twist Relief'}),
        step('object.shape_key_set_property', {'key': 'Twist Relief', 'property': 'value', 'value': .65}),
    ]

    boolean = [
        step('mesh.primitive_cube_add', {'size': 2}),
        step('mesh.primitive_cube_add', {'size': 1.2, 'location': [.5, 0, 0]}),
        step('object.transform_apply', {'location': True, 'rotation': True, 'scale': True}),
        step('forma.select', {'domain': 'OBJECT', 'operation': 'SET', 'active': 'Cube'}, {'names': 'ALL'}),
        step('object.modifier_add', {'type': 'BOOLEAN', 'name': 'Door Cutout',
                                     'settings': {'object': 'Cube.001', 'operation': 'DIFFERENCE',
                                                  'solver': 'EXACT'}}),
    ]

    join_separate = [
        step('mesh.primitive_cube_add', {'size': .8, 'location': [-1.1, 0, 0]}),
        step('mesh.primitive_cube_add', {'size': .6, 'location': [0, 0, .2]}),
        step('mesh.primitive_uv_sphere_add', {'segments': 12, 'ring_count': 8, 'radius': .45,
                                              'location': [1.1, 0, 0]}),
        step('forma.select', {'domain': 'OBJECT', 'operation': 'SET', 'active': 'Cube'}, {'names': 'ALL'}),
        step('object.join'),
        step('object.mode_set', {'mode': 'EDIT'}),
        step('mesh.select_all', {'action': 'SELECT'}),
        step('mesh.separate', {'type': 'LOOSE'}),
    ]

    return [
        {'name': 'low-poly-chair', 'steps': chair},
        {'name': 'hollow-mug-with-handle', 'steps': mug},
        {'name': 'array-mirror-table', 'steps': table},
        {'name': 'proportional-terrain', 'steps': terrain},
        {'name': 'proportional-bent-grid', 'steps': proportional_bent_grid},
        {'name': 'spun-vase-smooth-by-angle', 'steps': vase},
        {'name': 'face-material-and-shape-key', 'steps': materials_shape},
        {'name': 'two-object-boolean', 'steps': boolean},
        {'name': 'join-and-separate-loose-parts', 'steps': join_separate},
    ]


def object_record(obj, depsgraph):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        mesh.calc_loop_triangles()
        triangles = sorted(canonical_cycle([
            [float(mesh.vertices[index].co[axis]) for axis in range(3)]
            for index in triangle.vertices
        ]) for triangle in mesh.loop_triangles)
        counts = {}
        for triangle in mesh.loop_triangles:
            material = mesh.polygons[triangle.polygon_index].material_index
            counts[str(material)] = counts.get(str(material), 0) + 1
        keys = obj.data.shape_keys.key_blocks if obj.data.shape_keys else []
        return {
            'name': obj.name,
            'location': [float(value) for value in obj.location],
            'rotation': [float(value) for value in obj.rotation_euler],
            'scale': [float(value) for value in obj.scale],
            'selected': bool(obj.select_get()),
            'active': bpy.context.view_layer.objects.active is obj,
            'mesh': {
            'triangles': triangles,
            'faces': sorted(canonical_cycle([
                [float(mesh.vertices[index].co[axis]) for axis in range(3)]
                for index in polygon.vertices
            ]) for polygon in mesh.polygons),
                'triangleMaterials': counts,
                'vertices': len(mesh.vertices),
                'edges': len(mesh.edges),
                'polygons': len(mesh.polygons),
                'materialIndices': [int(poly.material_index) for poly in obj.data.polygons],
                'materialSlots': [material.name if material else None for material in obj.data.materials],
                'shapeKeys': [{'name': key.name, 'value': float(key.value)} for key in keys],
            },
        }
    finally:
        evaluated.to_mesh_clear()


def main():
    records = []
    for scenario in sessions():
        clear_scene()
        for command in scenario['steps']:
            run_step(command)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        objects = sorted((object_record(obj, depsgraph) for obj in bpy.context.scene.objects
                          if obj.type == 'MESH'), key=lambda item: item['name'])
        records.append({
            'name': scenario['name'],
            'steps': scenario['steps'],
            'mode': bpy.context.object.mode.upper() if bpy.context.object else 'OBJECT',
            'active': bpy.context.view_layer.objects.active.name if bpy.context.view_layer.objects.active else None,
            'selected': sorted(obj.name for obj in bpy.context.scene.objects if obj.select_get()),
            'objects': objects,
        })
    output = {'blender': bpy.app.version_string, 'scenarios': records}
    OUTPUT.write_text(json.dumps(output, separators=(',', ':'), sort_keys=True, allow_nan=False), encoding='utf-8')
    print('Wrote', OUTPUT, 'bytes:', OUTPUT.stat().st_size)


if __name__ == '__main__':
    main()
