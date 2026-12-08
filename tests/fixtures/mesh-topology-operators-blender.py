import bpy, bmesh, ctypes, json, math, os
from contextlib import contextmanager
from itertools import product
from mathutils import Matrix, Vector
from mathutils import Quaternion

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'mesh-topology-operators-blender.json')
IDS = '''mesh.extrude_region mesh.extrude_context mesh.extrude_context_move mesh.duplicate_move mesh.loopcut mesh.delete_edgeloop mesh.dissolve_mode mesh.extrude_faces_indiv mesh.extrude_edges_indiv mesh.extrude_repeat mesh.extrude_manifold mesh.rip_move mesh.rip_edge mesh.rip_edge_move mesh.knife_project mesh.solidify mesh.screw mesh.intersect mesh.intersect_boolean mesh.face_split_by_edges mesh.offset_edge_loops mesh.subdivide_edgering mesh.vert_connect_concave mesh.vert_connect_nonplanar mesh.decimate mesh.flatten mesh.circularize mesh.curve_edge_loops_between_selected mesh.relax_edge_loops mesh.space_edge_loops_evenly mesh.primitive_monkey_add mesh.primitive_quad_sphere_add mesh.reorder_vertices_spatial mesh.wireframe'''.split()

# Values are deliberately simple and fixed so regeneration is byte-identical.
EXPLICIT = {
  'mesh.attribute_set': {'attribute_name': 'FormaTest', 'domain': 'POINT', 'data_type': 'FLOAT', 'value_float': 0.25},
  'mesh.select_by_attribute': {'attribute_name': 'FormaTest', 'domain': 'POINT', 'value': True, 'extend': False},
  'mesh.loopcut': {'edge_index': 0, 'number_cuts': 1, 'object_index': 0},
  'mesh.knife_project': {'cut_through': False},
  'mesh.rip_edge': {'location': (0, -1, 0), 'direction': (1, 0, 0)},
  'mesh.rip_edge_move': {'MESH_OT_rip_edge.location': (0, -1, 0), 'MESH_OT_rip_edge.direction': (1, 0, 0),
                         'TRANSFORM_OT_translate.value': (0.25, 0, 0)},
  'mesh.rip_move': {'TRANSFORM_OT_translate.value': (0.25, 0, 0)},
  'mesh.screw': {'steps': 2, 'turns': 1, 'center': (0, 0, 0), 'axis': (0, 0, 1)},
  'mesh.select_axis': {'axis': 'X', 'sign': 'POS', 'orientation': 'LOCAL', 'threshold': 1e-4},
  'mesh.select_by_pole_count': {'pole_count': 4, 'type': 'NOTEQUAL', 'extend': False, 'exclude_nonmanifold': True},
  'mesh.select_mirror': {'axis': {'X'}, 'extend': False},
  'mesh.set_sharpness_by_angle': {'angle': math.pi / 6, 'extend': False},
  'mesh.solidify': {'thickness': 0.125},
  'mesh.extrude_context_move': {'TRANSFORM_OT_translate.value': (0.25, 0, 0)},
  'mesh.extrude_manifold': {'TRANSFORM_OT_translate.value': (0.25, 0, 0)},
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
 'mesh.decimate': 'orden de aristas y caras que deja cada colapso BMesh',
 'mesh.extrude_context': 'orden BMesh de aristas y caras del cascarón extruido',
 'mesh.extrude_context_move': 'orden BMesh de aristas y caras después del macro de traslación',
 'mesh.extrude_region': 'orden BMesh de aristas y caras del cascarón extruido',
 'mesh.extrude_repeat': 'orden BMesh de aristas y caras entre repeticiones',
 'mesh.solidify': 'orden BMesh de caras interiores, paredes y aristas del espesor',
}
UI_ONLY = {'mesh.loopcut', 'mesh.knife_project', 'mesh.rip_edge', 'mesh.rip_edge_move',
           'mesh.rip_move', 'mesh.extrude_manifold', 'transform.bend', 'transform.shear'}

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

