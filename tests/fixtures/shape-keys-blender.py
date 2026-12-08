import bpy
import bmesh
import json
from pathlib import Path


BASE = [(-1.0, 0.0, 0.0), (1.0, 0.0, 0.0), (-1.0, 1.0, 0.0), (1.0, 1.0, 0.0)]
CUBE = [(-1.0, -1.0, -1.0), (-1.0, -1.0, 1.0), (-1.0, 1.0, -1.0),
        (-1.0, 1.0, 1.0), (1.0, -1.0, -1.0), (1.0, -1.0, 1.0),
        (1.0, 1.0, -1.0), (1.0, 1.0, 1.0)]


def fresh(vertices=BASE):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    mesh = bpy.data.meshes.new('ShapeFixtureMesh')
    mesh.from_pydata(vertices, [], [])
    mesh.update()
    obj = bpy.data.objects.new('ShapeFixture', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def coords(key):
    return [[float(axis) for axis in point.co] for point in key.data]


def blocks(obj):
    shape_keys = obj.data.shape_keys
    if shape_keys is None:
        return []
    return [{
        'name': key.name,
        'coordinates': coords(key),
        'value': float(key.value),
        'slider_min': float(key.slider_min),
        'slider_max': float(key.slider_max),
        'relative_key': key.relative_key.name,
        'vertex_group': key.vertex_group,
        'mute': bool(key.mute),
        'interpolation': key.interpolation,
        'frame': float(key.frame),
    } for key in shape_keys.key_blocks]


def mesh_coords(obj):
    return [[float(axis) for axis in vertex.co] for vertex in obj.data.vertices]


def group_weights(obj):
    result = {}
    for group in obj.vertex_groups:
        values = []
        for index in range(len(obj.data.vertices)):
            try:
                values.append(float(group.weight(index)))
            except RuntimeError:
                values.append(None)
        result[group.name] = values
    return result


def evaluated(obj):
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated_obj = obj.evaluated_get(depsgraph)
    mesh = evaluated_obj.to_mesh()
    result = [[float(axis) for axis in vertex.co] for vertex in mesh.vertices]
    evaluated_obj.to_mesh_clear()
    return result


def add_block(obj):
    bpy.ops.object.shape_key_add(from_mix=False)


def choose_vertices(obj, selected):
    bpy.ops.object.mode_set(mode='EDIT')
    edit_mesh = bmesh.from_edit_mesh(obj.data)
    edit_mesh.verts.ensure_lookup_table()
    for index, vertex in enumerate(edit_mesh.verts):
        vertex.select_set(index in selected)
    bmesh.update_edit_mesh(obj.data)


def finish_edit(obj):
    bpy.ops.object.mode_set(mode='OBJECT')


def rel_case(a_value=0.25, b_relative='A', b_group='Mask', a_mute=False):
    obj = fresh()
    add_block(obj)
    add_block(obj)
    add_block(obj)
    keys = obj.data.shape_keys.key_blocks
    basis, a, b = keys
    a.name, b.name = 'A', 'B'
    a.data[0].co.z = 2.0
    a.data[1].co.z = 1.0
    b.data[0].co.z = 5.0
    b.data[1].co.z = 3.0
    b.relative_key = keys[b_relative]
    a.value, b.value = a_value, 0.4
    a.mute = a_mute
    if b_group:
        group = obj.vertex_groups.new(name='Mask')
        group.add([0], 0.25, 'REPLACE')
        group.add([1], 0.75, 'REPLACE')
        b.vertex_group = b_group
    return obj


def add_case(from_mix):
    obj = fresh()
    add_block(obj)
    add_block(obj)
    key = obj.data.shape_keys.key_blocks[1]
    key.name = 'A'
    key.data[0].co.z = 2.0
    key.value = 0.25
    result = bpy.ops.object.shape_key_add(from_mix=from_mix)
    return {'operator_result': sorted(result), 'active_index': obj.active_shape_key_index,
            'blocks': blocks(obj), 'evaluated': evaluated(obj)}


def remove_case(all_keys=False, apply_mix=False):
    obj = fresh()
    add_block(obj)
    add_block(obj)
    key = obj.data.shape_keys.key_blocks[1]
    key.data[0].co.x = -3.0
    key.data[1].co.x = 3.0
    key.value = 0.5
    obj.active_shape_key_index = 1
    result = bpy.ops.object.shape_key_remove(all=all_keys, apply_mix=apply_mix)
    return {'operator_result': sorted(result), 'active_index': obj.active_shape_key_index,
            'blocks': blocks(obj), 'mesh': mesh_coords(obj)}


def blend_case(blend, add):
    obj = fresh()
    add_block(obj)
    add_block(obj)
    add_block(obj)
    keys = obj.data.shape_keys.key_blocks
    keys[1].name, keys[2].name = 'A', 'B'
    keys[1].data[0].co.z = 1.0
    keys[2].data[0].co.z = 2.0
    obj.active_shape_key_index = 1
    choose_vertices(obj, {0})
    result = bpy.ops.mesh.blend_from_shape(shape='B', blend=blend, add=add)
    finish_edit(obj)
    return {'operator_result': sorted(result), 'blocks': blocks(obj)}


def propagate_case():
    obj = fresh()
    add_block(obj)
    add_block(obj)
    add_block(obj)
    keys = obj.data.shape_keys.key_blocks
    keys[1].name, keys[2].name = 'A', 'B'
    keys[1].data[0].co.z = 1.0
    keys[2].data[0].co.z = 2.0
    obj.active_shape_key_index = 1
    choose_vertices(obj, {0, 2})
    result = bpy.ops.mesh.shape_propagate_to_all()
    finish_edit(obj)
    return {'operator_result': sorted(result), 'blocks': blocks(obj)}


def edit_case():
    obj = fresh()
    add_block(obj)
    add_block(obj)
    key = obj.data.shape_keys.key_blocks[1]
    key.name = 'Active'
    key.data[0].co.z = 1.0
    obj.active_shape_key_index = 1
    choose_vertices(obj, {0, 2})
    result = bpy.ops.transform.translate(value=(0.0, 0.0, 0.5))
    finish_edit(obj)
    return {'operator_result': sorted(result), 'blocks': blocks(obj), 'mesh': mesh_coords(obj)}


def mirror_case():
    obj = fresh()
    add_block(obj)
    add_block(obj)
    key = obj.data.shape_keys.key_blocks[1]
    key.name = 'Left'
    key.data[0].co.z = 1.0
    obj.active_shape_key_index = 1
    result = bpy.ops.object.shape_key_mirror(use_topology=False)
    return {'operator_result': sorted(result), 'blocks': blocks(obj)}


def absolute_case(interpolation):
    obj = fresh()
    for _ in range(3):
        add_block(obj)
    keys = obj.data.shape_keys.key_blocks
    obj.data.shape_keys.use_relative = False
    for index, key in enumerate(keys):
        key.interpolation = interpolation
        key.data[0].co.z = [0.0, 2.0, 10.0, 3.0][index]
        key.data[1].co.z = [1.0, -1.0, 4.0, 2.0][index]
    times = [0.0, 2.5, 5.0, 7.5, 10.0, 12.5, 15.0, 17.5, 20.0, 21.0]
    samples = []
    for time in times:
        obj.data.shape_keys.eval_time = time
        samples.append({'time': time, 'vertices': evaluated(obj)})
    return {'use_relative': False, 'frames': [float(key.frame) for key in keys], 'samples': samples}


def retime_case():
    obj = fresh()
    for _ in range(2):
        add_block(obj)
    obj.data.shape_keys.use_relative = False
    before = [float(key.frame) for key in obj.data.shape_keys.key_blocks]
    result = bpy.ops.object.shape_key_retime()
    return {'operator_result': sorted(result), 'before': before,
            'frames': [float(key.frame) for key in obj.data.shape_keys.key_blocks],
            'animation_data': obj.data.shape_keys.animation_data is not None}


def modifier_case(keep_modifier):
    obj = fresh(CUBE)
    modifier = obj.modifiers.new('TwistKey', 'SIMPLE_DEFORM')
    modifier.deform_method = 'TWIST'
    modifier.deform_axis = 'X'
    modifier.angle = 0.7853981633974483
    before = [[modifier.name, modifier.type]]
    result = bpy.ops.object.modifier_apply_as_shapekey(modifier=modifier.name, keep_modifier=keep_modifier)
    return {'operator_result': sorted(result), 'keep_modifier': keep_modifier,
            'before_modifiers': before, 'after_modifiers': [[item.name, item.type] for item in obj.modifiers],
            'blocks': blocks(obj)}


def modifier_evaluation_case():
    obj = fresh(CUBE)
    add_block(obj)
    add_block(obj)
    key = obj.data.shape_keys.key_blocks[1]
    key.name = 'Lift'
    key.data[0].co.z += 0.5
    key.value = 0.5
    modifier = obj.modifiers.new('Twist', 'SIMPLE_DEFORM')
    modifier.deform_method = 'TWIST'
    modifier.deform_axis = 'X'
    modifier.angle = 0.7853981633974483
    return {'base': mesh_coords(obj), 'blocks': blocks(obj),
            'modifier': {'type': 'SIMPLE_DEFORM', 'mode': 'TWIST', 'axis': 'X', 'angle': 45.0},
            'evaluated': evaluated(obj)}


def main():
    if bpy.app.version[:2] != (5, 3):
        raise RuntimeError(f'Expected Blender 5.3, got {bpy.app.version_string}')
    relative = rel_case()
    relative_cases = {
        'main': {'blocks': blocks(relative), 'vertex_groups': list(relative.vertex_groups.keys()),
                 'vertex_group_weights': group_weights(relative), 'evaluated': evaluated(relative)},
        'a_value_0_24': {'evaluated': evaluated(rel_case(a_value=0.24))},
        'a_value_0_26': {'evaluated': evaluated(rel_case(a_value=0.26))},
        'wrong_relative_basis': {'evaluated': evaluated(rel_case(b_relative='Basis'))},
        'no_vertex_group': {'evaluated': evaluated(rel_case(b_group=''))},
        'muted_a': {'evaluated': evaluated(rel_case(a_mute=True))},
    }

    slider_obj = rel_case(a_value=0.8)
    slider_obj.data.shape_keys.key_blocks[1].slider_min = -0.25
    slider_obj.data.shape_keys.key_blocks[1].slider_max = 0.25
    relative_cases['slider_outside_range'] = {'blocks': blocks(slider_obj), 'evaluated': evaluated(slider_obj)}
    slider_edge = rel_case(a_value=0.8)
    slider_edge.data.shape_keys.key_blocks[1].slider_max = 0.2
    relative_cases['slider_max_0_2'] = {'blocks': blocks(slider_edge), 'evaluated': evaluated(slider_edge)}

    clear = fresh()
    for _ in range(2): add_block(clear)
    for key in clear.data.shape_keys.key_blocks: key.value = 0.3
    clear.active_shape_key_index = 1
    clear_result = bpy.ops.object.shape_key_clear()
    clear_output = {'operator_result': sorted(clear_result),
                    'values': [float(key.value) for key in clear.data.shape_keys.key_blocks]}

    move = fresh()
    for _ in range(3): add_block(move)
    move.data.shape_keys.key_blocks[1].name = 'A'
    move.data.shape_keys.key_blocks[2].name = 'B'
    move.active_shape_key_index = 2
    move_result = bpy.ops.object.shape_key_move(type='UP')
    move_output = {'operator_result': sorted(move_result), 'active_index': move.active_shape_key_index,
                   'names': [key.name for key in move.data.shape_keys.key_blocks]}

    move_down = fresh()
    for _ in range(3): add_block(move_down)
    move_down.data.shape_keys.key_blocks[1].name = 'A'
    move_down.data.shape_keys.key_blocks[2].name = 'B'
    move_down.active_shape_key_index = 1
    move_down_result = bpy.ops.object.shape_key_move(type='DOWN')
    move_down_output = {'operator_result': sorted(move_down_result), 'active_index': move_down.active_shape_key_index,
                        'names': [key.name for key in move_down.data.shape_keys.key_blocks]}

    retime = retime_case()
    data = {
        'blender_version': bpy.app.version_string,
        'base': {'verts': [list(point) for point in BASE]},
        'operators': {
            'add_from_mix_false': add_case(False),
            'add_from_mix_true': add_case(True),
            'remove_active': remove_case(),
            'remove_active_apply_mix': remove_case(apply_mix=True),
            'remove_all': remove_case(all_keys=True),
            'remove_all_apply_mix': remove_case(all_keys=True, apply_mix=True),
            'move_up': move_output,
            'move_down': move_down_output,
            'clear': clear_output,
            'retime': retime,
            'blend': {'interpolate_0_25': blend_case(0.25, False), 'add_0_25': blend_case(0.25, True),
                      'interpolate_0_5': blend_case(0.5, False), 'add_0_5': blend_case(0.5, True)},
            'propagate': propagate_case(),
            'edit_active_key': edit_case(),
            'mirror': mirror_case(),
            'modifier_apply_as_shape_key': modifier_case(False),
            'modifier_save_as_shape_key': modifier_case(True),
        },
        'evaluation': {
            'relative': relative_cases,
            'absolute': {mode: absolute_case(mode) for mode in ['KEY_LINEAR', 'KEY_CARDINAL', 'KEY_BSPLINE']},
            'modifier_stack': modifier_evaluation_case(),
        },
    }
    path = Path(__file__).with_suffix('.json')
    path.write_text(json.dumps(data, sort_keys=True, separators=(',', ':')) + '\n', encoding='utf8')


if __name__ == '__main__':
    main()
