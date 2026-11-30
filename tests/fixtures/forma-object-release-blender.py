"""Regenerate object operator reference scenes with Blender 5.3 in background mode."""
import json
from pathlib import Path
import bpy

assert bpy.app.version[:2] == (5, 3)
out = Path(__file__).resolve().parent
ops = """add align collection_instance_add collection_objects_select convert correctivesmooth_bind
data_transfer datalayout_transfer delete duplicate duplicate_move_linked duplicates_make_real editmode_toggle
empty_add join_shapes join_uvs laplaciandeform_bind location_clear make_links_data make_single_user
material_slot_copy material_slot_remove_all material_slot_remove_unused mode_set_with_submode modifier_convert
modifier_copy modifier_copy_to_selected modifier_move_to_index modifier_set_active modifiers_clear
modifiers_copy_to_selected origin_clear parent_clear parent_inverse_apply parent_no_inverse_set parent_set
randomize_transform rotation_clear scale_clear select_by_type select_grouped select_hierarchy select_less
select_linked select_mirror select_more select_pattern select_random select_same_collection shape_key_apply_to_basis
shape_key_copy shape_key_lock shape_key_make_basis shape_key_transfer skin_loose_mark_clear skin_radii_equalize
skin_root_mark subdivision_set surfacedeform_bind vertex_group_assign_new vertex_group_copy vertex_group_copy_to_selected
vertex_group_levels vertex_group_limit_total vertex_group_lock vertex_group_mirror vertex_group_move
vertex_group_normalize_all vertex_group_quantize vertex_group_set_active vertex_group_smooth vertex_group_sort
vertex_parent_set visual_geometry_to_objects visual_transform_apply""".split()


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True)


def metadata(rna):
    values, enums = {}, {}
    for p in rna.properties:
        k = p.identifier
        if k == 'rna_type':
            continue
        if p.type == 'POINTER':
            values[k] = metadata(p.fixed_type)[0]
        elif p.type == 'ENUM':
            values[k] = sorted(p.default_flag) if p.is_enum_flag else p.default
            enums[k] = [i.identifier for i in p.enum_items if i.identifier]
        else:
            values[k] = list(p.default_array) if getattr(p, 'is_array', False) else p.default
    return values, enums


