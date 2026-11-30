import bpy, bmesh, json, math, os
from mathutils import Vector

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'mesh-transform-uv-blender.json')
IDS = '''mesh.attribute_set mesh.circularize mesh.colors_reverse mesh.colors_rotate mesh.curve_edge_loops_between_selected mesh.customdata_custom_splitnormals_add mesh.customdata_skin_add mesh.customdata_skin_clear mesh.decimate mesh.delete_edgeloop mesh.dissolve_mode mesh.duplicate_move mesh.edges_select_sharp mesh.extrude_context mesh.extrude_context_move mesh.extrude_edges_indiv mesh.extrude_faces_indiv mesh.extrude_manifold mesh.extrude_region mesh.extrude_repeat mesh.extrude_verts_indiv mesh.face_split_by_edges mesh.faces_select_linked_flat mesh.flatten mesh.flip_quad_tessellation mesh.hide mesh.intersect mesh.intersect_boolean mesh.knife_project mesh.loopcut mesh.merge_normals mesh.mod_weighted_strength mesh.offset_edge_loops mesh.primitive_monkey_add mesh.primitive_quad_sphere_add mesh.relax_edge_loops mesh.reorder_vertices_spatial mesh.reveal mesh.rip_edge mesh.rip_edge_move mesh.rip_move mesh.screw mesh.select_axis mesh.select_boundary_loop_multi mesh.select_by_attribute mesh.select_by_pole_count mesh.select_mirror mesh.select_next_item mesh.select_prev_item mesh.select_similar_region mesh.select_ungrouped mesh.set_sharpness_by_angle mesh.smooth_normals mesh.solidify mesh.space_edge_loops_evenly mesh.split_normals mesh.subdivide_edgering mesh.symmetry_snap mesh.uv_texture_add mesh.uv_texture_remove mesh.uvs_reverse mesh.uvs_rotate mesh.vert_connect_concave mesh.vert_connect_nonplanar transform.bend transform.create_orientation transform.delete_orientation transform.edge_bevelweight transform.edge_crease transform.mirror transform.push_pull transform.rotate_normal transform.select_orientation transform.shear transform.skin_resize transform.transform transform.vert_crease transform.vertex_warp uv.arrange_islands uv.copy_mirrored_faces uv.hide uv.move_on_axis uv.reveal uv.rip_move uv.select_all uv.select_by_winding uv.select_mode uv.shortest_path_select'''.split()

