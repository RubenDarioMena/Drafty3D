"""Generate the Data Transfer oracle with Blender in background factory-startup mode."""
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector


def grid(name, n, wavy):
    verts = []
    for j in range(n):
        for i in range(n):
            x, y = (2 * i / (n - 1) - 1), (2 * j / (n - 1) - 1)
            if wavy:
                verts.append((1.1*x + .07*y, .97*y - .08*x, .21*math.cos(3*x + y)))
            else:
                verts.append((x + .25*math.sin(3*y + 2*x), y + .14*math.cos(2*x-y), .12*x*y))
    faces = [(a, a+1, a+1+n, a+n) for j in range(n-1) for i in range(n-1) for a in [j*n+i]]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    if not wavy:
        # A seam through the grid splits the source into two UV islands.
        for edge in mesh.edges:
            edge.use_seam = all(v % n == 1 for v in edge.vertices)
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(ob)
    return ob


def canonical_sphere():
    bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6)
    ob = bpy.context.object
    # BMesh primitive creation varies the face/edge order between processes.
    # Fix the input topology before assigning any index-dependent attributes.
    original = ob.data
    faces = []
    for polygon in original.polygons:
        cycle = list(polygon.vertices)
        start = cycle.index(min(cycle))
        faces.append(cycle[start:] + cycle[:start])
    mesh = bpy.data.meshes.new('sphere')
    edges = sorted(tuple(sorted(edge.vertices)) for edge in original.edges)
    mesh.from_pydata([list(v.co) for v in original.vertices], edges, sorted(faces))
    mesh.update()
    ob.data = mesh
    return ob


def decorate(ob, source):
    ob.location = (.09, -.06, .03) if source else (-.07, .04, .12)
    ob.rotation_euler = (.04, -.1, .13) if source else (.08, .03, -.07)
    ob.scale = (1.02, .94, 1.08) if source else (.93, 1.03, .88)
    groups = ['A', 'B'] if source else ['B', 'A', 'Mask']
    for k, name in enumerate(groups):
        group = ob.vertex_groups.new(name=name)
        for v in ob.data.vertices:
            if k == 1 and v.index % (4 if source else 7) == 0:
                continue
            value = ((v.index*(7+k) + 3*k + (0 if source else 4)) % 19) / 18
            group.add([v.index], value, 'REPLACE')
    ob.vertex_groups.active_index = 1
    uv = ob.data.uv_layers.active or ob.data.uv_layers.new(name='UVMap')
    for p in ob.data.polygons:
        p.use_smooth = p.index % 3 != 0
        for i in p.loop_indices:
            v = ob.data.vertices[ob.data.loops[i].vertex_index]
            uv.uv[i].vector = (.21*v.co.x + .09*p.index, .31*v.co.y + .04*p.index)
    bpy.context.view_layer.update()


def snapshot(ob):
    m = ob.data
    return dict(verts=[list(v.co) for v in m.vertices], edges=[list(e.vertices) for e in m.edges],
                faces=[list(p.vertices) for p in m.polygons], smooth=[p.index for p in m.polygons if p.use_smooth],
                seams=[e.index for e in m.edges if e.use_seam],
                matrix=[x for col in ob.matrix_world.col for x in col],
                groups=[g.name for g in ob.vertex_groups], active=ob.vertex_groups.active_index,
                weights=[{ob.vertex_groups[g.group].name:g.weight for g in v.groups} for v in m.vertices],
                uv=[[list(m.uv_layers.active.uv[i].vector) for i in p.loop_indices] for p in m.polygons])


def evaluate(src, dst, mapping, options):
    m = dst.modifiers.new('Transfer', 'DATA_TRANSFER')
    m.object = src
    vertex = mapping in VERT
    if vertex:
        m.use_vert_data = True
        m.data_types_verts = {'VGROUP_WEIGHTS'}
        m.vert_mapping = mapping
    else:
        m.use_loop_data = True
        m.data_types_loops = {'UV'}
        m.loop_mapping = mapping.removeprefix('UV_')
        # Enabling weights exposes the full mix-mode enum in Blender's RNA.
        if options.get('mix_mode', 'REPLACE') != 'REPLACE':
            m.use_vert_data = True
            m.data_types_verts = {'VGROUP_WEIGHTS'}
    for k,v in options.items():
        # RNA exposes individual source groups by name in Blender 5.3.
        if k == 'layers_vgroup_select_src' and v == 'ACTIVE':
            v = src.vertex_groups.active.name
        setattr(m, k, v)
    evaluated = dst.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = evaluated.data
    if vertex:
        values = [[list(v.co), {evaluated.vertex_groups[g.group].name:g.weight for g in v.groups}]
                  for v in mesh.vertices]
    else:
        values = [[list(p.center), [[list(mesh.vertices[mesh.loops[i].vertex_index].co),
                                    list(mesh.uv_layers.active.uv[i].vector)] for i in p.loop_indices]]
                  for p in mesh.polygons]
    dst.modifiers.remove(m)
    return dict(domain='VERT' if vertex else 'CORNER', mapping=mapping.removeprefix('UV_'),
                options=options, values=values)