def scene():
    active = bpy.context.view_layer.objects.active
    mode = active.mode if active else 'OBJECT'
    if mode == 'EDIT':
        active.update_from_editmode()
        bpy.ops.object.mode_set(mode='OBJECT')
    objects = []
    for ob in sorted(bpy.context.scene.objects, key=lambda o: o.name):
        m = ob.data if ob.type == 'MESH' else None
        mesh = dict(verts=[list(v.co) for v in m.vertices] if m else [],
                    faces=[list(f.vertices) for f in m.polygons] if m else [],
                    edges=[list(e.vertices) for e in m.edges] if m else [])
        if m:
            mesh['selection'] = {k: [i.index for i in domain if i.select] for k, domain in
                                 [('verts', m.vertices), ('edges', m.edges), ('faces', m.polygons)]}
        obj = dict(name=ob.name, type=ob.type, mesh=mesh, location=list(ob.location),
                   rotation=list(ob.rotation_euler), scale=list(ob.scale),
                   collections=sorted(c.name for c in ob.users_collection))
        if ob.parent:
            obj['parent'] = ob.parent.name
            obj['parentInverse'] = list(v for col in ob.matrix_parent_inverse.col for v in col)
        if ob.instance_collection:
            obj['instanceCollection'] = ob.instance_collection.name
        if ob.type == 'EMPTY':
            obj.update(emptyDisplayType=ob.empty_display_type, emptyDisplaySize=ob.empty_display_size)
        if ob.modifiers:
            obj['modifiers'] = []
            for mod in ob.modifiers:
                item = dict(name=mod.name, type=mod.type)
                for field in ('levels', 'is_bind', 'is_bound', 'rest_source', 'vertex_group', 'target', 'factor'):
                    if hasattr(mod, field):
                        value = getattr(mod, field)
                        item[field] = value.name if isinstance(value, bpy.types.Object) else value
                if mod.type == 'DATA_TRANSFER':
                    item.update(object=mod.object.name, use_vert_data=mod.use_vert_data,
                                data_types_verts=sorted(mod.data_types_verts))
                obj['modifiers'].append(item)
            if ob.modifiers.active:
                obj['activeModifier'] = ob.modifiers.active.name
        if ob.material_slots:
            obj['materialSlots'] = [s.material.name if s.material else None for s in ob.material_slots]
            obj['activeMaterialIndex'] = ob.active_material_index
            mesh['materialIndices'] = [f.material_index for f in m.polygons]
        if ob.vertex_groups:
            mesh.update(vertexGroups=[g.name for g in ob.vertex_groups],
                        activeVertexGroupIndex=ob.vertex_groups.active_index,
                        vertexGroupWeights=[{ob.vertex_groups[g.group].name: g.weight for g in v.groups}
                                            for v in m.vertices])
            obj['lockedGroups'] = [g.name for g in ob.vertex_groups if g.lock_weight]
        if m and m.shape_keys:
            mesh['shapeKeys'] = [dict(name=k.name, coordinates=[list(pt.co) for pt in k.data],
                                      relative_key=k.relative_key.name, value=k.value, lock_shape=k.lock_shape)
                                 for k in m.shape_keys.key_blocks]
            mesh['active_shape_key_index'] = ob.active_shape_key_index
        if m and m.uv_layers:
            mesh['activeUVLayer'] = m.uv_layers.active.name
            mesh['uvLayers'] = {layer.name: [[list(layer.uv[i].vector) for i in f.loop_indices]
                                            for f in m.polygons] for layer in m.uv_layers}
        if m and m.skin_vertices:
            mesh['skinVertices'] = [dict(radius=list(v.radius), use_root=v.use_root, use_loose=v.use_loose)
                                    for v in m.skin_vertices[0].data]
        objects.append(obj)
    if mode == 'EDIT':
        bpy.ops.object.mode_set(mode='EDIT')
    return dict(objects=objects, active=active.name if active else None, mode=mode,
                selected=sorted(o.name for o in bpy.context.scene.objects if o.select_get()),
                collections=[dict(name=c.name) for c in sorted(bpy.data.collections, key=lambda c: c.name)],
                selectMode=('VERT', 'EDGE', 'FACE')[list(bpy.context.tool_settings.mesh_select_mode).index(True)])