# Values are deliberately simple and fixed so regeneration is byte-identical.
EXPLICIT = {
  'mesh.attribute_set': {'attribute_name': 'FormaTest', 'domain': 'POINT', 'data_type': 'FLOAT', 'value_float': 0.25},
  'mesh.select_by_attribute': {'attribute_name': 'FormaTest', 'domain': 'POINT', 'value': True, 'extend': False},
  'mesh.loopcut': {'edge_index': 0, 'number_cuts': 1, 'object_index': 0},
  'mesh.knife_project': {'cut_through': False},
  'mesh.screw': {'steps': 2, 'turns': 1, 'center': (0, 0, 0), 'axis': (0, 0, 1)},
  'mesh.select_axis': {'axis': 'X', 'sign': 'POS', 'orientation': 'LOCAL', 'threshold': 1e-4},
  'mesh.select_by_pole_count': {'pole_count': 4, 'type': 'NOTEQUAL', 'extend': False, 'exclude_nonmanifold': True},
  'mesh.select_mirror': {'axis': {'X'}, 'extend': False},
  'mesh.set_sharpness_by_angle': {'angle': math.pi / 6, 'extend': False},
  'mesh.solidify': {'thickness': 0.125},
  'mesh.decimate': {'ratio': 0.75},
  'mesh.symmetry_snap': {'direction': 'NEGATIVE_X', 'threshold': 0.05, 'factor': 0.5, 'use_center': True, 'use_topology': False},
  'transform.bend': {'value': (0.4,)},
  'transform.edge_bevelweight': {'value': 0.4}, 'transform.edge_crease': {'value': 0.4},
  'transform.push_pull': {'value': 0.125},
  'transform.shear': {'angle': 0.2, 'orient_axis': 'Z', 'orient_axis_ortho': 'X'},
  'transform.skin_resize': {'value': (1.2, 0.8, 1.0)},
  'transform.transform': {'mode': 'TRANSLATION', 'value': (0.25, -0.125, 0.0625)},
  'transform.vert_crease': {'value': 0.4},
  'transform.vertex_warp': {'warp_angle': 1.2, 'offset_angle': 0.1, 'min': -1, 'max': 1, 'center': (0, 0, 0)},
  'uv.move_on_axis': {'type': 'UDIM', 'axis': 'X', 'distance': 1},
  'uv.select_by_winding': {'winding': 'NEGATIVE', 'extend': False},
  'uv.select_mode': {'type': 'VERTEX'},
}
TODO_STAGE = {
 'mesh.circularize': 'ajuste del círculo al plano de mínimos cuadrados y su orden de bucle',
 'mesh.curve_edge_loops_between_selected': 'interpolación y reconstrucción de las curvas entre bucles',
 'mesh.decimate': 'orden BMesh de colapsos y conservación de atributos',
 'mesh.dissolve_mode': 'preservación de índices y orden de caras al disolver una región cerrada',
 'mesh.duplicate_move': 'orden de creación de aristas duplicadas y sus índices en BMesh',
 'mesh.delete_edgeloop': 'disolución del bucle y separación de caras',
 'mesh.extrude_context': 'despacho de extrusión según el dominio activo',
 'mesh.extrude_context_move': 'etapas del macro modal de extrusión y traslación',
 'mesh.extrude_edges_indiv': 'orden de asignación de aristas y caras puente en BMesh',
 'mesh.extrude_faces_indiv': 'orden de asignación de caras y aristas para la extrusión individual',
 'mesh.extrude_region': 'orden de creación de aristas del cascarón extruido en BMesh',
 'mesh.extrude_manifold': 'eliminación de aristas ortogonales durante la extrusión',
 'mesh.extrude_repeat': 'orden de asignación de topología en las diez repeticiones',
 'mesh.face_split_by_edges': 'asignación de vértices y ciclos de caras divididas',
 'mesh.flatten': 'plano de mínimos cuadrados y tratamiento de vértices no coplanares',
 'mesh.flip_quad_tessellation': 'persistencia de la diagonal de teselación en Forma',
 'mesh.intersect': 'partición y orden de caras de BMesh Intersect',
 'mesh.intersect_boolean': 'solución de booleanas dentro de una sola malla editable',
 'mesh.knife_project': 'proyección de vista y corte del contorno cerrado',
 'mesh.loopcut': 'región VIEW_3D y posición del puntero; Forma recibe la arista explícita',
 'mesh.primitive_monkey_add': 'topología y coordenadas del recurso Suzanne de Blender',
 'mesh.primitive_quad_sphere_add': 'distribución de cuadrículas y subdivisión del primitivo Blender',
 'mesh.relax_edge_loops': 'selección de dos bucles separados y restricciones del operador Relax',
 'mesh.reorder_vertices_spatial': 'criterio espacial y reordenamiento de índices de BMesh',
 'mesh.rip_edge': 'ubicación del puntero y elección del lado del desgarro',
 'mesh.rip_edge_move': 'ubicación de puntero, rip y transform modal',
 'mesh.rip_move': 'selección de lado y transformación modal del desgarro',
 'mesh.screw': 'desplazamiento axial entre pasos del operador Screw',
 'mesh.offset_edge_loops': 'selección de bucles separados y generación de la banda desplazada',
 'mesh.select_axis': 'referencia geométrica y semántica del eje de selección de Blender',
 'mesh.select_mirror': 'coincidencia topológica y tolerancia espacial de Blender',
 'mesh.select_next_item': 'orden activo de elementos en BMesh',
 'mesh.select_prev_item': 'orden activo de elementos en BMesh',
 'mesh.select_similar_region': 'comparación de regiones por topología y geometría',
 'mesh.solidify': 'paredes, caras interiores y atributos del modificador de espesor',
 'mesh.split_normals': 'persistencia de normales de esquina y aristas agudas tras dividir normales',
 'mesh.space_edge_loops_evenly': 'selección de dos bucles separados para el operador Space',
 'mesh.subdivide_edgering': 'interpolación de anillo y orden BMesh',
 'mesh.symmetry_snap': 'emparejamiento topológico y reglas de centro de Blender',
 'mesh.vert_connect_concave': 'elección de diagonales de caras cóncavas',
 'mesh.vert_connect_nonplanar': 'selección de caras y ángulo límite BMesh',
 'transform.bend': 'eje, centro y evaluación modal de Bend',
 'transform.create_orientation': 'marco de orientación y almacenamiento de Blender',
 'transform.delete_orientation': 'estado de orientación activa en el contexto de Blender',
 'transform.mirror': 'pivote y restricciones de eje del transform modal',
 'transform.rotate_normal': 'espacio de orientación y cuantización de normales personalizadas',
 'transform.select_orientation': 'estado de orientación de la ventana 3D',
 'transform.shear': 'base de orientación y pivote del transform modal',
 'transform.skin_resize': 'marco de skin y propagación proporcional',
 'transform.transform': 'matriz de orientación y pivote del transform genérico',
 'transform.vertex_warp': 'matriz de vista y marco del transform Vertex Warp',
 'uv.arrange_islands': 'algoritmo de ordenamiento y espaciado de islas de Blender',
 'uv.copy_mirrored_faces': 'emparejamiento de caras, precisión y traslado de Blender',
 'uv.rip_move': 'corte de isla y etapa modal de traslado UV',
 'uv.shortest_path_select': 'distancia UV/topológica y paso entre islas',
 'uv.move_on_axis': 'contexto IMAGE_EDITOR/UV y unidad activa de movimiento',
 'uv.select_mode': 'contexto IMAGE_EDITOR y estado del modo de selección UV',
}
UI_ONLY = {'mesh.loopcut', 'mesh.knife_project', 'mesh.rip_edge', 'mesh.rip_edge_move',
           'mesh.rip_move', 'transform.bend', 'transform.shear'}

