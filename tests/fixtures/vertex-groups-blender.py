import bpy
import bmesh
import json
import math
import sys
from mathutils import Euler


def reset_scene():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.cameras, bpy.data.lights):
        for block in list(datablocks):
            if block.users == 0:
                datablocks.remove(block)


def make_object(name, verts, edges=(), faces=()):
    data = bpy.data.meshes.new(name + 'Mesh')
    data.from_pydata(verts, edges, faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def set_groups(obj, names, weights, active=0):
    for index, name in enumerate(names):
        group = obj.vertex_groups.new(name=name)
        for vertex, row in enumerate(weights):
            weight = row.get(name) if isinstance(row, dict) else row[index]
            if weight is not None:
                group.add([vertex], float(weight), 'REPLACE')
    if names:
        obj.vertex_groups.active_index = active


def set_edit_selection(obj, verts=(), edges=(), faces=(), mode='VERT'):
    if obj.mode != 'EDIT':
        bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_mode(type=mode)
    bm = bmesh.from_edit_mesh(obj.data)
    for sequence in (bm.verts, bm.edges, bm.faces):
        for element in sequence:
            element.select_set(False)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    for index in verts:
        bm.verts[index].select_set(True)
    for index in edges:
        bm.edges[index].select_set(True)
    for index in faces:
        bm.faces[index].select_set(True)
    bm.select_flush_mode()
    bmesh.update_edit_mesh(obj.data)


def in_view3d(obj, callback):
    area = next(area for area in bpy.context.screen.areas if area.type == 'VIEW_3D')
    region = next(region for region in area.regions if region.type == 'WINDOW')
    with bpy.context.temp_override(window=bpy.context.window, screen=bpy.context.screen, area=area,
                                   region=region, active_object=obj, object=obj, edit_object=obj):
        return callback()


def record_mesh(data, groups, active=0, selection=None):
    vertices = list(data.vertices)
    names = [group.name for group in groups]
    group_names = {index: name for index, name in enumerate(names)}
    if selection is None:
        selection = [bool(vertex.select) for vertex in vertices]
    edge_rows = [tuple(sorted(int(index) for index in edge.vertices)) for edge in data.edges]
    edge_order = sorted(range(len(edge_rows)), key=lambda index: edge_rows[index])
    edge_index = {old: new for new, old in enumerate(edge_order)}

    def canonical_face(polygon):
        cycle = [int(index) for index in polygon.vertices]
        start = cycle.index(min(cycle))
        return tuple(cycle[start:] + cycle[:start])

    face_rows = [canonical_face(polygon) for polygon in data.polygons]
    face_order = sorted(range(len(face_rows)), key=lambda index: face_rows[index])
    face_index = {old: new for new, old in enumerate(face_order)}
    return {
        'verts': [[float(value) for value in vertex.co] for vertex in vertices],
        'edges': [list(edge_rows[index]) for index in edge_order],
        'faces': [list(face_rows[index]) for index in face_order],
        'vertexGroups': names,
        'activeVertexGroupIndex': int(active) if names else 0,
        'vertexGroupWeights': [
            {group_names[member.group]: float(member.weight) for member in vertex.groups}
            for vertex in vertices
        ],
        'selection': {
            'verts': [index for index, selected in enumerate(selection) if selected],
            'edges': sorted(edge_index[int(edge.index)] for edge in data.edges if edge.select),
            'faces': sorted(face_index[int(polygon.index)] for polygon in data.polygons if polygon.select),
        },
    }


def record_object(obj):
    if obj.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    return record_mesh(obj.data, obj.vertex_groups, obj.vertex_groups.active_index)


def group_object(name, coords, names=('Group', 'Accent'), rows=None, active=0):
    obj = make_object(name, coords)
    for vertex in obj.data.vertices:
        vertex.select = False
    rows = rows or [
        {'Group': 0.2, 'Accent': 0.8}, {'Group': 0.4},
        {'Group': 0.6, 'Accent': 0.3}, {'Group': 0.8, 'Accent': 0.2},
    ]
    set_groups(obj, names, rows, active)
    return obj


def run_group_case(label, operator, args=None, selected=(0, 1, 2, 3), names=('Group', 'Accent'),
                   rows=None, active=0):
    reset_scene()
    obj = group_object(label, [[float(i), 0.0, 0.0] for i in range(4)], names, rows, active)
    for vertex in obj.data.vertices:
        vertex.select = vertex.index in selected
    before = record_object(obj)
    if operator == 'object.vertex_group_add':
        bpy.ops.object.vertex_group_add()
    elif operator == 'object.vertex_group_remove':
        bpy.ops.object.vertex_group_remove(**(args or {}))
    else:
        set_edit_selection(obj, verts=selected)
        if operator == 'object.vertex_group_assign':
            bpy.ops.object.mode_set(mode='OBJECT')
            obj.vertex_groups.active.add(list(selected), float(args['weight']), 'REPLACE')
        elif operator == 'object.vertex_group_remove_from':
            bpy.ops.object.vertex_group_remove_from(**(args or {}))
        elif operator == 'object.vertex_group_select':
            bpy.ops.object.vertex_group_select()
        elif operator == 'object.vertex_group_deselect':
            bpy.ops.object.vertex_group_deselect()
        elif operator == 'object.vertex_group_normalize':
            bpy.ops.object.vertex_group_normalize()
        elif operator == 'object.vertex_group_clean':
            bpy.ops.object.vertex_group_clean(**(args or {}))
        elif operator == 'object.vertex_group_invert':
            bpy.ops.object.vertex_group_invert(**(args or {}))
        else:
            raise RuntimeError('Unhandled group operator ' + operator)
    return {'name': label, 'operator': operator, 'params': args or {}, 'base': before, 'result': record_object(obj)}


def group_topology_case(label, verts, faces, rows, operation, selected_faces=(), selected_edges=(), selected_verts=(),
                        smoothness=0.0, quadcorner='STRAIGHT_CUT'):
    reset_scene()
    obj = make_object(label, verts, faces=faces)
    set_groups(obj, ['Gradient'], rows)
    if operation in ('extrude', 'subdivide', 'duplicate'):
        set_edit_selection(obj, faces=selected_faces, mode='FACE')
    elif operation == 'merge':
        set_edit_selection(obj, verts=selected_verts, mode='VERT')
    elif operation == 'loop_cut':
        set_edit_selection(obj, edges=[0], mode='EDGE')
    base = record_object(obj)
    if operation == 'extrude':
        set_edit_selection(obj, faces=selected_faces, mode='FACE')
        in_view3d(obj, lambda: bpy.ops.mesh.extrude_region_move(TRANSFORM_OT_translate={'value': (0, 0, 0.6)}))
    elif operation == 'subdivide':
        set_edit_selection(obj, faces=selected_faces, mode='FACE')
        in_view3d(obj, lambda: bpy.ops.mesh.subdivide(number_cuts=1, smoothness=smoothness, quadcorner=quadcorner))
    elif operation == 'loop_cut':
        if obj.mode != 'EDIT':
            bpy.ops.object.mode_set(mode='EDIT')
        bm = bmesh.from_edit_mesh(obj.data)
        bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
        face = bm.faces[0]
        cycle = list(face.verts)
        first = bm.edges[0]
        opposite = next(edge for edge in face.edges if not set(edge.verts) & set(first.verts))
        start0 = next(vertex for vertex in first.verts if vertex is cycle[0])
        _, middle0 = bmesh.utils.edge_split(first, start0, 0.5)
        start1 = next(vertex for vertex in opposite.verts if vertex is cycle[2])
        _, middle1 = bmesh.utils.edge_split(opposite, start1, 0.5)
        bmesh.ops.delete(bm, geom=[face], context='FACES_ONLY')
        bm.faces.new([cycle[0], middle0, middle1, cycle[3]])
        bm.faces.new([middle0, cycle[1], cycle[2], middle1])
        bmesh.update_edit_mesh(obj.data)
    elif operation == 'merge':
        set_edit_selection(obj, verts=selected_verts, mode='VERT')
        in_view3d(obj, lambda: bpy.ops.mesh.merge(type='CENTER'))
    elif operation == 'duplicate':
        set_edit_selection(obj, faces=selected_faces, mode='FACE')
        in_view3d(obj, lambda: bpy.ops.mesh.duplicate())
    else:
        raise RuntimeError('Unhandled topology operation ' + operation)
    result = {'name': label, 'base': base, 'operation': operation, 'result': record_object(obj)}
    if operation == 'subdivide' and (smoothness or quadcorner != 'STRAIGHT_CUT'):
        result['options'] = {'cuts': 1, 'smoothness': smoothness, 'quadcorner': quadcorner}
    return result


def matrix_rows(obj):
    return [[float(value) for value in row] for row in obj.matrix_world]


def grid_mesh(name='Grid'):
    verts = []
    rows = []
    width = 3
    for y in range(width):
        for x in range(width):
            verts.append([float(x - 1), float(y - 1), float(0.12 * x * y + 0.04 * x * x)])
            rows.append({'Gradient': 0.1 + 0.7 * x / 2 + 0.15 * y / 2})
    faces = []
    for y in range(width - 1):
        for x in range(width - 1):
            a = y * width + x
            faces.append([a, a + 1, a + width + 1, a + width])
    obj = make_object(name, verts, faces=faces)
    set_groups(obj, ['Gradient'], rows)
    return obj


def evaluate_modifier(kind, invert):
    reset_scene()
    obj = grid_mesh(kind)
    base = record_object(obj)
    settings = {'vertex_group': 'Gradient', 'invert_vertex_group': invert}
    modifier = obj.modifiers.new(kind, kind)
    if kind == 'WAVE':
        modifier.use_x = True; modifier.use_y = False; modifier.use_cyclic = False
        modifier.height = 0.7; modifier.width = 2.5; modifier.narrowness = 1.1; modifier.speed = 0.27
        modifier.time_offset = -2.0
        bpy.context.scene.frame_set(3)
        settings.update({'use_x': True, 'use_y': False, 'use_cyclic': False, 'height': 0.7,
                         'width': 2.5, 'narrowness': 1.1, 'speed': 0.27, 'time_offset': -2.0})
    elif kind == 'WARP':
        source = bpy.data.objects.new('WarpFrom', None); bpy.context.collection.objects.link(source)
        target = bpy.data.objects.new('WarpTo', None); bpy.context.collection.objects.link(target)
        source.location = (0.0, 0.0, 0.0)
        target.location = (0.25, -0.1, 0.3); target.rotation_euler = Euler((0.0, 0.0, 0.22)); target.scale = (1.05, 0.9, 1.1)
        bpy.context.view_layer.update()
        modifier.object_from = source; modifier.object_to = target
        modifier.strength = 0.7; modifier.falloff_type = 'NONE'; modifier.use_volume_preserve = True
        settings.update({'object_from': matrix_rows(source), 'object_to': matrix_rows(target), 'strength': 0.7,
                         'falloff_type': 'NONE', 'falloff_radius': 1.0, 'use_volume_preserve': True})
    elif kind == 'DISPLACE':
        modifier.direction = 'Z'; modifier.strength = 0.8; modifier.mid_level = 0.2; modifier.space = 'LOCAL'
        settings.update({'direction': 'Z', 'strength': 0.8, 'mid_level': 0.2, 'space': 'LOCAL'})
    elif kind == 'SMOOTH':
        modifier.factor = 0.55; modifier.iterations = 2
        settings.update({'factor': 0.55, 'iterations': 2})
    elif kind == 'LAPLACIANSMOOTH':
        modifier.lambda_factor = 0.22; modifier.lambda_border = 0.17; modifier.iterations = 2
        modifier.use_volume_preserve = False; modifier.use_normalized = True
        settings.update({'lambda_factor': 0.22, 'lambda_border': 0.17, 'iterations': 2,
                         'use_volume_preserve': False, 'use_normalized': True})
    elif kind == 'CAST':
        modifier.cast_type = 'SPHERE'; modifier.factor = 0.65; modifier.radius = 1.4
        settings.update({'cast_type': 'SPHERE', 'factor': 0.65, 'radius': 1.4, 'size': 0})
    elif kind == 'SHRINKWRAP':
        target = make_object('ShrinkTarget', [[-1.5,-1.5,0.3],[1.5,-1.5,0.3],[1.5,1.5,0.3],[-1.5,1.5,0.3]], faces=[[0,1,2,3]])
        modifier.target = target; modifier.wrap_method = 'NEAREST_SURFACEPOINT'; modifier.wrap_mode = 'ON_SURFACE'; modifier.offset = 0.0
        settings.update({'target': 'ShrinkTarget', 'wrap_method': 'NEAREST_SURFACEPOINT', 'wrap_mode': 'ON_SURFACE', 'offset': 0.0,
                         'targets': [{'name': 'ShrinkTarget', 'mesh': record_object(target)}]})
    elif kind == 'SIMPLE_DEFORM':
        modifier.deform_method = 'TWIST'; modifier.deform_axis = 'X'; modifier.angle = math.radians(42)
        settings.update({'mode': 'TWIST', 'axis': 'X', 'angle': 42})
    elif kind == 'CORRECTIVE_SMOOTH':
        modifier.factor = 0.65; modifier.iterations = 2; modifier.use_only_smooth = True
        settings.update({'factor': 0.65, 'iterations': 2, 'use_only_smooth': True, 'smooth_type': 'SIMPLE'})
    elif kind == 'SOLIDIFY':
        modifier.thickness = 0.24; modifier.offset = 0.15; modifier.thickness_vertex_group = 0.0
        settings.update({'thickness': 0.24, 'offset': 0.15, 'rim_fill': True, 'thickness_vertex_group': 0.0})
    elif kind == 'MASK':
        modifier.mode = 'VERTEX_GROUP'; modifier.threshold = 0.38
        settings.update({'mode': 'VERTEX_GROUP', 'threshold': 0.38})
    else:
        raise RuntimeError('Unknown modifier ' + kind)
    modifier.vertex_group = 'Gradient'
    modifier.invert_vertex_group = invert
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    result_mesh = evaluated.to_mesh()
    result = record_mesh(result_mesh, evaluated.vertex_groups, evaluated.vertex_groups.active_index)
    evaluated.to_mesh_clear()
    return {'name': kind.lower() + ('-inverted' if invert else '-weighted'), 'modifier': kind,
            'base': base, 'settings': settings, 'evaluated': result}


def main():
    topology = [
        group_topology_case('extrude', [[0,0,0],[1,0,0],[1,1,0],[0,1,0]], [[0,1,2,3]],
            [{'Gradient': 0.1},{'Gradient': 0.3},{'Gradient': 0.7},{'Gradient': 0.9}], 'extrude', selected_faces=[0]),
        group_topology_case('subdivide', [[0,0,0],[1,0,0],[1,1,0],[0,1,0]], [[0,1,2,3]],
            [{'Gradient': 0.1},{'Gradient': 0.3},{'Gradient': 0.7},{'Gradient': 0.9}], 'subdivide', selected_faces=[0]),
        group_topology_case('subdivide-smooth-partial',
            [[float(x - 1), float(y - 1), 0.0] for y in range(3) for x in range(3)],
            [[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]],
            [{'Gradient': 0.1 + 0.7 * x / 2 + 0.15 * y / 2} for y in range(3) for x in range(3)],
            'subdivide', selected_faces=[0,3], smoothness=0.5, quadcorner='INNERVERT'),
        group_topology_case('loop-cut', [[0,0,0],[1,0,0],[1,1,0],[0,1,0]], [[0,1,2,3]],
            [{'Gradient': 0.1},{'Gradient': 0.3},{'Gradient': 0.7},{'Gradient': 0.9}], 'loop_cut'),
        group_topology_case('merge', [[0,0,0],[1,2,0],[3,0,0]], [],
            [{'Gradient': 0.2,'Accent':0.8},{'Gradient':0.4,'Accent':0.5},{'Gradient':0.9,'Accent':0.1}],
            'merge', selected_verts=[0,2]),
        group_topology_case('duplicate', [[0,0,0],[1,0,0],[1,1,0],[0,1,0]], [[0,1,2,3]],
            [{'Gradient': 0.1},{'Gradient': 0.3},{'Gradient': 0.7},{'Gradient': 0.9}], 'duplicate', selected_faces=[0]),
    ]
    groups = [
        run_group_case('add-group', 'object.vertex_group_add', names=('Group',)),
        run_group_case('remove-group', 'object.vertex_group_remove', names=('Group','Accent'), active=1),
        run_group_case('assign-weight', 'object.vertex_group_assign', {'weight':0.35}, selected=(0,2), names=('Group',), rows=[{'Group':0.1},{},{'Group':0.6},{}]),
        run_group_case('assign-zero-weight', 'object.vertex_group_assign', {'weight':0.0}, selected=(1,), names=('Group',), rows=[{'Group':0.1},{},{'Group':0.6},{}]),
        run_group_case('remove-from', 'object.vertex_group_remove_from', {}, selected=(1,2)),
        run_group_case('select-group', 'object.vertex_group_select', {}, selected=(3,), names=('Group',), rows=[{'Group':0.2},{},{'Group':0.6},{}]),
        run_group_case('select-zero-weight', 'object.vertex_group_select', {}, selected=(3,), names=('Group',), rows=[{'Group':0.2},{'Group':0.0},{'Group':0.6},{}]),
        run_group_case('deselect-group', 'object.vertex_group_deselect', {}, selected=(0,1,2,3), names=('Group',), rows=[{'Group':0.2},{},{'Group':0.6},{}]),
        run_group_case('normalize-group', 'object.vertex_group_normalize', {}, selected=(0,1,2), names=('Group',), rows=[{'Group':0.2},{'Group':0.4},{'Group':0.6},{'Group':0.8}]),
        run_group_case('clean-group', 'object.vertex_group_clean', {'limit':0.35,'keep_single':False}, selected=(0,1,2,3), names=('Group','Accent'), rows=[{'Group':0.2,'Accent':0.8},{'Group':0.4},{'Group':0.6,'Accent':0.3},{'Group':0.8,'Accent':0.2}]),
        run_group_case('clean-keep-single', 'object.vertex_group_clean', {'limit':0.35,'keep_single':True}, selected=(0,1,2,3), names=('Group',), rows=[{'Group':0.2},{'Group':0.4},{'Group':0.6},{}]),
        run_group_case('invert-group', 'object.vertex_group_invert', {}, selected=(0,1,2,3), names=('Group',), rows=[{'Group':0.2},{'Group':0.4},{'Group':1.0},{}]),
    ]
    kinds = ['WAVE','WARP','DISPLACE','SMOOTH','LAPLACIANSMOOTH','CAST','SHRINKWRAP','SIMPLE_DEFORM','CORRECTIVE_SMOOTH','SOLIDIFY','MASK']
    modifiers = [evaluate_modifier(kind, invert) for kind in kinds for invert in (False, True)]
    data = {'blender': bpy.app.version_string, 'topology': topology, 'operators': groups, 'modifiers': modifiers}
    output = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1 else __file__.replace('.py', '.json')
    with open(output, 'w', encoding='utf-8', newline='\n') as file:
        json.dump(data, file, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        file.write('\n')


main()
