"""Run with Blender 5.3 --background --factory-startup --python."""
import json
from pathlib import Path

import bmesh
import bpy


def write(group, cases):
    path = Path(__file__).with_name(f'forma-{group}-blender.json')
    path.write_text(json.dumps(cases, separators=(',', ':')) + '\n', encoding='utf-8')


def fresh(verts, edges, faces):
    if bpy.context.edit_object:
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    data = bpy.data.meshes.new('Geometry')
    data.from_pydata(verts, edges, faces)
    data.update()
    obj = bpy.data.objects.new('Model', data)
    bpy.context.collection.objects.link(obj)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    return obj


domains = {'VERT': 'verts', 'EDGE': 'edges', 'FACE': 'faces'}


def snapshot(bm):
    for domain in domains.values():
        getattr(bm, domain).index_update()
    return dict(verts=[list(v.co) for v in bm.verts],
                edges=[[v.index for v in e.verts] for e in bm.edges],
                faces=[[v.index for v in f.verts] for f in bm.faces],
                selection={d: [e.index for e in getattr(bm, d) if e.select] for d in domains.values()})


def edit_case(geometry, mode, ids, op, params, *, location=(0, 0, 0), scale=(1, 1, 1), cursor=(0, 0, 0)):
    obj = fresh(*geometry)
    obj.location = location
    obj.scale = scale
    bpy.context.scene.cursor.location = cursor
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_mode(type=mode)
    bpy.ops.mesh.select_all(action='DESELECT')
    bm = bmesh.from_edit_mesh(obj.data)
    domain = getattr(bm, domains[mode])
    domain.ensure_lookup_table()
    for i in ids:
        domain[i].select_set(True)
        bm.select_history.add(domain[i])
    bm.select_flush_mode()
    bmesh.update_edit_mesh(obj.data)
    before = snapshot(bm)
    if op == 'mesh.merge' and mode == 'VERT':
        before['selection']['verts'] = list(ids)
    group, name = op.split('.')
    assert getattr(getattr(bpy.ops, group), name)(**params) == {'FINISHED'}
    case = dict(mode=mode, operator=op, params=params, before=before, after=snapshot(bmesh.from_edit_mesh(obj.data)))
    if op == 'mesh.merge' and params['type'] == 'CURSOR':
        case.update(location=location, scale=scale, cursor=cursor)
    return case


verts = [(0, 0, 0), (3, 0, 0), (3, 2, 0), (0, 2, 0), (1, 1, 4)]
faces = [(3, 2, 1, 0), (0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)]
pyramid = (verts, [], faces)
write('select-random', [
    edit_case(pyramid, mode, ids, 'mesh.select_random', dict(ratio=ratio, seed=seed, action=action))
    for mode, ids, ratio, seed, action in [
        ('VERT', [], .65, 0, 'SELECT'), ('EDGE', [0], .5, 23, 'SELECT'),
        ('FACE', range(5), .75, 12, 'DESELECT'), ('VERT', [1, 3], 0, 7, 'SELECT'),
        ('EDGE', [], 1, 2, 'SELECT'), ('VERT', [0, 1, 2, 3], .6, 1, 'DESELECT'),
        ('EDGE', range(8), .375, 2147483647, 'DESELECT')]])
write('vertex-random', [
    edit_case(pyramid, 'VERT', ids, 'transform.vertex_random', params)
    for ids, params in [(range(5), {}), (range(5), dict(offset=1, seed=0)),
                        ([1, 4], dict(offset=-.75, uniform=1, normal=1, seed=11)),
                        (range(5), dict(offset=.875, uniform=.25, normal=.4, seed=23))]] + [
    edit_case(([(0, 0, 0), (2, 1, 0), (3, -1, 1)], [(0, 1)], []),
              'VERT', range(3), 'transform.vertex_random', dict(offset=.5, normal=1, seed=4))])