CUBE_VERTS = [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)]
CUBE_FACES = [(0,3,2,1),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)]

def rounded(value):
    if isinstance(value, (Vector,)):
        return [rounded(x) for x in value]
    if isinstance(value, dict):
        return {str(k): rounded(v) for k,v in value.items()}
    if isinstance(value, (tuple, list, set)):
        return [rounded(x) for x in value]
    if isinstance(value, float):
        return round(value, 9) if math.isfinite(value) else None
    if isinstance(value, (str,int,bool)) or value is None:
        return value
    return str(value)

def clear_scene():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.cameras, bpy.data.lights):
        for data in list(datablocks):
            if data.users == 0: datablocks.remove(data)

def make_cube():
    mesh = bpy.data.meshes.new('FormaFixture')
    mesh.from_pydata(CUBE_VERTS, [], CUBE_FACES); mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_quad():
    mesh = bpy.data.meshes.new('FormaBoundaryFixture')
    mesh.from_pydata([(-1,-1,0),(1,-1,0),(1,1,0),(-1,1,0)], [], [(0,1,2,3)]); mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def set_edit_selection(obj, operator):
    bpy.ops.object.mode_set(mode='EDIT')
    name = operator.split('.')[-1]
    if name in {'extrude_edges_indiv', 'offset_edge_loops', 'loopcut', 'delete_edgeloop', 'screw'}:
        bpy.context.tool_settings.mesh_select_mode = (False, True, False)
    elif name in {'extrude_faces_indiv','extrude_region','extrude_manifold','solidify','dissolve_mode','faces_select_linked_flat'}:
        bpy.context.tool_settings.mesh_select_mode = (False, False, True)
    else:
        bpy.context.tool_settings.mesh_select_mode = (True, False, False)
    bm = bmesh.from_edit_mesh(obj.data)
    for seq in (bm.verts, bm.edges, bm.faces):
        for item in seq: item.select_set(False)
    if name == 'extrude_edges_indiv':
        bm.edges.ensure_lookup_table(); bm.edges[0].select_set(True)
    elif name == 'extrude_faces_indiv':
        bm.faces.ensure_lookup_table(); bm.faces[0].select_set(True)
    elif name == 'dissolve_mode':
        bm.faces.ensure_lookup_table(); bm.faces[0].select_set(True)
    elif name == 'screw':
        bm.edges.ensure_lookup_table(); bm.edges[0].select_set(True)
    elif name == 'extrude_verts_indiv':
        bm.verts.ensure_lookup_table(); bm.verts[0].select_set(True)
    elif name in {'rip_edge','rip_edge_move','rip_move'}:
        bm.verts.ensure_lookup_table(); bm.verts[0].select_set(True)
    elif name == 'select_by_attribute':
        pass
    else:
        for seq in (bm.verts, bm.edges, bm.faces):
            for item in seq: item.select_set(True)
    if name == 'select_axis' and bm.verts:
        bm.verts.ensure_lookup_table()
        bm.select_history.clear(); bm.select_history.add(bm.verts[0])
    bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)
    return bm