def setup(op):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    coll = bpy.data.collections.new('Parts')
    bpy.context.scene.collection.children.link(coll)
    def create(name):
        m = bpy.data.meshes.new(name)
        m.from_pydata([(-1, 0, 0), (1, 0, 0), (0, 1, 0)], [], [(0, 1, 2)])
        m.update()
        o = bpy.data.objects.new(name, m)
        coll.objects.link(o)
        return o
    a, b, c = [create(n) for n in ('Arm.L', 'Arm.R', 'Base')]
    bpy.context.view_layer.objects.active = a
    a.select_set(True)
    b.select_set(True)
    a.location.x, b.location.y = 2, 4
    p = {}
    if op in ('rotation_clear', 'scale_clear'):
        a.rotation_euler.z = 0.5
        b.scale.y = 2
    if op in ('add', 'empty_add', 'collection_instance_add'):
        p['location'] = [1, 2, 3]
        if op == 'empty_add':
            p.update(type='CUBE', radius=2)
        if op == 'collection_instance_add':
            p['collection'] = coll.name
    if op in ('collection_instance_add', 'duplicates_make_real'):
        dest = bpy.data.collections.new('Instances')
        bpy.context.scene.collection.children.link(dest)
        bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children['Instances']
        if op != 'collection_instance_add':
            bpy.ops.object.collection_instance_add(collection=coll.name, location=(1, 0, 0))
    if op == 'align':
        p['align_axis'] = {'X', 'Y'}
    if op == 'duplicate_move_linked':
        p['TRANSFORM_OT_translate'] = dict(value=[1, 2, 0])
    if op == 'mode_set_with_submode':
        p.update(mode='EDIT', mesh_select_mode={'FACE'})
    if op in ('select_grouped', 'select_hierarchy', 'select_more', 'select_less', 'parent_clear',
              'parent_inverse_apply', 'origin_clear', 'visual_transform_apply'):
        b.parent = a
        c.parent = b
        if op == 'select_hierarchy':
            p['direction'] = 'CHILD'
        if op in ('parent_inverse_apply', 'origin_clear', 'parent_clear'):
            b.matrix_parent_inverse.translation = (-1, 2, 0)
    if op.startswith('select_'):
        if op != 'select_less':
            b.select_set(False)
        if op == 'select_pattern':
            p.update(pattern='arm.?', extend=False)
        if op == 'select_random':
            a.select_set(False)
            p['seed'] = 2
        if op == 'select_linked':
            b.data = a.data
        if op == 'select_same_collection':
            p['collection'] = coll.name
    if op == 'make_single_user':
        b.data = a.data
        p['obdata'] = True
    if op == 'randomize_transform':
        p['loc'] = [1, 2, 3]
    if op.startswith('material_slot'):
        for n in ('Red', 'Blue', 'Gold'):
            a.data.materials.append(bpy.data.materials.new(n))
        a.data.polygons[0].material_index = 1
    if op.startswith('modifier') or op in ('convert', 'visual_geometry_to_objects'):
        a.modifiers.new('Array', 'ARRAY')
        a.modifiers.new('Smooth', 'SMOOTH').factor = 0
        if op.startswith('modifier_'):
            p['modifier'] = 'Array' if op != 'modifier_move_to_index' else 'Smooth'
    if op == 'modifier_convert':
        a.modifiers.clear()
        bpy.ops.object.particle_system_add()
        ps = a.particle_systems[-1]
        ps.settings.type = 'HAIR'
        ps.settings.count = 3
        ps.settings.hair_length = 1
        p['modifier'] = a.modifiers[-1].name
    if op == 'visual_transform_apply':
        constraint = a.constraints.new('COPY_LOCATION')
        constraint.target = c
        c.parent = None
        c.location = (1, 2, 3)
    if op in ('join_shapes', 'shape_key_transfer'):
        b.data.vertices[0].co.z = 2
    if op.startswith('shape_key'):
        ob = b if op == 'shape_key_transfer' else a
        ob.shape_key_add(name='Basis')
        ob.shape_key_add(name='Lift').data[0].co.z = 1
        ob.shape_key_add(name='Shift').data[1].co.y = 2
        ob.active_shape_key_index = 1
    if op == 'join_uvs':
        uv = a.data.uv_layers.new(name='Layout')
        for i, xy in enumerate(((0, 1), (1, 1), (0, 0))):
            uv.uv[i].vector = xy
    if op.startswith('vertex_group') or op in ('data_transfer', 'datalayout_transfer', 'laplaciandeform_bind'):
        for i, n in enumerate(('Zulu', 'Alpha')):
            g = a.vertex_groups.new(name=n)
            for j, w in enumerate((.25, .625, .5)):
                g.add([j], w if i else .5, 'REPLACE')
        if op in ('vertex_group_levels', 'vertex_group_limit_total', 'vertex_group_normalize_all',
                  'vertex_group_quantize', 'vertex_group_smooth'):
            p['group_select_mode'] = 'ALL'
        if op == 'vertex_group_levels':
            p['gain'] = .5
        if op == 'vertex_group_limit_total':
            p['limit'] = 1
        if op == 'vertex_group_set_active':
            p['group'] = 'Zulu'
        if op == 'datalayout_transfer':
            mod = b.modifiers.new('Transfer', 'DATA_TRANSFER')
            mod.object = a
            mod.use_vert_data = True
            mod.data_types_verts = {'VGROUP_WEIGHTS'}
            bpy.context.view_layer.objects.active = b
            p['modifier'] = mod.name
        if op == 'data_transfer':
            p.update(layers_select_dst='NAME', use_object_transform=False)
    if op in ('correctivesmooth_bind', 'laplaciandeform_bind', 'surfacedeform_bind'):
        kind = {'correctivesmooth_bind': 'CORRECTIVE_SMOOTH', 'laplaciandeform_bind': 'LAPLACIANDEFORM',
                'surfacedeform_bind': 'SURFACE_DEFORM'}[op]
        mod = a.modifiers.new('Bind', kind)
        if op == 'correctivesmooth_bind':
            mod.rest_source = 'BIND'
        if op == 'laplaciandeform_bind':
            mod.vertex_group = 'Zulu'
        if op == 'surfacedeform_bind':
            mod.target = b
        p['modifier'] = mod.name
    if op.startswith('skin_'):
        a.modifiers.new('Skin', 'SKIN')
        a.data.skin_vertices[0].data[1].radius = (.25, .75)
    if op.startswith('skin_') or op in ('vertex_parent_set', 'vertex_group_assign_new', 'vertex_group_smooth'):
        b.select_set(False)
        for v in a.data.vertices:
            v.select = v.index == 1
        for e in a.data.edges:
            e.select = False
        a.data.polygons[0].select = False
        bpy.ops.object.mode_set(mode='EDIT')
        if op == 'vertex_parent_set':
            b.select_set(True)
    bpy.context.view_layer.update()
    return p


