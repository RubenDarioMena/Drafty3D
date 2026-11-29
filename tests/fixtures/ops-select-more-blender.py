# Blender 5.3 ground truth for the extended mesh selection and edge mark operators.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/ops-select-more-blender.py
import bpy, bmesh, json, os, sys

OUT = os.environ.get('OPS_SELECT_MORE_OUTPUT', os.path.join(os.path.dirname(__file__), 'ops-select-more-blender.json'))

def coord(v):
    return [float(x) for x in v.co]

def centre(el):
    if isinstance(el, bmesh.types.BMVert): return el.co.copy()
    if isinstance(el, bmesh.types.BMEdge): return (el.verts[0].co + el.verts[1].co) * 0.5
    return el.calc_center_median()

def vertex_key(v): return tuple(coord(v))
def edge_key(e): return sorted([vertex_key(v) for v in e.verts])
def face_key(f): return sorted(vertex_key(v) for v in f.verts)
def element_key(el):
    if isinstance(el, bmesh.types.BMVert): return coord(el)
    if isinstance(el, bmesh.types.BMEdge): return [list(p) for p in edge_key(el)]
    return [list(p) for p in face_key(el)]
def sort_key(value):
    if value and isinstance(value[0], list): return tuple(tuple(point) for point in value)
    return tuple(value)
def domain(el):
    if isinstance(el, bmesh.types.BMVert): return 'verts'
    if isinstance(el, bmesh.types.BMEdge): return 'edges'
    if isinstance(el, bmesh.types.BMFace): return 'faces'
    return None

def remove_objects():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects): bpy.data.objects.remove(obj, do_unlink=True)