def snap(obj):
    mesh = obj.data
    if obj.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    def layer_values(name):
        layer = mesh.attributes.get(name)
        return [round(float(item.value), 9) for item in layer.data] if layer else None
    sharp = mesh.attributes.get('sharp_edge')
    skin = mesh.skin_vertices[0].data if mesh.skin_vertices else None
    return {
      'verts': [[round(float(c), 9) for c in v.co] for v in mesh.vertices],
      'edges': [[int(x) for x in e.vertices] for e in mesh.edges],
      'faces': [[int(x) for x in p.vertices] for p in mesh.polygons],
      'selection': {'verts': [v.index for v in mesh.vertices if v.select],
                    'edges': [e.index for e in mesh.edges if e.select],
                    'faces': [p.index for p in mesh.polygons if p.select]},
      'location': [round(float(x), 9) for x in obj.location],
      'rotation': [round(float(x), 9) for x in obj.rotation_euler],
      'scale': [round(float(x), 9) for x in obj.scale],
      'smoothFaces': [bool(p.use_smooth) for p in mesh.polygons],
      'hidden': {'verts': [v.index for v in mesh.vertices if v.hide],
                 'edges': [e.index for e in mesh.edges if e.hide],
                 'faces': [p.index for p in mesh.polygons if p.hide]},
      'vertexGroupWeights': [
        {obj.vertex_groups[group.group].name: round(float(group.weight), 9) for group in vertex.groups}
        for vertex in mesh.vertices
      ],
      'vertexGroups': [group.name for group in obj.vertex_groups],
      'activeVertexGroupIndex': obj.vertex_groups.active_index if obj.vertex_groups else 0,
      'attributes': {
        attribute.name: {'domain': attribute.domain, 'dataType': attribute.data_type,
          'values': [getattr(datum, 'value', None) for datum in attribute.data]}
        for attribute in mesh.attributes if attribute.name == 'FormaTest'
      },
      'colorAttributes': {
        attribute.name: {'domain': attribute.domain, 'dataType': attribute.data_type,
          'values': [[list(attribute.data[loop].color) for loop in polygon.loop_indices]
            for polygon in mesh.polygons]}
        for attribute in mesh.color_attributes if attribute.name == 'FormaColor'
      },
      'activeColorAttribute': mesh.color_attributes.active_color.name if mesh.color_attributes.active_color else None,
      'edgeCreases': layer_values('crease_edge'),
      'edgeBevelWeights': layer_values('bevel_weight_edge'),
      'vertexCreases': layer_values('crease_vert'),
      'sharpEdges': [[int(v) for v in mesh.edges[i].vertices] for i, item in enumerate(sharp.data) if item.value] if sharp else None,
      'skinVertices': [{'radius': [round(float(x), 9) for x in item.radius], 'root': bool(item.use_root), 'loose': bool(item.use_loose)} for item in skin] if skin else None,
      'uv': [[[round(float(x), 9) for x in mesh.uv_layers.active.data[loop].uv] for loop in p.loop_indices]
              for p in mesh.polygons] if mesh.uv_layers.active else None,
    }