def make_knife_target(scenario):
    if scenario == 'crosses cube edges':
        return make_cube()
    corners = [(-2, -2), (2, -2), (2, 2), (-2, 2)]
    depths = (0, -0.5) if scenario == 'interior contour on two surfaces' else (0,)
    mesh = bpy.data.meshes.new('FormaKnifeTarget')
    mesh.from_pydata([(x, y, z) for z in depths for x, y in corners], [],
                     [tuple(range(i * 4, i * 4 + 4)) for i in range(len(depths))])
    mesh.update()
    obj = bpy.data.objects.new('Model', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj

def make_knife_cutter(scenario):
    if scenario == 'crosses cube edges':
        points = [(-0.5, 0, -2), (0.5, 0, -2), (0.5, 0, 2), (-0.5, 0, 2)]
    elif scenario in ('interior triangle', 'orthographic triangle'):
        points = [(-0.75, 0.25, 0), (0, -0.75, 0), (0.5, 0.5, 0)]
    else:
        points = [(-0.625, -0.5, 0), (0.625, -0.5, 0), (0.5, 0.5, 0), (-0.5, 0.5, 0)]
    mesh = bpy.data.meshes.new('FormaKnifeCutter')
    mesh.from_pydata(points, [], [tuple(range(len(points)))])
    mesh.update()
    cutter = bpy.data.objects.new('Cutter', mesh)
    bpy.context.collection.objects.link(cutter)
    return cutter, [*points, points[0]]

@contextmanager
def knife_view(region, space, orthographic):
    rv = space.region_3d
    # Blender 5.3 RegionView3D starts with winmat, viewmat, viewinv, persmat,
    # persinv. The cached inverses of the saved factory view differ from a
    # fresh mathutils inversion. RNA exposes only the three forward matrices.
    assert bpy.app.version[:2] == (5, 3)
    matrix_type = ctypes.c_float * 16
    cache = (matrix_type * 5).from_address(rv.as_pointer())

    def read(index):
        return Matrix([cache[index][i:i + 4] for i in range(0, 16, 4)]).transposed()

    assert all(read(i) == m for i, m in [(0, rv.window_matrix), (1, rv.view_matrix),
                                         (3, rv.perspective_matrix)])
    saved = bytes(cache)
    mode, perspective = rv.view_perspective, rv.is_perspective
    try:
        rv.view_perspective = 'ORTHO' if orthographic else 'PERSP'
        if orthographic:
            # RegionView3D.update() needs a GPU context. Install an orthographic
            # window at the focus distance, keeping the factory view transform.
            window = Matrix.Diagonal((read(0)[0][0] / rv.view_distance,
                                      read(0)[1][1] / rv.view_distance,
                                      -2 / space.clip_end, 1))
            projection = window @ rv.view_matrix
            for i, m in [(0, window), (3, projection), (4, projection.inverted())]:
                cache[i][:] = [x for col in m.col for x in col]
            rv.is_perspective = False
        assert rv.is_perspective == (not orthographic)
        if orthographic:
            assert rv.perspective_matrix[3][3] == 1
        else:
            assert rv.window_matrix[3][2] == -1
        camera = read(2)
        yield {'regionSize': [region.width, region.height], 'perspective': rv.is_perspective,
               'viewMatrix': [list(row) for row in rv.view_matrix],
               'projectionMatrix': [list(row) for row in rv.perspective_matrix],
               'projectionInverse': [list(row) for row in read(4)],
               'position': list(camera.translation), 'viewNormal': list(camera.col[2][:3]),
               'focus': list(rv.view_location), 'clipStart': space.clip_start, 'clipEnd': space.clip_end}
    finally:
        ctypes.memmove(rv.as_pointer(), saved, len(saved))
        rv.view_perspective, rv.is_perspective = mode, perspective

def make_boolean_mesh(scenario, include_self_overlap):
    if scenario == 'interior segment':
        verts = [(-2,-2,0),(2,-2,0),(2,2,0),(-2,2,0),(0,-1,-1),(0,1,-1),(0,1,1),(0,-1,1)]
        faces = [(0,1,2,3),(4,5,6,7)]
    elif scenario == 'shared boundary':
        verts = [(-1,-1,0),(1,-1,0),(1,1,0),(-1,1,0),(1,-1,2),(1,1,2)]
        faces = [(0,1,2,3),(1,4,5,2)]
    else:
        offsets = [(0, 0, 0), {'transverse': (0.5, 0.5, 0.25), 'disjoint': (4, 0, 0)}.get(scenario, (0.5, 0, 0))]
        if include_self_overlap:
            offsets.append((-0.5, 0.5, 0.25))
        verts = [(x + dx, y + dy, z + dz) for dx, dy, dz in offsets for x, y, z in CUBE_VERTS]
        faces = [tuple(v + i * len(CUBE_VERTS) for v in face)
                 for i in range(len(offsets)) for face in CUBE_FACES]
    mesh = bpy.data.meshes.new('FormaBooleanFixture')
    mesh.from_pydata(verts, [], faces); mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_edge_loops(scenario):
    ring = [(-1,-1,0),(1.4,-1,0),(1,1,0),(-1,1.3,0)]
    if scenario == 'odd closed loop':
        ring += [(-2,0.2,0)]
    if scenario == 'open chain':
        ring += [(-2,0.2,0),(-1.6,-0.5,0.4)]
    verts = ring + [(x, y, 2) for x, y, _ in ring]
    count = len(ring)
    edges = [(offset + i, offset + (i + 1) % count) for offset in (0, count)
             for i in range(count - (1 if scenario == 'open chain' else 0))]
    mesh = bpy.data.meshes.new('FormaLoopFixture')
    mesh.from_pydata(verts, edges, []); mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_edge_strip(scenario):
    if scenario == 'bent strip':
        verts = [(0,-1,-0.5),(0,0,0),(0,1,0.3),(2,1,0),(2,0.5,1),(2,0,1.3)]
        faces = [(0,3,4,1),(1,4,5,2)]
    else:
        verts = [(x,y,0) for x in range(4) for y in range(3)]
        faces = [(i,i+3,i+4,i+1) for i in (0,1,3,4,6,7)]
    mesh = bpy.data.meshes.new('FormaEdgeStripFixture')
    mesh.from_pydata(verts, [], faces); mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_curve_loops():
    lower = [(-1,-1,0),(1.4,-1,0),(1,1,0),(-1,1.3,0)]
    middle = [(-0.7,-0.8,1),(1.7,-0.8,1),(1.2,1.2,1),(-0.7,1.5,1)]
    upper = [(-1.2,-1.1,2),(1.1,-1.2,2),(1.2,1.4,2),(-1.1,1.1,2)]
    mesh = bpy.data.meshes.new('FormaCurveLoopFixture')
    verts = lower + middle + upper
    faces = [(i,(i+1)%4,(i+1)%4+4,i+4) for i in range(4)]
    faces += [(i+4,(i+1)%4+4,(i+1)%4+8,i+8) for i in range(4)]
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_face_split():
    mesh = bpy.data.meshes.new('FormaFaceSplitFixture')
    mesh.from_pydata([(-1,-1,0),(1,-1,0),(1,1,0),(-1,1,0)], [(0,2)], [(0,1,2,3)])
    mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_reordered_cube():
    permutation = [6,0,3,5,1,7,4,2]
    inverse = {original: index for index, original in enumerate(permutation)}
    mesh = bpy.data.meshes.new('FormaSpatialOrderFixture')
    mesh.from_pydata([CUBE_VERTS[index] for index in permutation], [],
                     [tuple(inverse[index] for index in face) for face in CUBE_FACES])
    mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_concave_face():
    mesh = bpy.data.meshes.new('FormaConcaveFixture')
    mesh.from_pydata([(-1,-1,0),(1,-1,0),(0,0,0),(1,1,0),(-1,1,0)], [], [(0,1,2,3,4)])
    mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def make_nonplanar_face():
    mesh = bpy.data.meshes.new('FormaNonplanarFixture')
    mesh.from_pydata([(-1,-1,0),(1,-1,0),(1,1,0),(-1,1,0.5)], [], [(0,1,2,3)])
    mesh.update()
    obj = bpy.data.objects.new('Model', mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj; obj.select_set(True)
    return obj

def set_edit_selection(obj, operator, params, scenario):
    bpy.ops.object.mode_set(mode='EDIT')
    name = operator.split('.')[-1]
    if name in {'extrude_edges_indiv', 'offset_edge_loops', 'loopcut', 'delete_edgeloop', 'screw', 'face_split_by_edges', 'subdivide_edgering', 'relax_edge_loops', 'space_edge_loops_evenly', 'curve_edge_loops_between_selected'}:
        bpy.context.tool_settings.mesh_select_mode = (False, True, False)
    elif name in {'extrude_faces_indiv','extrude_region','extrude_context','extrude_context_move','extrude_manifold','extrude_repeat','duplicate_move','solidify','dissolve_mode','faces_select_linked_flat','vert_connect_concave','vert_connect_nonplanar','wireframe'}:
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
        bm.faces.ensure_lookup_table()
        for face in bm.faces[:2]: face.select_set(True)
    elif name == 'screw':
        bm.edges.ensure_lookup_table()
        next(edge for edge in bm.edges if abs(edge.verts[0].co.z - edge.verts[1].co.z) > 1.9).select_set(True)
    elif name == 'extrude_manifold':
        count = 1 if scenario == 'single face' else len(bm.faces)
        for index, face in enumerate(bm.faces):
            face.select_set(index < count)
    elif name in {'extrude_region','extrude_context','extrude_context_move','extrude_repeat','duplicate_move','solidify'}:
        bm.faces.ensure_lookup_table(); bm.faces[0].select_set(True)
    elif name in {'flatten','circularize'}:
        bm.faces.ensure_lookup_table(); bm.faces[0].select_set(True)
    elif name == 'delete_edgeloop':
        bm.edges.ensure_lookup_table()
        for edge in (0, 4, 5, 6): bm.edges[edge].select_set(True)
    elif name == 'subdivide_edgering':
        if scenario == 'bent strip':
            for edge in bm.edges:
                if edge.verts[0].co.x != edge.verts[1].co.x: edge.select_set(True)
        else:
            bm.edges.ensure_lookup_table()
            for edge in (0, 2, 6): bm.edges[edge].select_set(True)
    elif name == 'face_split_by_edges':
        bm.edges.ensure_lookup_table()
        for edge in bm.edges: edge.select_set(True)
        bm.faces.ensure_lookup_table(); bm.faces[0].select_set(True)
    elif name == 'offset_edge_loops':
        if scenario == 'open strip':
            for edge in bm.edges:
                if all(vert.co.y == 1 for vert in edge.verts): edge.select_set(True)
        elif scenario == 'cube arc':
            bm.edges.ensure_lookup_table()
            for edge in (0, 3): bm.edges[edge].select_set(True)
        else:
            bm.faces.ensure_lookup_table()
            for edge in bm.faces[0].edges: edge.select_set(True)
    elif name in {'relax_edge_loops','space_edge_loops_evenly'}:
        bm.edges.ensure_lookup_table()
        for edge in bm.edges: edge.select_set(True)
    elif name == 'curve_edge_loops_between_selected':
        bm.edges.ensure_lookup_table()
        for edge in bm.edges:
            if all(vert.index < 4 or vert.index >= 8 for vert in edge.verts): edge.select_set(True)
    elif name in {'vert_connect_concave','vert_connect_nonplanar','wireframe'}:
        bm.faces.ensure_lookup_table(); bm.faces[0].select_set(True)
    elif name in {'intersect', 'intersect_boolean'}:
        faces_per_operand = 1 if scenario in ('interior segment', 'shared boundary') else len(CUBE_FACES)
        for index, face in enumerate(bm.faces):
            if params.get('mode') == 'SELECT' or index // faces_per_operand != 1:
                face.select_set(True)
    elif name == 'extrude_verts_indiv':
        bm.verts.ensure_lookup_table(); bm.verts[0].select_set(True)
    elif name in {'rip_edge','rip_edge_move','rip_move'}:
        bm.edges.ensure_lookup_table(); bm.edges[0].select_set(True)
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

def snap(obj, *, full_precision=False):
    mesh = obj.data
    coordinate = float if full_precision else lambda value: round(float(value), 9)
    edit_state = None
    if obj.mode != 'OBJECT':
        bm = bmesh.from_edit_mesh(mesh)
        bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
        bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
        edit_state = {
          'verts': [[coordinate(c) for c in vert.co] for vert in bm.verts],
          'edges': [[int(vert.index) for vert in edge.verts] for edge in bm.edges],
          'faces': [[int(vert.index) for vert in face.verts] for face in bm.faces],
          'selection': {'verts': [vert.index for vert in bm.verts if vert.select],
                        'edges': [edge.index for edge in bm.edges if edge.select],
                        'faces': [face.index for face in bm.faces if face.select]},
          'hidden': {'verts': [vert.index for vert in bm.verts if vert.hide],
                     'edges': [edge.index for edge in bm.edges if edge.hide],
                     'faces': [face.index for face in bm.faces if face.hide]},
        }
    if obj.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    def layer_values(name):
        layer = mesh.attributes.get(name)
        return [round(float(item.value), 9) for item in layer.data] if layer else None
    sharp = mesh.attributes.get('sharp_edge')
    skin = mesh.skin_vertices[0].data if mesh.skin_vertices else None
    snapshot = {
      'verts': [[coordinate(c) for c in v.co] for v in mesh.vertices],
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
    if edit_state is not None: snapshot.update(edit_state)
    return snapshot

# Blender 5.3 orders the edges and faces these operators create by pointer
# hashing, so the order changes between runs. Store them canonically.
NONDETERMINISTIC_ORDER = {'mesh.extrude_region', 'mesh.extrude_context', 'mesh.extrude_context_move',
                          'mesh.extrude_repeat', 'mesh.solidify'}

def canonical_order(snapshot):
    def rotated(face):
        first = face.index(min(face))
        return face[first:] + face[:first]
    edge_order = sorted(range(len(snapshot['edges'])), key=lambda i: sorted(snapshot['edges'][i]))
    face_order = sorted(range(len(snapshot['faces'])), key=lambda i: rotated(snapshot['faces'][i]))
    edge_new = {old: new for new, old in enumerate(edge_order)}
    face_new = {old: new for new, old in enumerate(face_order)}
    snapshot['edges'] = [sorted(snapshot['edges'][i]) for i in edge_order]
    for group in ('selection', 'hidden'):
        if snapshot.get(group):
            snapshot[group]['edges'] = sorted(edge_new[i] for i in snapshot[group]['edges'])
            snapshot[group]['faces'] = sorted(face_new[i] for i in snapshot[group]['faces'])
    offsets = [snapshot['faces'][i].index(min(snapshot['faces'][i])) for i in face_order]
    if snapshot.get('smoothFaces') is not None:
        snapshot['smoothFaces'] = [snapshot['smoothFaces'][i] for i in face_order]
    if snapshot.get('uv') is not None:
        snapshot['uv'] = [snapshot['uv'][i][k:] + snapshot['uv'][i][:k] for i, k in zip(face_order, offsets)]
    snapshot['faces'] = [rotated(snapshot['faces'][i]) for i in face_order]
    for key in ('edgeCreases', 'edgeBevelWeights'):
        if snapshot.get(key) is not None:
            snapshot[key] = [snapshot[key][i] for i in edge_order]
    return snapshot

def run_case(opid, scenario=None, overrides=None):
    clear_scene()
    group, name = opid.split('.')
    params = {**EXPLICIT.get(opid, {}), **(overrides or {})}
    object_mode = opid in ('mesh.primitive_monkey_add','mesh.primitive_quad_sphere_add') or opid.startswith('transform.') and opid in ('transform.create_orientation','transform.delete_orientation','transform.select_orientation')
    obj = None if opid.startswith('mesh.primitive_') else make_knife_target(scenario) if name == 'knife_project' else make_boolean_mesh(scenario, params.get('use_self', False)) if name in {'intersect','intersect_boolean'} else make_curve_loops() if name == 'curve_edge_loops_between_selected' else make_edge_loops(scenario) if name in {'relax_edge_loops','space_edge_loops_evenly'} else make_edge_strip(scenario) if scenario in {'bent strip','open strip'} else make_concave_face() if name == 'vert_connect_concave' else make_nonplanar_face() if name in {'vert_connect_nonplanar','flatten'} else make_face_split() if name == 'face_split_by_edges' else make_reordered_cube() if name == 'reorder_vertices_spatial' else make_quad() if opid == 'mesh.select_boundary_loop_multi' else make_cube()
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
        set_edit_selection(obj, opid, params, scenario)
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
    is_knife_project = opid == 'mesh.knife_project'
    before = snap(obj, full_precision=is_knife_project) if obj else None
    view = None
    if opid == 'mesh.knife_project' and obj:
        cutter, knife_points = make_knife_cutter(scenario)
    if obj and not object_mode:
        set_edit_selection(obj, opid, params, scenario)
        if opid.startswith('uv.'):
            bpy.context.tool_settings.use_uv_select_sync = False
    if opid == 'mesh.knife_project' and obj:
        cutter.select_set(True); obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.context.view_layer.update()
    op = getattr(getattr(bpy.ops, group), name)
    available = {p.identifier for p in op.get_rna_type().properties if p.identifier != 'rna_type'}
    call_params = {k: v for k,v in params.items() if k in available}
    for key, value in params.items():
        if '.' not in key: continue
        nested, prop = key.split('.', 1)
        if nested in available:
            call_params.setdefault(nested, {})[prop] = tuple(value) if isinstance(value, list) else value
    if opid in ('transform.transform',):
        call_params = {'mode':'TRANSLATION','value':(0.25,-0.125,0.0625,0)}
    if opid == 'transform.mirror': call_params = {'constraint_axis':(True,False,False)}
    if opid == 'mesh.extrude_repeat': call_params = {'steps':2,'offset':(0.125,0,0)}
    if opid == 'mesh.rip_move':
        # MESH_OT_rip cannot receive synthetic events in background; record the
        # explicit non-modal rip geometry and the macro's translate stage instead.
        screen = bpy.context.screen or bpy.data.screens.get('Layout')
        area = next((area for area in screen.areas if area.type == 'VIEW_3D'), None) if screen else None
        region = next((region for region in area.regions if region.type == 'WINDOW'), None) if area else None
        if not area or not region: raise RuntimeError('background startup has no VIEW_3D area/region for rip')
        area.spaces.active.region_3d.view_rotation = Quaternion((1,0,0,0))
        area.spaces.active.region_3d.view_perspective = 'ORTHO'
        area.spaces.active.region_3d.view_location = (0,0,0)
        area.spaces.active.region_3d.view_distance = 6
        with bpy.context.temp_override(window=bpy.context.window, area=area, region=region,
                region_data=area.spaces.active.region_3d, active_object=obj, object=obj, edit_object=obj,
                mouse_x=250, mouse_y=400):
            result = sorted(bpy.ops.mesh.rip_edge('EXEC_DEFAULT', location=(0,-1,0), direction=(1,0,0)))
            translate = params.get('TRANSFORM_OT_translate.value', (0,0,0))
            if any(translate): bpy.ops.transform.translate('EXEC_DEFAULT', value=translate)
        status = ' '.join(result); error = None
    elif opid in UI_ONLY:
      try:
            screen = bpy.context.screen or bpy.data.screens.get('Layout')
            area = next((area for area in screen.areas if area.type == 'VIEW_3D'), None) if screen else None
            region = next((region for region in area.regions if region.type == 'WINDOW'), None) if area else None
            if area and region:
                with bpy.context.temp_override(window=bpy.context.window, area=area, region=region,
                        region_data=area.spaces.active.region_3d, active_object=obj, object=obj, edit_object=obj,
                        mouse_x=250, mouse_y=400):
                    if opid == 'mesh.knife_project':
                        with knife_view(region, area.spaces.active, scenario == 'orthographic triangle') as view:
                            result = sorted(op('EXEC_DEFAULT', **call_params))
                    else:
                        result = sorted(op('EXEC_DEFAULT', **call_params))
            else:
                raise RuntimeError('background startup has no VIEW_3D area/region')
            status = ' '.join(result)
            error = None
      except Exception as exc:
          status = 'ERROR'; error = type(exc).__name__ + ': ' + str(exc)
    else:
        try:
            result = sorted(op(**call_params))
            status = ' '.join(result)
            error = None
        except Exception as exc:
            status = 'ERROR'; error = type(exc).__name__ + ': ' + str(exc)
    if obj:
        active = bpy.context.view_layer.objects.active
        after = snap(active, full_precision=is_knife_project) if active and active.type == 'MESH' else None
        if after is not None and opid in NONDETERMINISTIC_ORDER: after = canonical_order(after)
    else:
        active = bpy.context.view_layer.objects.active
        after = snap(active) if active and active.type == 'MESH' else None
    test_params = params
    if opid == 'mesh.extrude_repeat': test_params = {'steps':2,'offset':[0.125,0,0], 'scale_offset':1}
    if is_knife_project:
        test_params = {**params, 'points': knife_points}
    if opid == 'transform.transform': test_params = {'mode':'TRANSLATION','value':[0.25,-0.125,0.0625]}
    if opid == 'transform.mirror': test_params = {'constraint_axis':[True,False,False], 'axis':'X'}
    select_mode = 'EDGE' if name in {'extrude_edges_indiv', 'offset_edge_loops', 'loopcut', 'delete_edgeloop', 'screw', 'face_split_by_edges', 'subdivide_edgering', 'relax_edge_loops', 'space_edge_loops_evenly', 'curve_edge_loops_between_selected', 'rip_edge', 'rip_edge_move', 'rip_move'} else 'FACE' if name in {'extrude_faces_indiv','extrude_region','extrude_context','extrude_context_move','extrude_manifold','extrude_repeat','duplicate_move','solidify','dissolve_mode','faces_select_linked_flat','vert_connect_concave','vert_connect_nonplanar','wireframe'} else 'VERT'
    case = {'operator':opid, 'mode':'OBJECT' if object_mode else 'EDIT', 'selectMode':select_mode, 'before':before, 'params':rounded(test_params), 'status':status, 'error':error, 'after':after}
    if scenario: case['scenario'] = scenario
    if is_knife_project:
        case['params']['view'] = view  # Preserve every float32 matrix entry.
        case['afterSelectMode'] = next(mode for mode, selected in zip(('VERT', 'EDGE', 'FACE'),
            bpy.context.tool_settings.mesh_select_mode) if selected)
    if opid == 'mesh.rip_move': case['reference_operator'] = 'mesh.rip_edge + transform.translate; Blender MESH_OT_rip is modal in background mode'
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
    elif opid in NONDETERMINISTIC_ORDER: case['nondeterministic_order'] = True
    elif opid in TODO_STAGE: case['todo_stage'] = TODO_STAGE[opid]
    elif opid == 'mesh.extrude_manifold' and scenario is None:
        case['todo_stage'] = 'orientación de una cara, selección de aristas y orden BMesh después de soldar'
    elif opid == 'mesh.extrude_manifold' and scenario == 'reverse axial translation':
        case['todo_stage'] = 'partición y orientación de caras coplanares después de soldar'
    elif opid in {'uv.hide', 'uv.reveal', 'uv.select_all', 'uv.select_by_winding', 'uv.select_mode', 'uv.shortest_path_select'}:
        case['todo_stage'] = 'selección u ocultamiento UV; Blender 5.3 ya no expone flags UV por BMesh ni MeshLoopUV'
    return case

def parameter_cases(opid):
    if opid == 'mesh.intersect':
        for scenario, mode, separate_mode in product(
                ('coplanar', 'transverse'), ('SELECT_UNSELECT', 'SELECT'), ('CUT', 'ALL', 'NONE')):
            yield scenario, {'mode': mode, 'separate_mode': separate_mode, 'solver': 'EXACT'}
        for scenario in ('disjoint', 'interior segment'):
            yield scenario, {'mode': 'SELECT_UNSELECT', 'separate_mode': 'NONE', 'solver': 'EXACT'}
        yield 'shared boundary', {'mode': 'SELECT_UNSELECT', 'separate_mode': 'CUT', 'solver': 'EXACT'}
    elif opid == 'mesh.intersect_boolean':
        operations = ('DIFFERENCE', 'UNION', 'INTERSECT')
        for operation, use_self, use_swap in product(operations, (False, True), (False, True)):
            yield 'coplanar', {'operation': operation, 'use_self': use_self, 'use_swap': use_swap, 'solver': 'EXACT'}
        for operation in operations:
            yield 'disjoint', {'operation': operation, 'solver': 'EXACT'}
            yield 'transverse', {'operation': operation, 'solver': 'EXACT'}
        yield 'transverse', {'operation': 'DIFFERENCE', 'use_swap': True, 'solver': 'EXACT'}
    elif opid == 'mesh.knife_project':
        for scenario, through in product(('crosses cube edges', 'interior contour on two surfaces', 'interior triangle', 'orthographic triangle'),
                                         (False, True)):
            yield scenario, {'cut_through': through}
    elif opid == 'mesh.primitive_quad_sphere_add':
        yield None, {}
        yield 'single segment', {'segments': 1, 'radius': 0.375}
        yield 'even angle', {'segments': 2, 'radius': 1.75, 'method': 'EVEN_ANGLE'}
        yield 'odd segments', {'segments': 3, 'radius': 2.25}
        yield 'even angle without UVs', {'segments': 5, 'radius': 0.625, 'method': 'EVEN_ANGLE', 'calc_uvs': False}
    elif opid == 'mesh.relax_edge_loops':
        yield None, {}
        for scenario, interpolation, regular in product(('odd closed loop', 'open chain'),
                ('CUBIC', 'LINEAR'), (False, True)):
            yield scenario, {'interpolation': interpolation, 'iterations': 3, 'even_spacing': regular}
    elif opid == 'mesh.space_edge_loops_evenly':
        yield None, {}
        for scenario, interpolation in product(('odd closed loop', 'open chain'), ('CUBIC', 'LINEAR')):
            yield scenario, {'interpolation': interpolation, 'factor': 0.375, 'lock': (False, True, False)}
        yield 'odd closed loop', {'interpolation': 'CUBIC', 'factor': 1}
        yield 'open chain', {'interpolation': 'LINEAR', 'factor': 0}
    elif opid == 'mesh.offset_edge_loops':
        yield None, {}
        for scenario, cap in product(('open strip', 'cube arc'), (False, True)):
            yield scenario, {'use_cap_endpoint': cap}
    elif opid == 'mesh.subdivide_edgering':
        yield None, {}
        yield 'cube strip', {'number_cuts': 1, 'interpolation': 'LINEAR', 'smoothness': 0}
        yield 'cube strip', {'number_cuts': 2, 'interpolation': 'SURFACE', 'smoothness': 1}
        for interpolation, smoothness in product(('PATH', 'SURFACE'), (0, 0.5, 1)):
            yield 'bent strip', {'number_cuts': 3, 'interpolation': interpolation, 'smoothness': smoothness,
                                 'profile_shape_factor': 0.5}
        for shape in ('SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR'):
            yield 'bent strip', {'number_cuts': 2, 'interpolation': 'LINEAR', 'profile_shape': shape,
                                 'profile_shape_factor': 0.625}
    elif opid == 'mesh.extrude_manifold':
        yield None, {}
        yield 'closed shell', {'TRANSFORM_OT_translate.value': (0.25, 0.125, -0.25)}
        yield 'reverse axial translation', {'TRANSFORM_OT_translate.value': (-0.25, 0, 0)}
        yield 'closed shell', {'TRANSFORM_OT_translate.value': (0, 0, 0)}
        yield 'single face', {'TRANSFORM_OT_translate.value': (0.25, 0.125, -0.25)}
        yield 'single face', {'MESH_OT_extrude_region.use_dissolve_ortho_edges': True,
                              'TRANSFORM_OT_translate.value': (0, 0, 0.25)}
    else:
        yield None, {}

cases = []
for opid in IDS:
    for scenario, params in parameter_cases(opid):
        print('fixture', opid, scenario or '', params, flush=True)
        cases.append(run_case(opid, scenario, params))
with open(OUT, 'w', encoding='utf-8', newline='\n') as handle:
    json.dump(cases, handle, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    handle.write('\n')
print(f'Wrote {len(cases)} cases to {OUT}')