def make_mesh(shape, mode):
    remove_objects()
    if shape in ('grid', 'warped_grid', 'hole_wire', 'hole_wire_noncontig', 'hole_wire_multiface', 'vertex_routes', 'wide_grid'):
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=5, y_subdivisions=5, size=2)
    elif shape == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
    elif shape in ('cube', 'cube_ngon', 'nested_cube'):
        bpy.ops.mesh.primitive_cube_add(size=2)
        if shape == 'nested_cube':
            outer = bpy.context.object
            bpy.ops.mesh.primitive_cube_add(size=1)
            bpy.ops.object.select_all(action='SELECT')
            bpy.context.view_layer.objects.active = outer
            bpy.ops.object.join()
    else: raise ValueError('unknown shape ' + shape)
    obj = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    if shape == 'vertex_routes':
        bm.clear()
        points = [(0, 0, 0), (5, 6, 0), (10, 0, 0), (8, 0.01, 0), (2, 0.01, 0)]
        verts = [bm.verts.new(point) for point in points]
        bm.faces.new(verts)
    elif shape == 'wide_grid':
        # One very wide column separates nearby faces; a low ridge bends the
        # unique four-hop route while the six-hop neighboring row stays flat.
        columns = (-1.0, -0.9, -0.8, 1.2, 1.3, 1.4)
        for vert in bm.verts:
            column = round((vert.co.x + 1.0) * 2.5)
            vert.co.x = columns[column]
            row = round((vert.co.y + 1.0) * 2.5)
            vert.co.z = 3.0 if column in (2, 3) and row == 0 else 0.0
    elif shape == 'warped_grid':
        for v in bm.verts:
            if close(v.co.x, 0.2) and close(v.co.y, 0.2): v.co.z = 1.75
            elif close(v.co.x, -0.2) and close(v.co.y, 0.6): v.co.z = 0.35
    elif shape == 'cube_ngon':
        top = next(f for f in bm.faces if f.normal.z > 0.9)
        split_edge = max(top.edges, key=lambda e: e.calc_length())
        bmesh.utils.edge_split(split_edge, split_edge.verts[0], 0.5)
    elif shape in ('hole_wire', 'hole_wire_noncontig', 'hole_wire_multiface'):
        hole = min(bm.faces, key=lambda f: (centre(f).x ** 2 + centre(f).y ** 2))
        bmesh.ops.delete(bm, geom=[hole], context='FACES_ONLY')
        a = bm.verts.new((2.0, 0.0, 0.0)); b = bm.verts.new((3.0, 0.0, 0.0)); bm.edges.new((a, b))
        bm.verts.new((4.0, 0.0, 0.0))
        if shape == 'hole_wire_noncontig':
            shared = next(f for f in bm.faces if near(centre(f), (-0.8, -0.8, 0)))
            bmesh.ops.reverse_faces(bm, faces=[shared])
        elif shape == 'hole_wire_multiface':
            shared = next(e for e in bm.edges if len(e.link_faces) == 2 and close(centre(e).x, -.6) and close(centre(e).y, 0))
            apex = bm.verts.new((3.0, 1.0, 2.0))
            bm.faces.new((shared.verts[0], shared.verts[1], apex))
    bm.normal_update(); bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    bpy.ops.mesh.select_mode(type=mode)
    bpy.ops.mesh.select_all(action='DESELECT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    return bm

def close(a, b, tol=0.002): return abs(a - b) <= tol
def near(point, expected, tol=0.002): return all(close(a, b, tol) for a, b in zip(point, expected))
def within(point, lo, hi, tol=0.002): return all(lo - tol <= point[i] <= hi + tol for i in range(3))

def choose(bm, mode, predicate, active_index=-1):
    seq = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[mode]
    selected = sorted((el for el in seq if predicate(el, centre(el))), key=lambda el: sort_key(element_key(el)))
    for el in selected: el.select_set(True)
    bm.select_flush_mode()
    bm.select_history.clear()
    if selected:
        bm.select_history.add(selected[active_index])
    bmesh.update_edit_mesh(bpy.context.object.data)
    return selected

def grid_loop(el, c):
    # A 2x2 face rectangle bounded by grid coordinates -0.6 and 0.2.
    lo, hi = -0.6, 0.2
    if not all(lo - .002 <= v.co.x <= hi + .002 and lo - .002 <= v.co.y <= hi + .002 for v in el.verts): return False
    return all(any(close(v.co.x, q) for q in (lo, hi)) or any(close(v.co.y, q) for q in (lo, hi)) for v in el.verts)

def selected_summary(bm):
    return {d: sorted((element_key(el) for el in seq if el.select), key=sort_key)
            for d, seq in [('verts', bm.verts), ('edges', bm.edges), ('faces', bm.faces)]}

def active_summary(bm):
    active = bm.select_history.active
    return {'domain': domain(active), 'element': element_key(active)} if active and domain(active) else None

def snapshot(bm, mode):
    bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    verts = sorted(bm.verts, key=vertex_key)
    vert_index = {vert: i for i, vert in enumerate(verts)}
    edges = sorted(bm.edges, key=edge_key)
    faces = sorted(bm.faces, key=face_key)
    face_cycles = []
    for face in faces:
        cycle = [vert_index[vert] for vert in face.verts]
        start = cycle.index(min(cycle))
        face_cycles.append(cycle[start:] + cycle[:start])
    return {
        'selectMode': mode,
        'verts': [coord(v) for v in verts],
        'edges': [sorted(vert_index[v] for v in e.verts) for e in edges],
        'faces': face_cycles,
        'selection': selected_summary(bm),
        'activeElement': active_summary(bm),
        'seams': sorted((element_key(e) for e in bm.edges if e.seam), key=sort_key),
        'sharpEdges': sorted((element_key(e) for e in bm.edges if not e.smooth), key=sort_key),
    }

CASES = []
def add(name, shape, mode, predicate, operator, params=None, active_index=-1, pre_marks=None):
    params = params or {}
    bm = make_mesh(shape, mode)
    selected = choose(bm, mode, predicate, active_index)
    if pre_marks:
        for edge in bm.edges:
            if pre_marks(edge, centre(edge)):
                if 'seam' in pre_marks.flags: edge.seam = True
                if 'sharp' in pre_marks.flags: edge.smooth = False
    bm.select_history.validate()
    before = snapshot(bm, mode)
    entry = {'name': name, 'shape': shape, 'selectMode': mode, 'operator': 'mesh.' + operator,
             'params': params, 'before': before}
    try:
        getattr(bpy.ops.mesh, operator)(**params)
        bm = bmesh.from_edit_mesh(bpy.context.object.data)
        bm.verts.ensure_lookup_table(); bm.edges.ensure_lookup_table(); bm.faces.ensure_lookup_table()
        after = snapshot(bm, mode)
        entry['afterSelect'] = after['selection']
        entry['activeElement'] = after['activeElement']
        if operator in ('mark_seam', 'mark_sharp'):
            entry['afterMarks'] = after['seams'] if operator == 'mark_seam' else after['sharpEdges']
    except Exception as exc:
        entry['error'] = str(exc)
    CASES.append(entry)
    print('CASE', name, 'error=' + entry['error'] if 'error' in entry else
          {d: len(v) for d, v in entry['afterSelect'].items()})

# Loop to region: both Blender size choices on the same closed 2x2-cell boundary.
for bigger in (False, True):
    add('loop-to-region-grid-' + ('bigger' if bigger else 'smaller'), 'grid', 'EDGE', grid_loop,
        'loop_to_region', {'select_bigger': bigger})

# The vertex route has two edges by topology and three by geometry. The face
# grid has a unique four-hop row route by topology and a six-hop flat detour by geometry.
for topology in (False, True):
    def endpoints(el, c): return near(c, (0, 0, 0)) or near(c, (10, 0, 0))
    add('shortest-vertices-' + ('topology' if topology else 'distance'), 'vertex_routes', 'VERT', endpoints,
        'shortest_path_select', {'use_face_step': False, 'use_topology_distance': topology}, active_index=-1)
    def face_endpoints(el, c): return near(c, (-0.95, -0.8, 0)) or near(c, (1.35, -0.8, 0))
    add('shortest-faces-' + ('topology' if topology else 'distance'), 'wide_grid', 'FACE', face_endpoints,
        'shortest_path_select', {'use_face_step': False, 'use_topology_distance': topology}, active_index=-1)

# Checker Deselect from an active grid edge loop and from a selected face strip.
add('nth-grid-edge-loop', 'grid', 'EDGE', lambda e,c: close(c.y,-0.2) and abs(e.verts[0].co.y-e.verts[1].co.y)<.002,
    'select_nth', {'skip':1,'nth':1,'offset':0}, active_index=0)
add('nth-grid-edge-loop-nth2', 'grid', 'EDGE', lambda e,c: close(c.y,-0.2) and abs(e.verts[0].co.y-e.verts[1].co.y)<.002,
    'select_nth', {'skip':1,'nth':2,'offset':0}, active_index=0)
add('nth-grid-face-strip-offset', 'grid', 'FACE', lambda f,c: close(c.y,-0.4),
    'select_nth', {'skip':1,'nth':1,'offset':1}, active_index=0)

# Similar faces: area and side-count comparisons, normals, coplanarity.
face_seed_large = lambda f,c: c.z > .65 and c.x > .2 and c.y > .2
face_seed_small = lambda f,c: len(f.verts) == 3 and c.z < -.8
add('similar-face-area-equal', 'sphere', 'FACE', face_seed_large,
    'select_similar', {'type':'FACE_AREA','compare':'EQUAL','threshold':0.02})
add('similar-face-area-greater', 'sphere', 'FACE', face_seed_large,
    'select_similar', {'type':'FACE_AREA','compare':'GREATER','threshold':0.001})
add('similar-face-area-less', 'sphere', 'FACE', face_seed_small,
    'select_similar', {'type':'FACE_AREA','compare':'LESS','threshold':0.001})
add('similar-face-sides-equal', 'cube_ngon', 'FACE', lambda f,c: len(f.verts) == 5,
    'select_similar', {'type':'FACE_SIDES','compare':'EQUAL','threshold':0.0})
add('similar-face-normal-equal', 'cube', 'FACE', lambda f,c: f.normal.z > .9,
    'select_similar', {'type':'FACE_NORMAL','compare':'EQUAL','threshold':0.05})
add('similar-face-coplanar-equal', 'grid', 'FACE', lambda f,c: near(c,(0,0,0)),
    'select_similar', {'type':'FACE_COPLANAR','compare':'EQUAL','threshold':0.01})
# Similar edges cover all requested metrics and both inequalities.
add('similar-edge-length-greater', 'grid', 'EDGE', lambda e,c: close(e.calc_length(),.4),
    'select_similar', {'type':'EDGE_LENGTH','compare':'GREATER','threshold':0.1})
add('similar-edge-length-less', 'cube', 'EDGE', lambda e,c: close(e.calc_length(),2) and close(c.y,1) and close(c.z,1),
    'select_similar', {'type':'EDGE_LENGTH','compare':'LESS','threshold':0.1})
add('similar-edge-direction-equal', 'cube', 'EDGE', lambda e,c: close(c.x,1) and close(c.y,1) and abs(e.verts[0].co.z-e.verts[1].co.z) > .5,
    'select_similar', {'type':'EDGE_DIR','compare':'EQUAL','threshold':0.02})
add('similar-edge-face-angle-greater', 'cube', 'EDGE', lambda e,c: close(c.y,-1) and close(c.z,1),
    'select_similar', {'type':'EDGE_FACE_ANGLE','compare':'GREATER','threshold':0.1})

# Face side selection on a cube and the n-gon cube; include extend behavior.
add('sides-equal-cube', 'cube', 'FACE', lambda f,c: f.normal.x > .9,
    'select_face_by_sides', {'number':4,'type':'EQUAL','extend':False})
add('sides-greater-ngon', 'cube_ngon', 'FACE', lambda f,c: len(f.verts) == 5,
    'select_face_by_sides', {'number':4,'type':'GREATER','extend':False})
add('sides-notequal-extend', 'cube_ngon', 'FACE', lambda f,c: len(f.verts) == 5,
    'select_face_by_sides', {'number':4,'type':'NOTEQUAL','extend':True})

# Non-manifold classification on a mesh with a hole, a wire edge, and an isolated vertex.
add('nonmanifold-all-hole-wire', 'hole_wire', 'EDGE', lambda e,c: False,
    'select_non_manifold', {'extend':False,'use_wire':True,'use_boundary':True,'use_multi_face':True,'use_non_contiguous':True,'use_verts':False})
add('nonmanifold-boundary-only', 'hole_wire', 'EDGE', lambda e,c: False,
    'select_non_manifold', {'extend':False,'use_wire':False,'use_boundary':True,'use_multi_face':False,'use_non_contiguous':False,'use_verts':True})
add('nonmanifold-wire-only', 'hole_wire', 'VERT', lambda e,c: False,
    'select_non_manifold', {'extend':False,'use_wire':True,'use_boundary':False,'use_multi_face':False,'use_non_contiguous':False,'use_verts':True})
add('nonmanifold-noncontiguous-only', 'hole_wire_noncontig', 'EDGE', lambda e,c: False,
    'select_non_manifold', {'extend':False,'use_wire':False,'use_boundary':False,'use_multi_face':False,'use_non_contiguous':True,'use_verts':False})
add('nonmanifold-multi-face-only', 'hole_wire_multiface', 'EDGE', lambda e,c: False,
    'select_non_manifold', {'extend':False,'use_wire':False,'use_boundary':False,'use_multi_face':True,'use_non_contiguous':False,'use_verts':True})

# Loose geometry in vertex and edge select modes.
add('loose-verts-wire-and-point', 'hole_wire', 'VERT', lambda e,c: False, 'select_loose', {'extend':False})
add('loose-edges-and-point', 'hole_wire', 'EDGE', lambda e,c: False, 'select_loose', {'extend':False})

# Interior faces: a closed cube and a surface with a hole.
add('interior-cube', 'cube', 'FACE', lambda f,c: f.normal.x > .9, 'select_interior_faces')
add('interior-grid-hole', 'hole_wire', 'FACE', lambda f,c: True, 'select_interior_faces')
add('interior-multiface-edge', 'hole_wire_multiface', 'FACE', lambda f,c: False, 'select_interior_faces')
add('interior-nested-shell', 'nested_cube', 'FACE', lambda f,c: False, 'select_interior_faces')

# Mark and clear seam/sharp flags on a deterministic row of edges.
row = lambda e,c: close(e.verts[0].co.y,-0.2) and close(e.verts[1].co.y,-0.2)
for mark in ('mark_seam','mark_sharp'):
    add(mark+'-set', 'grid', 'EDGE', row, mark, {'clear':False})
    def preset(e,c): return row(e,c)
    preset.flags = {'seam' if mark == 'mark_seam' else 'sharp'}
    add(mark+'-clear', 'grid', 'EDGE', row, mark, {'clear':True}, pre_marks=preset)

output = {'blender': bpy.app.version_string,
          'note': 'Selection and active elements use exact geometric signatures. Vertex coordinates retain Blender float precision without rounding.',
          'cases': CASES}
with open(OUT, 'w', encoding='utf8', newline='\n') as f:
    json.dump(output, f, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)
    f.write('\n')
print('WROTE', OUT, len(CASES), 'cases')
