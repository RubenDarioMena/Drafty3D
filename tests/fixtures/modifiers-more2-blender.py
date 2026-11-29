# Blender 5.3 ground truth for Wave, Corrective Smooth, Build, Warp, and Edge Split.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/modifiers-more2-blender.py
import bpy, json, os, math
from mathutils import Matrix


def clear():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)


def source(kind):
    if kind in {'grid', 'sharp-grid'}:
        verts = []
        for y in range(3):
            for x in range(3):
                verts.append((-1.0 + x, -1.0 + y, 0.12 * x * y + 0.04 * ((x + y) % 2)))
        faces = []
        for y in range(2):
            for x in range(2):
                a = y * 3 + x
                faces.append((a, a + 1, a + 4, a + 3))
        return verts, faces
    if kind == 'quad':
        return [(0,0,0),(2,0,0),(1.5,1,0.5),(0,1,0)], [(0,1,2,3)]
    if kind == 'face-strip':
        verts, faces = [], []
        for index in range(10):
            x = index * 3.0
            first = len(verts)
            verts.extend(((x, 0.0, 0.0), (x + 1.0, 0.0, 0.0), (x, 1.0, 0.0)))
            faces.append((first, first + 1, first + 2))
        return verts, faces
    if kind == 'cube':
        return [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),(-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)], [
            (0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    raise ValueError(kind)


def mesh_data(mesh):
    data = {
        'verts': [[float(c) for c in vertex.co] for vertex in mesh.vertices],
        'edges': [list(edge.vertices) for edge in mesh.edges],
        'faces': [list(poly.vertices) for poly in mesh.polygons],
    }
    sharp = mesh.attributes.get('sharp_edge')
    if sharp:
        data['sharp_edges'] = [list(edge.vertices) for edge in mesh.edges if sharp.data[edge.index].value]
    return data


def object_for(kind):
    verts, faces = source(kind)
    mesh = bpy.data.meshes.new(kind)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(kind, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    if kind == 'sharp-grid':
        edge_index = next(edge.index for edge in mesh.edges if set(edge.vertices) == {4, 5})
        attribute = mesh.attributes.new('sharp_edge', type='BOOLEAN', domain='EDGE')
        attribute.data[edge_index].value = True
    return obj


def matrix_data(rows):
    return [[float(value) for value in row] for row in rows]


def cases():
    grid = lambda: 'grid'
    return [
        {'name':'wave-x-frame-4-falloff', 'kind':grid(), 'modifier':'WAVE', 'frame':4,
         'settings':{'use_x':True,'use_y':False,'use_cyclic':False,'use_normal':False,'height':0.42,'width':1.25,'speed':0.23,
                     'narrowness':1.8,'time_offset':0.5,'lifetime':0.0,'damping_time':5.0,'falloff_radius':1.8}},
        {'name':'wave-normal-y-frame-9', 'kind':grid(), 'modifier':'WAVE', 'frame':9,
         'settings':{'use_x':False,'use_y':True,'use_cyclic':False,'use_normal':True,'use_normal_x':True,'use_normal_y':True,'use_normal_z':True,
                     'height':0.31,'width':1.7,'speed':0.16,'narrowness':2.4,'time_offset':1.0,
                     'lifetime':0.0,'damping_time':7.0,'falloff_radius':2.2}},
        {'name':'wave-lifetime-expired', 'kind':grid(), 'modifier':'WAVE', 'frame':8,
         'settings':{'use_x':True,'use_y':True,'use_normal':False,'height':0.8,'width':1.1,'speed':0.3,
                     'narrowness':1.2,'time_offset':1.0,'lifetime':0.5,'damping_time':2.0,'falloff_radius':0.0}},

        {'name':'corrective-simple-only-smooth', 'kind':grid(), 'modifier':'CORRECTIVE_SMOOTH', 'frame':1,
         'deform_center_z':0.85,
         'settings':{'smooth_type':'SIMPLE','rest_source':'ORCO','factor':0.5,'iterations':1,'scale':1.0,'use_only_smooth':True}},
        {'name':'corrective-length-weighted-only-smooth', 'kind':grid(), 'modifier':'CORRECTIVE_SMOOTH', 'frame':1,
         'deform_center_z':0.85,
         'settings':{'smooth_type':'LENGTH_WEIGHTED','rest_source':'ORCO','factor':0.5,'iterations':1,'scale':1.0,'use_only_smooth':True}},
        {'name':'corrective-simple-orco-deformation', 'kind':grid(), 'modifier':'CORRECTIVE_SMOOTH', 'frame':1,
         'deform_center_z':0.85,
         'settings':{'smooth_type':'SIMPLE','rest_source':'ORCO','factor':0.5,'iterations':1,'scale':1.0,'use_only_smooth':False}},

        {'name':'corrective-length-weighted-orco-deformation', 'kind':grid(), 'modifier':'CORRECTIVE_SMOOTH', 'frame':1,
         'deform_center_z':0.85,
         'settings':{'smooth_type':'LENGTH_WEIGHTED','rest_source':'ORCO','factor':0.5,'iterations':2,'scale':0.5,'use_only_smooth':False}},

        {'name':'build-forward-frame-12', 'kind':'cube', 'modifier':'BUILD', 'frame':12,
         'settings':{'frame_start':10,'frame_duration':4,'use_reverse':False,'use_random_order':False,'seed':0}},
        {'name':'build-reverse-frame-13', 'kind':'cube', 'modifier':'BUILD', 'frame':13,
         'settings':{'frame_start':10,'frame_duration':4,'use_reverse':True,'use_random_order':False,'seed':0}},
        {'name':'build-random-seed-21-frame-12', 'kind':'cube', 'modifier':'BUILD', 'frame':12,
         'settings':{'frame_start':10,'frame_duration':4,'use_reverse':False,'use_random_order':True,'seed':21}},
        *[{'name':f'build-random-strip-seed-{seed}', 'kind':'face-strip', 'modifier':'BUILD', 'frame':11,
           'settings':{'frame_start':1,'frame_duration':10,'use_reverse':False,'use_random_order':True,'seed':seed}}
          for seed in (1, 2, 3, 7, 42)],

        {'name':'warp-affine-none', 'kind':'cube', 'modifier':'WARP', 'frame':1,
         'settings':{'object_from':matrix_data(Matrix.Identity(4)),
                     'object_to':matrix_data(Matrix.Translation((0.25,-0.4,0.8)) @ Matrix.Rotation(0.35,4,'Z')),
                     'strength':0.65,'falloff_type':'NONE','falloff_radius':1.0,'use_volume_preserve':False}},
        {'name':'warp-linear-radius-volume-preserve', 'kind':'cube', 'modifier':'WARP', 'frame':1,
         'settings':{'object_from':matrix_data(Matrix.Identity(4)),
                     'object_to':matrix_data(Matrix.Translation((0,0,1.0)) @ Matrix.Rotation(0.5,4,'Y')),
                     'strength':0.8,'falloff_type':'LINEAR','falloff_radius':2.4,'use_volume_preserve':True}},
        {'name':'warp-smooth-radius-no-volume-preserve', 'kind':'cube', 'modifier':'WARP', 'frame':1,
         'settings':{'object_from':matrix_data(Matrix.Translation((0.15,0,0))),
                     'object_to':matrix_data(Matrix.Translation((0.6,0.2,-0.5)) @ Matrix.Rotation(-0.4,4,'X')),
                     'strength':0.7,'falloff_type':'SMOOTH','falloff_radius':2.0,'use_volume_preserve':False}},
        {'name':'warp-volume-preserve-rigid-translation', 'kind':'cube', 'modifier':'WARP', 'frame':1,
         'settings':{'object_from':matrix_data(Matrix.Identity(4)),
                     'object_to':matrix_data(Matrix.Translation((0.2,-0.3,0.6))),
                     'strength':0.8,'falloff_type':'NONE','falloff_radius':1.0,'use_volume_preserve':True}},

        {'name':'edge-split-sharp-flag', 'kind':'sharp-grid', 'modifier':'EDGE_SPLIT', 'frame':1,
         'settings':{'split_angle':math.pi,'use_edge_angle':False,'use_edge_sharp':True}},
        {'name':'edge-split-angle-and-sharp', 'kind':'sharp-grid', 'modifier':'EDGE_SPLIT', 'frame':1,
         'settings':{'split_angle':0.34,'use_edge_angle':True,'use_edge_sharp':True}},
    ]


out = {'blender':'', 'note':'Identity mesh transform unless object matrices are supplied. Outputs use the evaluated dependency graph at each case frame. Coordinates are serialized at Python float precision; no rounding is applied. Vertex groups are empty.', 'cases':[]}
out['blender'] = bpy.app.version_string
for case in cases():
    clear()
    obj = object_for(case['kind'])
    before = mesh_data(obj.data)
    input_positions = None
    if 'deform_center_z' in case:
        basis = obj.shape_key_add(name='Basis')
        deform = obj.shape_key_add(name='Deformed')
        deform.data[4].co.z += case['deform_center_z']
        deform.value = 1.0
        input_positions = [[float(c) for c in point.co] for point in deform.data]
    mod = obj.modifiers.new(name=case['modifier'].title(), type=case['modifier'])
    for key, value in case['settings'].items():
        if case['modifier'] == 'WARP' and key in {'object_from','object_to'}:
            target = bpy.data.objects.new(case['name'] + '-' + key, None)
            bpy.context.collection.objects.link(target)
            target.matrix_world = Matrix(value)
            setattr(mod, key, target)
        else:
            setattr(mod, key, value)
    bpy.context.scene.frame_set(case['frame'])
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    evaluated_mesh = evaluated.to_mesh()
    entry = {'name':case['name'],'modifier':case['modifier'],'frame':case['frame'],
             'settings':case['settings'],'base':before,'evaluated':mesh_data(evaluated_mesh)}
    if input_positions is not None:
        entry['input_positions'] = input_positions
    out['cases'].append(entry)
    print('CASE', case['name'], len(before['verts']), '->', len(evaluated_mesh.vertices), 'verts', len(evaluated_mesh.polygons), 'faces')
    evaluated.to_mesh_clear()

# Keep the controls and scale sweep together so each probe stores its topology once.
out['corrective_probes'] = []
for kind in ('quad', 'grid'):
    for transform in ('translation', 'rotation', 'shear'):
        clear()
        obj = object_for(kind)
        probe = {'kind': kind, 'transform': transform, 'base': mesh_data(obj.data), 'samples': []}
        obj.shape_key_add(name='Basis')
        deform = obj.shape_key_add(name='Deformed')
        for point in deform.data:
            x, y, z = point.co
            if transform == 'translation':
                point.co = (x + 1, y - 2, z + 0.5)
            elif transform == 'rotation':
                point.co = (z, y, -x)
            else:
                point.co = (x + 0.75*y, y + 0.5*z, z)
        deform.value = 1
        probe['input_positions'] = [list(point.co) for point in deform.data]
        mod = obj.modifiers.new(name='ORCO', type='CORRECTIVE_SMOOTH')
        mod.iterations = 1
        # At factor 1 opposite quad vertices coincide. Factor 0.5 also probes
        # a single non-degenerate corner frame under the same deformation.
        factors = (1, 0.5) if kind == 'quad' else (1,)
        for factor, scale in [(0, 1)] + [(f, s) for f in factors for s in (0, 0.5, 1)]:
            mod.factor = factor
            mod.scale = scale
            bpy.context.view_layer.update()
            evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
            probe['samples'].append({'factor': factor, 'scale': scale,
                                     'verts': [list(v.co) for v in evaluated.data.vertices]})
        out['corrective_probes'].append(probe)

path = os.path.join(os.path.dirname(__file__), 'modifiers-more2-blender.json')
with open(path, 'w', encoding='utf-8', newline='\n') as stream:
    json.dump(out, stream, indent=1, ensure_ascii=False)
    stream.write('\n')