wire = ([(x, 0, 0) for x in [0, 1, 5, 9, 11, 16, 20]], [(0, 1), (1, 2), (3, 4), (4, 5)], [])
pairs = ([(0, 0, 0), (.0625, 0, 0), (1, 0, 0), (1.0625, 0, 0)], [], [])
write('remove-doubles', [
    edit_case(pairs, 'VERT', ids, 'mesh.remove_doubles',
              dict(threshold=.125, use_unselected=outside, use_centroid=centroid))
    for ids, outside, centroid in [(range(4), False, True), (range(4), False, False),
                                    ([1, 2], True, True), ([1, 2], True, False)]])
write('merge-types', [
    edit_case(wire, 'VERT', [0, 1, 2, 3, 4, 6], 'mesh.merge', dict(type='COLLAPSE')),
    edit_case(pyramid, 'EDGE', [0], 'mesh.merge', dict(type='COLLAPSE')),
    edit_case(pyramid, 'EDGE', [0, 1], 'mesh.merge', dict(type='COLLAPSE')),
    edit_case(([(i, i % 2, 0) for i in range(9)], [(0, 2), (4, 6), (2, 4)], []),
              'EDGE', range(3), 'mesh.merge', dict(type='COLLAPSE')),
    edit_case(wire, 'VERT', [0, 6], 'mesh.merge', dict(type='COLLAPSE')),
    edit_case(wire, 'VERT', [2, 4], 'mesh.merge', dict(type='CURSOR'),
              location=(4, -2, 8), scale=(2, .5, 4), cursor=(3, 1, -4)),
    *[edit_case(wire, 'VERT', [4, 2], 'mesh.merge', dict(type=t))
      for t in ['CENTER', 'CURSOR', 'FIRST', 'LAST']]])
cases = []
for geometry in [pyramid, (verts, [], faces[:1]), (verts, [], []), (verts, [], faces[1:]),
                 ([(2, 0, 1), (5, 0, 1), (5, 3, 1), (4, 1, 1), (2, 3, 1)], [], [(0, 1, 2, 3, 4)])]:
    for kind in ['ORIGIN_CENTER_OF_MASS', 'ORIGIN_CENTER_OF_VOLUME']:
        obj = fresh(*geometry)
        obj.location = (4, -2, 1)
        obj.scale = (2, .5, 3)
        params = dict(type=kind)
        before = dict(verts=[list(v.co) for v in obj.data.vertices],
                      faces=[list(p.vertices) for p in obj.data.polygons])
        loc = list(obj.location)
        assert bpy.ops.object.origin_set(**params) == {'FINISHED'}
        cases.append(dict(before=before, location=loc, scale=list(obj.scale), params=params,
                          after=dict(location=list(obj.location), verts=[list(v.co) for v in obj.data.vertices])))
write('origin-mass', cases)

# Coplanar cutter and target isolate the closed-contour subdivision stage.
target = fresh([(-2, -2, 0), (2, -2, 0), (2, 2, 0), (-2, 2, 0)], [], [(0, 1, 2, 3)])
contour = [(-.5, -.5, 0), (.5, -.5, 0), (.5, .5, 0), (-.5, .5, 0)]
cutter = fresh(contour, [], [(0, 1, 2, 3)])
cutter.select_set(False)
target.select_set(True)
bpy.context.view_layer.objects.active = target
bpy.ops.object.mode_set(mode='EDIT')
cutter.select_set(True)
area = next(a for a in bpy.context.screen.areas if a.type == 'VIEW_3D')
region = next(r for r in area.regions if r.type == 'WINDOW')
with bpy.context.temp_override(area=area, region=region):
    bm = bmesh.from_edit_mesh(target.data)
    before = snapshot(bm)
    assert bpy.ops.mesh.knife_project(cut_through=True) == {'FINISHED'}
    after = snapshot(bmesh.from_edit_mesh(target.data))
    assert len(after['faces']) > len(before['faces'])
    write('knife-project', [dict(before=before, contour=contour, after=after)])