VERT = ['NEAREST','EDGE_NEAREST','EDGEINTERP_NEAREST','POLY_NEAREST','POLYINTERP_NEAREST','POLYINTERP_VNORPROJ']
LOOP = ['NEAREST_NORMAL','NEAREST_POLYNOR','NEAREST_POLY','UV_POLYINTERP_NEAREST','POLYINTERP_LNORPROJ']
pairs = {}
for name in ['grid','sphere']:
    if name == 'grid':
        src, dst = grid('subdivided', 4, False), grid('wavy', 6, True)
    else:
        src = canonical_sphere()
        bpy.ops.mesh.primitive_cube_add(size=1.65)
        dst = bpy.context.object
    decorate(src, True)
    decorate(dst, False)
    variants = [(mode, {}) for mode in VERT + LOOP]
    for mode in ['POLYINTERP_NEAREST','UV_POLYINTERP_NEAREST']:
        variants.extend((mode, opts) for opts in [
            {'use_object_transform':False}, {'use_max_distance':True,'max_distance':.17},
            {'vertex_group':'Mask'}, {'vertex_group':'Mask','invert_vertex_group':True},
            *[{'mix_mode':mix,'mix_factor':.37} for mix in
              ['REPLACE','ABOVE_THRESHOLD','BELOW_THRESHOLD','MIX','ADD','SUB','MUL']]])
    variants.extend(('NEAREST', {'layers_vgroup_select_src':s,'layers_vgroup_select_dst':d})
                    for s,d in [('ACTIVE','NAME'),('ACTIVE','INDEX'),('ALL','INDEX')])
    variants.extend((mode, {'ray_radius':.08}) for mode in ['POLYINTERP_VNORPROJ','POLYINTERP_LNORPROJ'])
    variants.extend((mode, {'ray_radius':.08,'use_max_distance':True,'max_distance':1.5})
                    for mode in ['POLYINTERP_VNORPROJ','POLYINTERP_LNORPROJ'])
    variants.append(('NEAREST_POLYNOR', {'islands_precision':.5}))
    if name == 'sphere':
        # Several cube vertices are within reach of an edge but not its endpoints.
        variants.extend((mode, {'use_max_distance':True,'max_distance':.4})
                        for mode in ['NEAREST','EDGE_NEAREST'])
    pairs[name] = dict(source=snapshot(src), destination=snapshot(dst),
                       cases=[evaluate(src,dst,mode,opts) for mode,opts in variants])

# An exact shared-edge hit and a four-way vertex tie, with different data
# on each candidate. Preserve the input edge orientation for midpoint ties.
def tie_object(name, verts, faces):
    mesh = bpy.data.meshes.new(name)
    edges = sorted({tuple(sorted((a, face[i-1]))) for face in faces for i, a in enumerate(face)})
    mesh.from_pydata(verts, edges, faces)
    mesh.update()
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(ob)
    return ob


src = tie_object('square', [(1,1,0),(-1,1,0),(-1,-1,0),(1,-1,0)], [(0,1,2),(0,2,3)])
dst = tie_object('probe', [(0,0,.25),(.5,.75,.25),(.75,.5,.25)], [(0,2,1)])
decorate(src, True)
decorate(dst, False)
pairs['ties'] = dict(source=snapshot(src), destination=snapshot(dst),
                     cases=[evaluate(src,dst,mode,{'use_object_transform':False})
                            for mode in VERT + LOOP])

def channels(mesh):
    def colors(name):
        layer = mesh.color_attributes[name]
        return [list(c.color) for c in layer.data]

    return dict(sharp=[e.use_edge_sharp for e in mesh.edges], seam=[e.use_seam for e in mesh.edges],
                crease=[d.value for d in mesh.attributes['crease_edge'].data],
                bevel=[d.value for d in mesh.attributes['bevel_weight_edge'].data],
                smooth=[p.use_smooth for p in mesh.polygons], point=colors('Point'), corner=colors('Corner'),
                byte=[list(c.color_srgb) for c in mesh.color_attributes['Byte'].data],
                normals=[list(n.vector) for n in mesh.corner_normals])


def decorate_channels(ob, phase):
    mesh = ob.data
    for attr, step in [('crease_edge', 7), ('bevel_weight_edge', 3)]:
        layer = mesh.attributes.new(attr, 'FLOAT', 'EDGE')
        for i, d in enumerate(layer.data):
            d.value = ((i * step + phase) % 17) / 16
    for e in mesh.edges:
        e.use_edge_sharp = (e.index + phase) % 4 == 0
        e.use_seam = (e.index + phase) % 3 == 0
    for name, domain in [('Point', 'POINT'), ('Corner', 'CORNER'), ('Byte', 'CORNER')]:
        layer = mesh.color_attributes.new(name, 'BYTE_COLOR' if name == 'Byte' else 'FLOAT_COLOR', domain)
        for i, d in enumerate(layer.data):
            d.color = [((i * (j + 2) + j + phase) % 13) / 12 for j in range(4)]