def linked():
    return sorted(sorted(o.name for o in bpy.context.scene.objects if o.data == m)
                  for m in bpy.data.meshes if m.users > 1)


def run():
    catalog, cases, inputs = {}, {}, []
    for op in ops:
        operator = getattr(bpy.ops.object, op)
        rna = operator.get_rna_type()
        defaults, enums = metadata(rna)
        numeric = {prop.identifier: [prop.type, prop.hard_min, prop.hard_max] for prop in rna.properties
                   if prop.type in ('INT', 'FLOAT') and not prop.is_array}
        p = setup(op)
        before = scene()
        before_links = linked()
        case = dict(params=json.loads(json.dumps(p, default=sorted)), links=before_links)
        if op == 'modifier_convert':
            ev = bpy.context.object.evaluated_get(bpy.context.evaluated_depsgraph_get())
            system = ev.particle_systems[-1]
            case['params']['particle_paths'] = [[list(system.co_hair(ev, particle_no=i, step=j))
                                                for j in range(2 ** system.settings.display_step + 1)]
                                               for i in range(len(system.particles))]
        if op == 'visual_transform_apply':
            case['params']['world_matrices'] = {o.name: [v for column in o.matrix_world.col for v in column]
                                                for o in bpy.context.selected_objects}
        if op == 'collection_instance_add':
            case['context'] = {'collection': 'Instances'}
        if before not in inputs:
            inputs.append(before)
        case['input'] = inputs.index(before)
        if op == 'collection_objects_select':
            with bpy.context.temp_override(collection=bpy.data.collections['Parts']):
                result = operator(**p)
            case['context'] = {'collection': 'Parts'}
        else:
            result = operator(**p)
        if 'FINISHED' not in result:
            raise RuntimeError(str(result))
        bpy.context.view_layer.update()
        after = scene()
        case['after'] = {k: v for k, v in after.items() if k != 'objects' and before[k] != v}
        case['objects'] = {o['name']: {k: v for k, v in o.items() if
                           next((x for x in before['objects'] if x['name'] == o['name']), {}).get(k) != v}
                           for o in after['objects']}
        case['removedFields'] = {o['name']: sorted(set(x) - set(o)) for o in after['objects']
                                 for x in before['objects'] if o['name'] == x['name'] and set(x) - set(o)}
        case['afterLinks'] = linked()
        cases[op] = case

        # Poll with the same modifier/group prerequisites on both sides of Tab.
        setup(op)
        if bpy.context.object.mode == 'EDIT':
            bpy.ops.object.mode_set(mode='OBJECT')
        object_mode = operator.poll()
        if bpy.context.object.type != 'MESH':
            bpy.context.view_layer.objects.active = bpy.data.objects['Arm.L']
        bpy.ops.object.mode_set(mode='EDIT')
        edit_mode = operator.poll()
        assert object_mode or edit_mode, op
        mode = 'ANY' if object_mode and edit_mode else 'OBJECT' if object_mode else 'EDIT'
        catalog[op] = [rna.name, mode, defaults, enums, numeric]
    (out / 'forma-object-release-blender.json').write_text(dump(dict(inputs=inputs, cases=cases)) + '\n')
    js = '// Generated from Blender 5.3 RNA by tests/fixtures/forma-object-release-blender.py.\nexport default {\n'
    for name, entry in catalog.items():
        js += '  ' + json.dumps(name) + ': ' + dump(entry) + ',\n'
    (out.parents[1] / 'learn/src/forma/object-rna.js').write_text(js + '};\n')


run()
