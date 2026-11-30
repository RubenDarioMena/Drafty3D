"""Compact Blender 5.3 snapshots for Grid Fill topology and selection.

Run with:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/fill-grid-blender.py
"""
import bpy, bmesh, json, math, os, sys

OUTPUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.path.splitext(__file__)[0] + '.json'


def reset():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_obj(name, verts, faces=(), edges=()):
    me = bpy.data.meshes.new(name + 'Mesh')
    me.from_pydata(verts, edges, faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    return ob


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


def set_edit_selection(ob, selector):
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_mode(type='EDGE')
    bpy.ops.mesh.select_all(action='DESELECT')
    bm = stabilize_edit_order(ob)
    bm.edges.ensure_lookup_table()
    for edge in bm.edges: edge.select_set(bool(selector(edge)))
    bm.select_flush_mode()
    bmesh.update_edit_mesh(ob.data, loop_triangles=False, destructive=False)


def snapshot(ob):
    me = ob.data
    me.update()
    return {
        'verts': [[float(c) for c in v.co] for v in me.vertices],
        'edges': [list(e.vertices) for e in me.edges],
        'faces': [list(p.vertices) for p in me.polygons],
        'selection': {
            'verts': [v.index for v in me.vertices if v.select],
            'edges': [e.index for e in me.edges if e.select],
            'faces': [p.index for p in me.polygons if p.select],
        },
    }


def record(name, params, create, selector, active_vertex=None):
    reset()
    ob = create()
    set_edit_selection(ob, selector)
    bpy.ops.object.mode_set(mode='OBJECT')
    before = snapshot(ob)
    if active_vertex is not None:
        before['activeElement'] = {'domain': 'verts', 'index': active_vertex}
    bpy.ops.object.mode_set(mode='EDIT')
    if active_vertex is not None:
        bm = bmesh.from_edit_mesh(ob.data)
        bm.verts.ensure_lookup_table()
        bm.select_history.clear()
        bm.select_history.add(bm.verts[active_vertex])
        bmesh.update_edit_mesh(ob.data, loop_triangles=False, destructive=False)
    bpy.ops.mesh.fill_grid(**params)
    bpy.ops.object.mode_set(mode='OBJECT')
    return {'name': name, 'params': params, 'before': before, 'after': snapshot(ob)}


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
            if 2 <= x < 2 + loop_a and 2 <= y < 2 + loop_b: continue
            a = y * (x_cells + 1) + x
            faces.append((a, a + 1, a + x_cells + 2, a + x_cells + 1))
    return make_obj('GridHole', verts, faces)


def grid_hole_selection(edge, loop_a, loop_b):
    if len(edge.link_faces) != 1: return False
    a, b = [vertex.co for vertex in edge.verts]
    inside = lambda p: 2 <= p.x <= 2 + loop_a and 2 <= p.y <= 2 + loop_b
    boundary = lambda p: p.x in (2, 2 + loop_a) or p.y in (2, 2 + loop_b)
    return inside(a) and inside(b) and boundary(a) and boundary(b)


def nonplanar_loop(loop_a, loop_b):
    count = 2 * (loop_a + loop_b)
    verts = []
    for i in range(count):
        angle = 2 * math.pi * i / count
        radius = 1.0 + 0.11 * math.sin(3 * angle) + 0.06 * math.cos(5 * angle)
        verts.append((2.4 + 1.7 * radius * math.cos(angle),
                      4.1 + 2.1 * radius * math.sin(angle),
                      0.37 * math.sin(2 * angle) + 0.19 * math.cos(3 * angle)))
    return make_obj('NonplanarLoop', verts, edges=[(i, (i + 1) % count) for i in range(count)])


def jittered_grid_loop(count, with_faces=False):
    inner = []
    for i in range(count):
        angle = (2 * math.pi * i / count + 0.12 * math.sin(i * 1.73) +
                 0.045 * math.cos(i * 2.41))
        radius = (1.0 + 0.14 * math.sin(i * 2.17) + 0.075 * math.cos(i * 3.11) +
                  0.035 * math.sin(i * 4.37))
        inner.append((radius * math.cos(angle) * (1.0 + 0.08 * math.sin(i * 0.83)),
                      radius * math.sin(angle) * (0.86 + 0.11 * math.cos(i * 1.19)),
                      0.19 * math.sin(i * 1.37) + 0.07 * math.cos(i * 2.09)))
    edges = [(i, (i + 1) % count) for i in range(count)]
    verts = list(inner)
    faces = []
    if with_faces:
        outer = [(x * 1.85, y * 1.85, z + 2.5) for x, y, z in inner]
        verts.extend(outer)
        faces = [(i, (i + 1) % count, count + (i + 1) % count, count + i) for i in range(count)]
        edges = []
    return make_obj('JitteredGridLoop', verts, faces, edges)


def jittered_grid_loop_selection(edge):
    return all(abs(vertex.co.z) < 1.0 for vertex in edge.verts)


def square_loop():
    verts = [[-1 + 0.5*x, -1 + 0.5*y, 0.03*((x*3+y*2)%4)] for y in range(5) for x in range(5)]
    faces = []
    for y in range(4):
        for x in range(4):
            if x in (1, 2) and y in (1, 2): continue
            a = y*5+x
            faces.append((a, a+1, a+6, a+5))
    return make_obj('Loop', verts, faces)


def square_selection(edge):
    return len(edge.link_faces) == 1 and all(abs(v.co.x) <= 0.51 and abs(v.co.y) <= 0.51 for v in edge.verts)


def two_edge_rails():
    verts, edges = [], []
    rail_count = 6
    for side in (-1, 1):
        start = len(verts)
        for i in range(rail_count):
            t = i / (rail_count - 1)
            verts.append((-2.0 + 4.0*t + 0.11*math.sin(i*1.61 + side),
                          side*(1.0 + 0.12*math.sin(i*1.87 + side*0.4)),
                          0.18*math.sin(i*1.29 + side*0.7) + 0.06*math.cos(i*2.13)))
        edges.extend((start+i, start+i+1) for i in range(rail_count-1))
    edges.extend([(0, rail_count), (rail_count-1, 2*rail_count-1)])
    return make_obj('TwoJitteredEdgeRails', verts, edges=edges)


def two_edge_rails_selection(edge):
    return edge.verts[0].co.y * edge.verts[1].co.y > 0


def sharp_corner_loop():
    verts = []
    for i in range(12):
        angle = 2 * math.pi * i / 12
        radius = 2.0 if i == 10 else 1.0
        verts.append((radius * math.cos(angle), radius * math.sin(angle), 0.0))
    return make_obj('SharpCornerLoop', verts, edges=[(i, (i + 1) % 12) for i in range(12)])


def span_calc_loop():
    verts = ([(x, 0.0, 0.0) for x in range(4)] +
             [(3.0, y, 0.0) for y in range(1, 6)] +
             [(x, 5.0, 0.0) for x in (2, 1, 0)] +
             [(0.0, y, 0.0) for y in (4, 3, 2, 1)])
    return make_obj('SpanCalcLoop', verts, edges=[(i, (i + 1) % len(verts)) for i in range(len(verts))])


cases = []
for span in (3, 2):
    cases.append(record(f'fill-span-{span}', {'span': span, 'offset': 1, 'use_interp_simple': False},
        square_loop, square_selection))

for loop_a, loop_b, span, offset in [(2, 4, 2, 0), (2, 4, 3, 0), (3, 5, 3, 2)]:
    for shape in ('planar', 'nonplanar'):
        for simple in (False, True):
            name = f'fill-grid-{shape}-{2*(loop_a+loop_b)}-loop-span{span}-offset{offset}-simple{"on" if simple else "off"}'
            create = (lambda a=loop_a, b=loop_b: grid_hole(a, b, False)) if shape == 'planar' else (lambda a=loop_a, b=loop_b: nonplanar_loop(a, b))
            selector = (lambda edge, a=loop_a, b=loop_b: grid_hole_selection(edge, a, b)) if shape == 'planar' else (lambda edge: True)
            cases.append(record(name, {'span': span, 'offset': offset, 'use_interp_simple': simple}, create, selector))

span_by_offset = {
    12: {-1: 2, 0: 3, 1: 4, 2: 5, 3: 2, 5: 3},
    14: {-1: 3, 0: 3, 1: 4, 2: 3, 3: 4, 5: 3},
    16: {-1: 2, 0: 3, 1: 4, 2: 5, 3: 6, 5: 7},
    20: {-1: 2, 0: 3, 1: 4, 2: 5, 3: 6, 5: 4},
}
for count in (12, 14, 16, 20):
    for offset_index, offset in enumerate((-1, 0, 1, 2, 3, 5)):
        span = span_by_offset[count][offset]
        for kind_index, (kind, with_faces) in enumerate((('wire', False), ('faces', True))):
            simple = (offset_index + kind_index) % 2 == 0
            name = f'fill-grid-jitter-{kind}-n{count}-span{span}-offset{offset}-simple{"on" if simple else "off"}'
            selector = jittered_grid_loop_selection if with_faces else (lambda edge: True)
            cases.append(record(name, {'span': span, 'offset': offset, 'use_interp_simple': simple},
                lambda n=count, f=with_faces: jittered_grid_loop(n, f), selector))
    extras = {
        12: [(0, 3, 'wire', False), (0, 3, 'faces', True), (5, 3, 'wire', True), (5, 3, 'faces', False)],
        14: [(1, 4, 'wire', False), (1, 4, 'faces', True), (5, 3, 'wire', True), (5, 3, 'faces', False)],
        16: [(2, 5, 'wire', True), (2, 5, 'faces', False), (3, 6, 'wire', False), (3, 6, 'faces', True)],
        20: [(5, 4, 'wire', True), (5, 4, 'faces', False), (3, 6, 'wire', False), (3, 6, 'faces', True)],
    }[count]
    for offset, span, kind, simple in extras:
        with_faces = kind == 'faces'
        name = f'fill-grid-jitter-{kind}-n{count}-span{span}-offset{offset}-simple{"on" if simple else "off"}'
        selector = jittered_grid_loop_selection if with_faces else (lambda edge: True)
        cases.append(record(name, {'span': span, 'offset': offset, 'use_interp_simple': simple},
            lambda n=count, f=with_faces: jittered_grid_loop(n, f), selector))

cases.append(record('fill-grid-jitter-two-edge-rails-span2-offset3-simpleoff',
    {'span': 2, 'offset': 3, 'use_interp_simple': False}, two_edge_rails, two_edge_rails_selection))

cases.append(record('fill-grid-unique-sharp-corner-far-from-index0',
    {'span': 3, 'offset': 0, 'use_interp_simple': True}, sharp_corner_loop, lambda edge: True))
cases.append(record('fill-grid-active-vertex-overrides-sharpest-corner',
    {'span': 3, 'offset': 0, 'use_interp_simple': True}, sharp_corner_loop, lambda edge: True,
    active_vertex=2))
cases.append(record('fill-grid-span-unset-uses-loop-corners',
    {'offset': 0, 'use_interp_simple': True}, span_calc_loop, lambda edge: True))

with open(OUTPUT, 'w', encoding='utf-8', newline='\n') as stream:
    json.dump({'blender': bpy.app.version_string, 'cases': cases}, stream,
              separators=(',', ':'), sort_keys=True, allow_nan=False)
    stream.write('\n')
print('Wrote', OUTPUT, 'with', len(cases), 'compact Grid Fill cases')