def channel_case(src, dst, domain, types, mapping, options):
    mod = dst.modifiers.new('Channels', 'DATA_TRANSFER')
    mod.object = src
    setattr(mod, 'use_' + domain + '_data', True)
    plural = {'vert':'verts', 'edge':'edges', 'loop':'loops', 'poly':'polys'}[domain]
    setattr(mod, 'data_types_' + plural, set(types))
    setattr(mod, domain + '_mapping', mapping)
    if types == ['CUSTOM_NORMAL'] and options.get('mix_mode') in ('ABOVE_THRESHOLD','BELOW_THRESHOLD'):
        mod.use_vert_data = True
        mod.data_types_verts = {'VGROUP_WEIGHTS'}
    for k, v in options.items():
        setattr(mod, k, v)
    evaluated_mesh = dst.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    values = channels(evaluated_mesh)
    keys = {'vert':['point'], 'edge':['sharp','seam','crease','bevel'],
            'loop':['corner','byte'] if 'COLOR_CORNER' in types else ['normals'], 'poly':['smooth']}[domain]
    case = dict(domain=domain, types=types, mapping=mapping, options=options,
                values={k:values[k] for k in keys})
    if 'CUSTOM_NORMAL' in types:
        case['encodedNormals'] = [list(item.value) for item in evaluated_mesh.attributes['custom_normal'].data]
    dst.modifiers.remove(mod)
    return case


src, dst = grid('channel source', 4, False), grid('channel destination', 4, True)
decorate(src, True)
decorate(dst, False)
decorate_channels(src, 1)
decorate_channels(dst, 8)
channel_pair = dict(source=dict(**snapshot(src), channels=channels(src.data)),
                    destination=dict(**snapshot(dst), channels=channels(dst.data)), cases=[])
for domain, types, modes in [
        ('vert', ['COLOR_VERTEX'], ['TOPOLOGY','POLYINTERP_NEAREST']),
        ('loop', ['COLOR_CORNER'], ['TOPOLOGY','POLYINTERP_NEAREST']),
        ('loop', ['CUSTOM_NORMAL'], ['TOPOLOGY','POLYINTERP_NEAREST']),
        ('edge', ['SEAM','SHARP_EDGE','CREASE','BEVEL_WEIGHT_EDGE'],
         ['TOPOLOGY','VERT_NEAREST','NEAREST','POLY_NEAREST','EDGEINTERP_VNORPROJ']),
        ('poly', ['SMOOTH'], ['TOPOLOGY','NEAREST','NORMAL','POLYINTERP_PNORPROJ'])]:
    for mode in modes:
        options = {'use_object_transform':False} if mode == 'TOPOLOGY' else {}
        channel_pair['cases'].append(channel_case(src,dst,domain,types,mode,options))
    if domain in ('edge', 'poly'):
        channel_pair['cases'].append(channel_case(src,dst,domain,types,'TOPOLOGY', dict(mix_factor=0)))
    if domain == 'edge':
        channel_pair['cases'].append(channel_case(src,dst,domain,types,'EDGEINTERP_VNORPROJ',
                                                   dict(ray_radius=.12, use_object_transform=False)))
        channel_pair['cases'].append(channel_case(src,dst,domain,types,'EDGEINTERP_VNORPROJ',
                                                   dict(ray_radius=.12, use_max_distance=True, max_distance=2)))
    if types == ['CUSTOM_NORMAL']:
        channel_pair['cases'].append(channel_case(src,dst,domain,types,'TOPOLOGY', dict(mix_factor=.37)))
    if types == ['COLOR_CORNER']:
        for mix in ['REPLACE','MIX','ADD','SUB','MUL','ABOVE_THRESHOLD','BELOW_THRESHOLD']:
            channel_pair['cases'].append(channel_case(src,dst,domain,types,'TOPOLOGY',
                                                       dict(mix_mode=mix, mix_factor=.37)))
# Keep the AUTO-normal cases above as controls. This additional source has
# authored normals, stored in Blender's signed two-component fan coordinates.
src.data.normals_split_custom_set([
    Vector((.3 + .1 * loop.vertex_index, -.2, 1)).normalized() for loop in src.data.loops])
authored = src.data.attributes['custom_normal']
custom_normals = dict(encoded=[list(item.value) for item in authored.data],
                      sharp=[e.use_edge_sharp for e in src.data.edges],
                      cases=[channel_case(src, dst, 'loop', ['CUSTOM_NORMAL'], mode, options)
                             for mode, options in [('TOPOLOGY', {'use_object_transform':False}),
                                                   ('POLYINTERP_NEAREST', {}),
                                                   *[('TOPOLOGY', dict(mix_mode=m, mix_factor=.37))
                                                     for m in ['MIX','ADD','SUB','MUL','ABOVE_THRESHOLD','BELOW_THRESHOLD']]]])
Path(__file__).with_suffix('.json').write_text(json.dumps(dict(version=bpy.app.version_string,pairs=pairs, channels=channel_pair, customNormals=custom_normals),
                                                           separators=(',',':'),allow_nan=False)+'\n')