def run_case(opid):
    clear_scene()
    group, name = opid.split('.')
    params = dict(EXPLICIT.get(opid, {}))
    object_mode = opid in ('mesh.primitive_monkey_add','mesh.primitive_quad_sphere_add') or opid.startswith('transform.') and opid in ('transform.create_orientation','transform.delete_orientation','transform.select_orientation')
    obj = None if opid.startswith('mesh.primitive_') else make_quad() if opid == 'mesh.select_boundary_loop_multi' else make_cube()
    if obj and name in {'attribute_set', 'select_by_attribute'}:
        data_type = 'BOOLEAN' if name == 'select_by_attribute' else 'FLOAT'
        attr = obj.data.attributes.new(name='FormaTest', type=data_type, domain='POINT')
        for index, datum in enumerate(attr.data): datum.value = (index % 2 == 0) if name == 'select_by_attribute' else float(index)
        obj.data.attributes.active = attr
    if obj and name in {'colors_reverse', 'colors_rotate'}:
        color = obj.data.color_attributes.new(name='FormaColor', type='FLOAT_COLOR', domain='CORNER')
        for index, datum in enumerate(color.data): datum.color = (index / 100, (index + 1) / 100, (index + 2) / 100, 1)
        obj.data.color_attributes.active_color = color
    if obj and name == 'select_ungrouped':
        vertex_group = obj.vertex_groups.new(name='Fixture')
        vertex_group.add([0, 1, 2, 3, 4, 5, 6, 7], 0.5, 'REPLACE')
    if obj and name == 'uv_texture_remove': obj.data.uv_layers.new(name='UVMap')
    if obj and not object_mode:
        set_edit_selection(obj, opid)
        if opid in {'mesh.customdata_skin_clear', 'transform.skin_resize'}:
            bpy.ops.mesh.customdata_skin_add()
    if opid.startswith('uv.') and obj:
        bpy.ops.object.mode_set(mode='OBJECT')
        layer = obj.data.uv_layers.active or obj.data.uv_layers.new(name='UVMap')
        for poly in obj.data.polygons:
            for loop in poly.loop_indices:
                layer.data[loop].uv = ((loop % 4) / 3, (loop // 4) / 3)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.context.tool_settings.use_uv_select_sync = False
        for loop_data in layer.data: loop_data.select = True
    before = snap(obj) if obj else None
    if obj and not object_mode:
        set_edit_selection(obj, opid)
        if opid.startswith('uv.'):
            bpy.context.tool_settings.use_uv_select_sync = False
    op = getattr(getattr(bpy.ops, group), name)
    available = {p.identifier for p in op.get_rna_type().properties if p.identifier != 'rna_type'}
    call_params = {k: v for k,v in params.items() if k in available}
    if opid in ('transform.transform',):
        call_params = {'mode':'TRANSLATION','value':(0.25,-0.125,0.0625,0)}
    if opid == 'transform.mirror': call_params = {'constraint_axis':(True,False,False)}
    if opid == 'mesh.extrude_repeat': call_params = {'steps':2,'offset':(0.125,0,0)}
    if opid in UI_ONLY:
        status = 'UI_ONLY'; error = 'operator needs an explicit viewport pointer path'
    else:
        try:
            result = sorted(op(**call_params))
            status = ' '.join(result)
            error = None
        except Exception as exc:
            status = 'ERROR'; error = type(exc).__name__ + ': ' + str(exc)
    if obj:
        active = bpy.context.view_layer.objects.active
        after = snap(active) if active and active.type == 'MESH' else None
    else:
        active = bpy.context.view_layer.objects.active
        after = snap(active) if active and active.type == 'MESH' else None
    test_params = params
    if opid == 'mesh.extrude_repeat': test_params = {'steps':2,'offset':[0.125,0,0], 'scale_offset':1}
    if opid == 'transform.transform': test_params = {'mode':'TRANSLATION','value':[0.25,-0.125,0.0625]}
    if opid == 'transform.mirror': test_params = {'constraint_axis':[True,False,False], 'axis':'X'}
    select_mode = 'EDGE' if name in {'extrude_edges_indiv', 'offset_edge_loops', 'loopcut', 'delete_edgeloop'} else 'FACE' if name in {'extrude_faces_indiv','extrude_region','extrude_manifold','solidify','dissolve_mode','faces_select_linked_flat'} else 'VERT'
    case = {'operator':opid, 'mode':'OBJECT' if object_mode else 'EDIT', 'selectMode':select_mode, 'before':before, 'params':rounded(test_params), 'status':status, 'error':error, 'after':after}
    if status != 'FINISHED':
        if opid in TODO_STAGE:
            case['todo_stage'] = TODO_STAGE[opid]
        elif status == 'UI_ONLY':
            case['todo_stage'] = 'región VIEW_3D y posición del puntero; Forma recibe los puntos o la arista como parámetros explícitos'
        elif status == 'ERROR' and opid.startswith('uv.'):
            case['todo_stage'] = 'poll requiere una región IMAGE_EDITOR activa y contexto UV'
        elif status == 'ERROR':
            case['todo_stage'] = 'poll requiere una ventana VIEW_3D activa y orientación del espacio de trabajo'
        else:
            case['todo_stage'] = 'Blender devuelve CANCELLED con la selección aislada de la fixture'
    elif opid in TODO_STAGE: case['todo_stage'] = TODO_STAGE[opid]
    elif opid in {'uv.hide', 'uv.reveal', 'uv.select_all', 'uv.select_by_winding', 'uv.select_mode', 'uv.shortest_path_select'}:
        case['todo_stage'] = 'selección u ocultamiento UV; Blender 5.3 ya no expone flags UV por BMesh ni MeshLoopUV'
    return case

cases = []
for opid in IDS:
    print('fixture', opid, flush=True)
    cases.append(run_case(opid))
with open(OUT, 'w', encoding='utf-8', newline='\n') as handle:
    json.dump(cases, handle, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    handle.write('\n')
print(f'Wrote {len(cases)} cases to {OUT}')
