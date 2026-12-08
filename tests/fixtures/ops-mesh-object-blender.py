"""Full precision Blender 5.3 snapshots for mesh and object operators.

Run with Blender 5.3:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/ops-mesh-object-blender.py
"""
import bpy, bmesh, json, math, os, sys

OUTPUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.splitext(__file__)[0] + '.json'


def reset():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.cursor.location = (0.37, -0.29, 0.61)


def material(name):
    value = bpy.data.materials.new(name)
    value.diffuse_color = (0.2, 0.4, 0.8, 1)
    return value


def make_obj(name, verts, faces=(), edges=()):
    me = bpy.data.meshes.new(name + 'Mesh')
    me.from_pydata(verts, edges, faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    return ob


def annotate(ob, custom=False):
    me = ob.data
    mats = [material('MatA'), material('MatB')]
    me.materials.clear()
    for item in mats: me.materials.append(item)
    for i, poly in enumerate(me.polygons):
        poly.material_index = i % len(mats)
        poly.use_smooth = i % 2 == 0
    group = ob.vertex_groups.new(name='Weights')
    for i, vertex in enumerate(me.vertices):
        if i % 4 != 1: group.add([i], (i + 1) / (len(me.vertices) + 1), 'REPLACE')
    uv = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        for corner, loop_index in enumerate(poly.loop_indices):
            vi = me.loops[loop_index].vertex_index
            p = me.vertices[vi].co
            uv.data[loop_index].uv = (float(p.x * 0.5 + poly.index * 0.013), float(p.y * 0.5 + p.z * 0.017))
    point = me.attributes.new('PointTint', 'FLOAT_COLOR', 'POINT')
    for i, item in enumerate(point.data): item.color = (i / max(1, len(point.data)), 0.25, 0.75, 1.0)
    corner = me.attributes.new('CornerTint', 'FLOAT_COLOR', 'CORNER')
    for loop_index, item in enumerate(corner.data):
        p = me.vertices[me.loops[loop_index].vertex_index].co
        item.color = (0.1, float((p.x + 2.0) / 4.0), float((p.y + 2.0) / 4.0), 1.0)
    for edge in me.edges:
        a, b = sorted(edge.vertices)
        edge.use_seam = (a * 31 + b) % 7 == 0
        edge.use_edge_sharp = (a * 31 + b) % 5 == 0
    me.update()
    if custom and me.loops:
        me.normals_split_custom_set([(0.2, 0.3, 0.9) for _ in me.loops])
        me.update()
    return ob

def annotate_grid_fill(ob):
    me = ob.data
    group = ob.vertex_groups.new(name='Weights')
    for i in range(len(me.vertices)):
        group.add([i], 0.5, 'REPLACE')
    uv = me.uv_layers.new(name='UVMap')
    for loop in me.loops:
        p = me.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = (float(p.x * 0.5), float(p.y * 0.5 + p.z * 0.017))
    point = me.attributes.new('PointTint', 'FLOAT_COLOR', 'POINT')
    for item in point.data: item.color = (0.2, 0.25, 0.75, 1.0)
    corner = me.attributes.new('CornerTint', 'FLOAT_COLOR', 'CORNER')
    for loop in me.loops:
        p = me.vertices[loop.vertex_index].co
        corner.data[loop.index].color = (0.1, float((p.x + 2.0) / 4.0), float((p.y + 2.0) / 4.0), 1.0)
    me.update()
    return ob


def cube(name='Fixture', mixed=False, custom=False, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    verts = [(-1,-1,-1),(-1,-1,1),(-1,1,-1),(-1,1,1),(1,-1,-1),(1,-1,1),(1,1,-1),(1,1,1)]
    faces = [(0,1,3,2),(2,3,7,6),(6,7,5,4),(4,5,1,0),(2,6,4,0),(7,3,1,5)]
    if mixed: faces[1] = tuple([faces[1][0], *reversed(faces[1][1:])]); faces[4] = tuple(reversed(faces[4]))
    ob = annotate(make_obj(name, verts, faces), custom=custom)
    ob.location = loc
    ob.rotation_euler = tuple(math.radians(v) for v in rot)
    ob.scale = scale
    return ob


def mesh_snapshot(ob):
    me = ob.data
    me.update()
    groups = [group.name for group in ob.vertex_groups]
    weights = []
    for vertex in me.vertices:
        weights.append({groups[item.group]: float(item.weight) for item in vertex.groups if item.group < len(groups)})
    uv_layers = {}
    for layer in me.uv_layers:
        uv_layers[layer.name] = [[list(map(float, layer.data[loop].uv)) for loop in poly.loop_indices]
                                 for poly in me.polygons]
    colors = {}
    for attribute in me.color_attributes:
        if attribute.domain == 'POINT':
            values = [list(map(float, item.color)) for item in attribute.data]
        elif attribute.domain == 'CORNER':
            values = [[list(map(float, attribute.data[loop].color)) for loop in poly.loop_indices]
                      for poly in me.polygons]
        else:
            values = []
        colors[attribute.name] = {'domain': attribute.domain, 'dataType': attribute.data_type, 'values': values}
    custom = me.attributes.get('custom_normal')
    custom_data = None
    has_custom = custom is not None and len(custom.data) == len(me.loops)
    if has_custom:
        custom_data = [list(item.value) for item in custom.data]
    normals = [list(map(float, me.corner_normals[loop.index].vector)) for loop in me.loops]
    custom_normals = [[normals[loop] for loop in poly.loop_indices] for poly in me.polygons] if has_custom else None
    custom_data_faces = [[custom_data[loop] for loop in poly.loop_indices] for poly in me.polygons] if has_custom else None
    smooth = [bool(poly.use_smooth) for poly in me.polygons]
    selected = {'verts': [v.index for v in me.vertices if v.select],
                'edges': [e.index for e in me.edges if e.select],
                'faces': [p.index for p in me.polygons if p.select]}
    return {
        'verts': [[float(c) for c in vertex.co] for vertex in me.vertices],
        'edges': [sorted(edge.vertices) for edge in me.edges],
        'faces': [list(poly.vertices) for poly in me.polygons],
        'selection': selected,
        'vertexGroups': groups,
        'vertexGroupWeights': weights,
        'materialIndices': [poly.material_index for poly in me.polygons],
        'materialSlots': [item.name for item in me.materials],
        'smoothFaces': smooth,
        'uvLayers': uv_layers,
        'activeUVLayer': me.uv_layers.active.name if me.uv_layers.active else None,
        'colorAttributes': colors,
        'activeColorAttribute': me.color_attributes.active_color.name if me.color_attributes.active_color else None,
        'renderColorAttribute': me.color_attributes.default_color_name or None,
        'seams': [list(edge.vertices) for edge in me.edges if edge.use_seam],
        'sharpEdges': [list(edge.vertices) for edge in me.edges if edge.use_edge_sharp],
        **({'cornerNormals': custom_normals} if has_custom else {}),
        'customNormals': custom_normals,
        'customNormalData': custom_data_faces,
    }


def modifier_settings(modifier):
    fields = ['levels','use_limit_surface','boundary_smooth','width','segments','limit_method','angle_limit',
              'mode','weight','thresh','keep_sharp','use_face_influence','use_even_offset','profile','affect']
    result = {}
    for field in fields:
        try: value = getattr(modifier, field)
        except Exception: continue
        if isinstance(value, (str, int, float, bool)): result[field] = value
    return result

def object_snapshot(ob):
    return {'name': ob.name,
            'location': [float(v) for v in ob.location],
            'rotation': [float(math.degrees(v)) for v in ob.rotation_euler],
            'scale': [float(v) for v in ob.scale],
            'mesh': mesh_snapshot(ob),
            'modifiers': [{'name': modifier.name, 'type': modifier.type, 'settings': modifier_settings(modifier)} for modifier in ob.modifiers]}


def scene_snapshot():
    active = bpy.context.view_layer.objects.active
    return {'objects': [object_snapshot(ob) for ob in bpy.context.scene.objects],
            'active': active.name if active else None,
            'selected': [ob.name for ob in bpy.context.selected_objects],
            'cursor': [float(v) for v in bpy.context.scene.cursor.location]}


def stabilize_edit_order(ob):
    bm = bmesh.from_edit_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bm.verts.sort(key=lambda v: int(round((float(v.co.x)+4)*10000))*10000000000 +
        int(round((float(v.co.y)+4)*10000))*100000 + int(round((float(v.co.z)+4)*10000)))
    bm.verts.index_update()
    bm.edges.ensure_lookup_table()
    bm.edges.sort(key=lambda edge: min(v.index for v in edge.verts)*100000 + max(v.index for v in edge.verts))
    bm.edges.index_update()
    bm.faces.ensure_lookup_table()
    def face_key(face):
        value = len(face.verts)
        for vertex in sorted(v.index for v in face.verts): value = value*100 + vertex
        return value
    bm.faces.sort(key=face_key)
    bm.faces.index_update()
    bmesh.update_edit_mesh(ob.data, loop_triangles=False, destructive=False)
    return bm

def set_edit_selection(ob, domain='VERT', indices=None):
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_mode(type=domain)
    bpy.ops.mesh.select_all(action='DESELECT')
    bm = stabilize_edit_order(ob)
    seq = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[domain]
    seq.ensure_lookup_table()
    if callable(indices):
        chosen = {item.index for item in seq if indices(item)}
    else:
        chosen = set(indices if indices is not None else range(len(seq)))
    for item in seq: item.select_set(item.index in chosen)
    bm.select_flush_mode()
    bmesh.update_edit_mesh(ob.data, loop_triangles=False, destructive=False)


def record_mesh(name, operator, params, setup, selection=None):
    reset()
    ob = setup()
    if selection:
        set_edit_selection(ob, selection[0], selection[1])
    else:
        set_edit_selection(ob, 'VERT', range(len(ob.data.vertices)))
    before = mesh_snapshot_after_object_mode(ob)
    if ob.mode != 'EDIT': bpy.ops.object.mode_set(mode='EDIT')
    mod, fn = operator.split('.')
    call_params = dict(params)
    if operator == 'mesh.sort_elements': call_params['elements'] = {params['elements']}
    getattr(getattr(bpy.ops, mod), fn)(**call_params)
    if ob.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    after = mesh_snapshot(ob)
    return {'name': name, 'operator': operator, 'params': params, 'domain': 'mesh', 'before': before, 'after': after}


def mesh_snapshot_after_object_mode(ob):
    if ob.mode == 'EDIT': bpy.ops.object.mode_set(mode='OBJECT')
    return mesh_snapshot(ob)


def record_object(name, operator, params, setup, selection=None):
    reset()
    setup()
    if selection is not None:
        bpy.ops.object.select_all(action='DESELECT')
        for ob in selection: ob.select_set(True)
        bpy.context.view_layer.objects.active = selection[0]
    before = scene_snapshot()
    mod, fn = operator.split('.')
    if operator == 'object.modifier_apply':
        bpy.ops.object.modifier_apply(**params)
    else:
        getattr(getattr(bpy.ops, mod), fn)(**params)
    after = scene_snapshot()
    return {'name': name, 'operator': operator, 'params': params, 'domain': 'object', 'before': before, 'after': after}


def mixed_cube(): return cube(mixed=True)

def duplicate_mesh():
    verts = [(-1,0,0),(0,0,0),(0.05,0,0),(0.12,0,0),(1,0,0),(1,1,0),(0,1,0)]
    faces = [(0,1,5,6),(1,4,5)]
    return annotate(make_obj('Duplicates', verts, faces))

def point_cloud():
    points = [(-1.2,-0.7,-0.3),(0.9,-1.1,0.2),(1.4,0.3,-0.6),(-0.6,1.2,0.5),
      (0.2,0.4,1.5),(0.1,-0.2,-1.4),(0.7,0.8,0.9),(-0.9,0.1,0.8),(0.4,-0.8,0.6),
      (-0.3,0.9,-0.9),(1.1,0.6,0.7),(-1.0,-0.9,0.7),(0.02,0.01,0.03)]
    ob = annotate(make_obj('Cloud', points))
    return ob

def cylinder_point_set():
    points = [(math.cos(2 * math.pi * i / 12), math.sin(2 * math.pi * i / 12), z)
              for z in (-1.0, 1.0) for i in range(12)]
    return annotate(make_obj('CylinderPoints', points))

def octahedron_cube_point_set():
    octahedron = [(1.6,0,0),(-1.6,0,0),(0,1.6,0),(0,-1.6,0),(0,0,1.6),(0,0,-1.6)]
    cube_points = [(2.25 + 0.8*x, 0.15 + 0.8*y, -0.1 + 0.8*z)
                   for x in (-1,1) for y in (-1,1) for z in (-1,1)]
    return annotate(make_obj('OctahedronCubePoints', octahedron + cube_points))

def grid_hole(loop_a, loop_b, nonplanar):
    x_cells, y_cells = loop_a + 4, loop_b + 4
    verts = []
    for y in range(y_cells + 1):
        for x in range(x_cells + 1):
            px, py = float(x), float(y)
            pz = (0.13 * math.sin(px * 0.71) * math.cos(py * 0.53) +
                  0.041 * px * py - 0.027 * px * px) if nonplanar else 0.0
            verts.append((px, py, pz))
    faces = []
    for y in range(y_cells):
        for x in range(x_cells):
            if 2 <= x < 2 + loop_a and 2 <= y < 2 + loop_b:
                continue
            a = y * (x_cells + 1) + x
            faces.append((a, a + 1, a + x_cells + 2, a + x_cells + 1))
    ob = annotate_grid_fill(make_obj('GridHole', verts, faces))
    return ob, ('EDGE', lambda edge: grid_hole_selection(edge, loop_a, loop_b))

def nonplanar_loop(loop_a, loop_b):
    count = 2 * (loop_a + loop_b)
    verts = []
    for i in range(count):
        angle = 2 * math.pi * i / count
        radius = 1.0 + 0.11 * math.sin(3 * angle) + 0.06 * math.cos(5 * angle)
        verts.append((2.4 + 1.7 * radius * math.cos(angle),
                      4.1 + 2.1 * radius * math.sin(angle),
                      0.37 * math.sin(2 * angle) + 0.19 * math.cos(3 * angle)))
    edges = [(i, (i + 1) % count) for i in range(count)]
    ob = annotate_grid_fill(make_obj('NonplanarLoop', verts, edges=edges))
    return ob, ('EDGE', range(count))

def grid_hole_selection(edge, loop_a, loop_b):
    if len(edge.link_faces) != 1:
        return False
    a, b = [vertex.co for vertex in edge.verts]
    inside = lambda p: 2 <= p.x <= 2 + loop_a and 2 <= p.y <= 2 + loop_b
    boundary = lambda p: p.x in (2, 2 + loop_a) or p.y in (2, 2 + loop_b)
    return inside(a) and inside(b) and boundary(a) and boundary(b)

def square_loop():
    verts = [[-1 + 0.5*x, -1 + 0.5*y, 0.03*((x*3+y*2)%4)] for y in range(5) for x in range(5)]
    faces = []
    for y in range(4):
        for x in range(4):
            if x in (1,2) and y in (1,2): continue
            a = y*5+x
            faces.append((a,a+1,a+6,a+5))
    return annotate_grid_fill(make_obj('Loop', verts, faces))

def laplacian_mesh():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
    ob = bpy.context.object
    ob.name = ob.data.name = 'LaplacianSphere'
    group = ob.vertex_groups.new(name='Weights')
    for i in range(len(ob.data.vertices)):
        if i % 4 != 1: group.add([i], (i + 1) / (len(ob.data.vertices) + 1), 'REPLACE')
    for poly in ob.data.polygons: poly.use_smooth = True
    ob.data.vertices[3].co.z += 0.43
    ob.data.update()
    return ob

def sortable_cube(): return cube()

def make_join_pair():
    a = cube('Active', loc=(0.3,-0.2,0.6), rot=(18, 23, -31), scale=(1.4,0.8,1.7))
    b = cube('Joined', loc=(2.2,0.7,-0.4), rot=(-27, 41, 13), scale=(0.65,1.6,0.9))
    bpy.ops.object.select_all(action='DESELECT')
    a.select_set(True); b.select_set(True); bpy.context.view_layer.objects.active = a
    return a,b

def make_join_unselected():
    a,b = make_join_pair()
    b.select_set(False)
    return a,b

def origin_fixture():
    ob = cube('Origin', loc=(1.3,-0.4,2.1), rot=(13,28,-19), scale=(1.6,0.7,2.2))
    ob.data.vertices[0].co.x -= 0.63
    ob.data.vertices[3].co.y += 0.21
    ob.data.update()
    return ob

cases = []
# Face winding repair and flip, with corner and vertex data in the snapshots.
cases.append(record_mesh('normals-outside', 'mesh.normals_make_consistent', {'inside': False}, mixed_cube))
cases.append(record_mesh('normals-inside', 'mesh.normals_make_consistent', {'inside': True}, mixed_cube))
cases.append(record_mesh('flip-face', 'mesh.flip_normals', {'only_clnors': False}, lambda: cube(custom=True), ('FACE', [1])))
cases.append(record_mesh('flip-only-custom-normals', 'mesh.flip_normals', {'only_clnors': True}, lambda: cube(custom=True), ('FACE', [1])))
# Distances include close selected vertices, a farther pair and an unselected target.
cases.append(record_mesh('remove-threshold-0.1', 'mesh.remove_doubles', {'threshold': 0.1, 'use_unselected': False, 'use_sharp_edge_from_normals': True}, duplicate_mesh, ('VERT', [1,2,3])))
cases.append(record_mesh('remove-threshold-0.01', 'mesh.remove_doubles', {'threshold': 0.01, 'use_unselected': False, 'use_sharp_edge_from_normals': True}, duplicate_mesh, ('VERT', [1,2,3])))
cases.append(record_mesh('remove-use-unselected', 'mesh.remove_doubles', {'threshold': 0.1, 'use_unselected': True, 'use_sharp_edge_from_normals': True}, duplicate_mesh, ('VERT', [1])))
# A fixed, non-symmetric point cloud exercises the hull options and ordering.
cases.append(record_mesh('hull-joined', 'mesh.convex_hull', {'delete_unused': True, 'use_existing_faces': True, 'make_holes': False,
    'join_triangles': True, 'face_threshold': 0.72, 'shape_threshold': 0.68}, point_cloud))
cases.append(record_mesh('hull-cylinder-joined', 'mesh.convex_hull', {'delete_unused': True, 'use_existing_faces': True, 'make_holes': False,
    'join_triangles': True, 'face_threshold': 0.72, 'shape_threshold': 0.68}, cylinder_point_set))
cases.append(record_mesh('hull-octahedron-cube-joined', 'mesh.convex_hull', {'delete_unused': True, 'use_existing_faces': True, 'make_holes': False,
    'join_triangles': True, 'face_threshold': 0.72, 'shape_threshold': 0.68}, octahedron_cube_point_set))
cases.append(record_mesh('hull-triangles', 'mesh.convex_hull', {'delete_unused': True, 'use_existing_faces': True, 'make_holes': False,
    'join_triangles': False, 'face_threshold': 0.72, 'shape_threshold': 0.68}, point_cloud))
cases.append(record_mesh('hull-holes', 'mesh.convex_hull', {'delete_unused': True, 'use_existing_faces': False, 'make_holes': True,
    'join_triangles': True, 'face_threshold': 0.72, 'shape_threshold': 0.68}, point_cloud))
# Closed four-edge loop: Blender uses span as its grid resolution.
hole_loop = ('EDGE', lambda edge: len(edge.link_faces) == 1 and all(abs(v.co.x) <= 0.51 and abs(v.co.y) <= 0.51 for v in edge.verts))
cases.append(record_mesh('fill-span-3', 'mesh.fill_grid', {'span': 3, 'offset': 1, 'use_interp_simple': False}, square_loop, hole_loop))
cases.append(record_mesh('fill-span-2', 'mesh.fill_grid', {'span': 2, 'offset': 1, 'use_interp_simple': False}, square_loop, hole_loop))
for loop_a, loop_b, span, offset in [(2, 4, 2, 0), (2, 4, 3, 0), (3, 5, 3, 2)]:
    for shape in ('planar', 'nonplanar'):
        for interp_simple in (False, True):
            name = 'fill-grid-%s-%d-loop-span%d-offset%d-simple%s' % (
                shape, 2 * (loop_a + loop_b), span, offset, 'on' if interp_simple else 'off')
            if shape == 'planar':
                setup = lambda a=loop_a, b=loop_b: grid_hole(a, b, False)[0]
                selection = ('EDGE', lambda edge, a=loop_a, b=loop_b: grid_hole_selection(edge, a, b))
            else:
                setup = lambda a=loop_a, b=loop_b: nonplanar_loop(a, b)[0]
                selection = ('EDGE', range(2 * (loop_a + loop_b)))
            cases.append(record_mesh(name, 'mesh.fill_grid', {
                'span': span, 'offset': offset, 'use_interp_simple': interp_simple}, setup, selection))
# Deformed closed sphere gives volume preservation a measurable effect.
cases.append(record_mesh('laplacian-repeat-2', 'mesh.vertices_smooth_laplacian', {'repeat': 2, 'lambda_factor': 0.35,
    'lambda_border': 0.12, 'use_x': True, 'use_y': True, 'use_z': True, 'preserve_volume': True}, laplacian_mesh))
cases.append(record_mesh('laplacian-repeat-1', 'mesh.vertices_smooth_laplacian', {'repeat': 1, 'lambda_factor': 0.35,
    'lambda_border': 0.12, 'use_x': True, 'use_y': True, 'use_z': True, 'preserve_volume': True}, laplacian_mesh))
# Every sort mode is exercised on each BMesh element sequence.
for elements in ['VERT', 'EDGE', 'FACE']:
    for sort_type, params in [
      ('CURSOR_DISTANCE', {'type':'CURSOR_DISTANCE','elements':elements,'reverse':False,'seed':17}),
      ('MATERIAL', {'type':'MATERIAL','elements':elements,'reverse':False,'seed':17}),
      ('SELECTED', {'type':'SELECTED','elements':elements,'reverse':False,'seed':17}),
      ('RANDOMIZE', {'type':'RANDOMIZE','elements':elements,'reverse':False,'seed':17}),
      ('REVERSE', {'type':'REVERSE','elements':elements,'reverse':False,'seed':17})]:
        entry = record_mesh('sort-' + elements.lower() + '-' + sort_type.lower(), 'mesh.sort_elements', params,
          sortable_cube, (elements, [0, 2] if elements != 'FACE' else [0, 2, 4]))
        entry['cursor'] = [0.37,-0.29,0.61]
        cases.append(entry)
cases.append(record_mesh('sort-random-seed-18', 'mesh.sort_elements', {'type':'RANDOMIZE','elements':'FACE','reverse':False,'seed':18},
    sortable_cube, ('FACE', [0,2,4])))
# Object operators with non-uniform object transforms and custom attributes.
def apply_fixture(): cube(loc=(1.3,-0.4,2.1), rot=(23,-31,47), scale=(1.8,0.65,1.25))
cases.append(record_object('apply-all', 'object.transform_apply', {'location':True,'rotation':True,'scale':True,
    'properties':True,'corrective_flip_normals':True}, apply_fixture))
cases.append(record_object('apply-scale-only', 'object.transform_apply', {'location':False,'rotation':False,'scale':True,
    'properties':True,'corrective_flip_normals':True}, apply_fixture))
for name, params in [
  ('origin-median', {'type':'ORIGIN_GEOMETRY','center':'MEDIAN'}),
  ('origin-bounds', {'type':'ORIGIN_GEOMETRY','center':'BOUNDS'}),
  ('origin-cursor', {'type':'ORIGIN_CURSOR','center':'MEDIAN'}),
  ('geometry-origin', {'type':'GEOMETRY_ORIGIN','center':'MEDIAN'})]:
    cases.append(record_object(name, 'object.origin_set', params, origin_fixture))
cases.append(record_object('join-attributes', 'object.join', {}, make_join_pair))
cases.append(record_object('join-unselected', 'object.join', {}, make_join_unselected))
# The stack has multiple already-present modifiers; apply the named first/next item.
def modifier_fixture(kind):
    ob = cube()
    if kind == 'SUBSURF':
        modifier = ob.modifiers.new('Subdivision', 'SUBSURF'); modifier.levels = 1; modifier.render_levels = 1
        bevel = ob.modifiers.new('Bevel', 'BEVEL'); bevel.width = 0.12; bevel.segments = 2
    else:
        for poly in ob.data.polygons: poly.use_smooth = True
        modifier = ob.modifiers.new('Weighted', 'WEIGHTED_NORMAL'); modifier.weight = 50
        modifier.keep_sharp = True
        bevel = ob.modifiers.new('Bevel', 'BEVEL'); bevel.width = 0.12; bevel.segments = 2
    return ob
cases.append(record_object('modifier-subsurf', 'object.modifier_apply', {'modifier':'Subdivision','report':False,
    'merge_customdata':True,'single_user':False,'all_keyframes':False,'use_selected_objects':False}, lambda: modifier_fixture('SUBSURF')))
cases.append(record_object('modifier-weighted-normal', 'object.modifier_apply', {'modifier':'Weighted','report':False,
    'merge_customdata':True,'single_user':False,'all_keyframes':False,'use_selected_objects':False}, lambda: modifier_fixture('WEIGHTED_NORMAL')))

# Keep the endpoint direction as well as the array order: at level two it
# determines which of an edge's interior samples gets the first index.
def subdivision_topology(me):
    return {'verts': [list(v.co) for v in me.vertices],
            'edges': [list(e.vertices) for e in me.edges],
            'faces': [list(p.vertices) for p in me.polygons]}


def subdivision_probe(name, coords, faces, levels):
    reset()
    edges = list(dict.fromkeys(tuple(sorted((a, face[i - 1]), reverse=True))
                               for face in faces for i, a in enumerate(face)))
    ob = make_obj('Patch', coords, faces, edges)
    before = subdivision_topology(ob.data)
    modifier = ob.modifiers.new('Subdivision', 'SUBSURF')
    modifier.levels = levels
    modifier.use_limit_surface = False
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    return {'name': name, 'levels': levels, 'before': before, 'after': subdivision_topology(ob.data)}


subdivision = []
for n, name in [(3, 'triangle'), (4, 'quad'), (5, 'pentagon'), (6, 'shared-quads')]:
    coords = [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n), i * 0.125) for i in range(n)]
    faces = [[0, 1, 4, 5], [1, 2, 3, 4]] if n == 6 else [list(range(n))]
    for levels in [1, 2, 3]:
        subdivision.append(subdivision_probe(name, coords, faces, levels))

out = {'blender': bpy.app.version_string,
       'note': 'Snapshots preserve Blender Mesh element array order and full Python float precision. UV/color layers are loop or point domain as named.',
       'cases': cases, 'subdivision': subdivision,
       'neighborPairs': [['normals-outside','normals-inside'], ['flip-face','flip-only-custom-normals'],
        ['remove-threshold-0.1','remove-threshold-0.01'], ['remove-threshold-0.1','remove-use-unselected'],
        ['hull-joined','hull-triangles'], ['fill-span-3','fill-span-2'],
        ['laplacian-repeat-2','laplacian-repeat-1'], ['sort-face-randomize','sort-random-seed-18'],
        ['apply-all','apply-scale-only'], ['origin-median','origin-bounds'], ['origin-median','origin-cursor'],
        ['join-attributes','join-unselected'], ['modifier-subsurf','modifier-weighted-normal']]}
with open(OUTPUT, 'w', encoding='utf-8', newline='\n') as stream:
    json.dump(out, stream, indent=2, sort_keys=True, allow_nan=False)
    stream.write('\n')
print('Wrote', OUTPUT, 'with', len(cases), 'cases')
