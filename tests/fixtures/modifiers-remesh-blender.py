# Blender 5.3 ground truth for Remesh (Dual Contouring and OpenVDB).
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/modifiers-remesh-blender.py
import bpy
import json
import os
import math


OUTPUT = os.path.join(os.path.dirname(__file__), 'modifiers-remesh-blender.json')


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)


def source(kind):
    if kind == 'cube':
        return [(-1,-1,-1),(1,-1,-1),(1,1,-1),(-1,1,-1),
                (-1,-1,1),(1,-1,1),(1,1,1),(-1,1,1)], [
            (0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]
    if kind == 'uv_sphere':
        segments, rings = 12, 8
        verts = [(0.0, 0.0, -1.0)]
        for ring in range(1, rings):
            theta = math.pi * ring / rings
            for segment in range(segments):
                phi = 2 * math.pi * segment / segments
                verts.append((math.sin(theta)*math.cos(phi), math.sin(theta)*math.sin(phi), -math.cos(theta)))
        top = len(verts)
        verts.append((0.0, 0.0, 1.0))
        faces = []
        for segment in range(segments):
            faces.append((0, 1 + (segment + 1) % segments, 1 + segment))
        for ring in range(rings - 2):
            first, second = 1 + ring * segments, 1 + (ring + 1) * segments
            for segment in range(segments):
                next_segment = (segment + 1) % segments
                faces.append((first + segment, first + next_segment, second + next_segment, second + segment))
        last = 1 + (rings - 2) * segments
        for segment in range(segments):
            faces.append((top, last + segment, last + (segment + 1) % segments))
        return verts, faces
    if kind == 'torus':
        major_segments, minor_segments = 12, 6
        verts = []
        for major in range(major_segments):
            u = 2 * math.pi * major / major_segments
            for minor in range(minor_segments):
                v = 2 * math.pi * minor / minor_segments
                radius = 1 + 0.35 * math.cos(v)
                verts.append((radius * math.cos(u), radius * math.sin(u), 0.35 * math.sin(v)))
        faces = []
        for major in range(major_segments):
            for minor in range(minor_segments):
                a = major * minor_segments + minor
                b = major * minor_segments + (minor + 1) % minor_segments
                c = ((major + 1) % major_segments) * minor_segments + (minor + 1) % minor_segments
                d = ((major + 1) % major_segments) * minor_segments + minor
                faces.append((a, b, c, d))
        return verts, faces
    if kind == 'open_grid':
        verts = []
        faces = []
        for y in range(4):
            for x in range(4):
                verts.append((-1 + 2*x/3, -1 + 2*y/3, 0.08*((x*y) % 3)))
        for y in range(3):
            for x in range(3):
                a = y*4+x
                faces.append((a, a+1, a+5, a+4))
        return verts, faces
    if kind == 'two_cubes':
        base_verts, base_faces = source('cube')
        verts = [(x-1.1, y, z) for x,y,z in base_verts]
        verts += [(1.35 + 0.18*x, 0.18*y, 0.18*z) for x,y,z in base_verts]
        return verts, base_faces + [tuple(v+8 for v in face) for face in base_faces]
    raise ValueError(kind)


def mesh_data(mesh):
    return {
        'verts': [[float(c) for c in vertex.co] for vertex in mesh.vertices],
        'faces': [list(poly.vertices) for poly in mesh.polygons],
        'smooth_faces': [poly.index for poly in mesh.polygons if poly.use_smooth],
    }


def make_cases():
    cases = []
    for mode in ('BLOCKS', 'SMOOTH', 'SHARP'):
        for depth in range(2, 6):
            for scale in (0.6, 0.9):
                cases.append({'name': f'cube-{mode.lower()}-depth-{depth}-scale-{scale}',
                              'kind': 'cube', 'mode': mode,
                              'settings': {'octree_depth': depth, 'scale': scale}})

    for kind in ('uv_sphere', 'torus', 'open_grid'):
        for mode in ('BLOCKS', 'SMOOTH', 'SHARP'):
            cases.append({'name': f'{kind}-{mode.lower()}-depth-3', 'kind': kind,
                          'mode': mode, 'settings': {'octree_depth': 3, 'scale': 0.9}})

    for sharpness in (0.05, 0.25, 0.75, 1.0):
        cases.append({'name': f'sphere-sharp-depth-4-sharpness-{sharpness}', 'kind': 'uv_sphere',
                      'mode': 'SHARP', 'settings': {'octree_depth': 4, 'scale': 0.9,
                                                     'sharpness': sharpness}})

    for remove in (False, True):
        cases.append({'name': f'two-pieces-remove-{str(remove).lower()}', 'kind': 'two_cubes',
                      'mode': 'SMOOTH', 'settings': {'octree_depth': 4, 'scale': 0.9,
                                                     'use_remove_disconnected': remove,
                                                     'threshold': 0.1}})

    for kind in ('cube', 'uv_sphere', 'torus', 'open_grid'):
        for voxel_size in (0.2, 0.35, 0.55):
            cases.append({'name': f'{kind}-voxel-{voxel_size}', 'kind': kind, 'mode': 'VOXEL',
                          'settings': {'voxel_size': voxel_size, 'adaptivity': 0}})
    for kind in ('cube', 'uv_sphere'):
        cases.append({'name': f'{kind}-voxel-adaptivity-0.5', 'kind': kind, 'mode': 'VOXEL',
                      'settings': {'voxel_size': 0.35, 'adaptivity': 0.5}})
        cases.append({'name': f'{kind}-voxel-fix-poles', 'kind': kind, 'mode': 'VOXEL',
                      'operation': 'OBJECT_VOXEL_REMESH',
                      'settings': {'voxel_size': 0.35, 'adaptivity': 0,
                                   'use_remesh_fix_poles': True, 'use_remesh_preserve_volume': False}})
        cases.append({'name': f'{kind}-voxel-preserve-volume', 'kind': kind, 'mode': 'VOXEL',
                      'operation': 'OBJECT_VOXEL_REMESH',
                      'settings': {'voxel_size': 0.35, 'adaptivity': 0,
                                   'use_remesh_fix_poles': False, 'use_remesh_preserve_volume': True}})
    cases.append({'name': 'cube-smooth-shade', 'kind': 'cube', 'mode': 'SMOOTH',
                  'settings': {'octree_depth': 3, 'scale': 0.9, 'use_smooth_shade': True}})
    cases.append({'name': 'cube-voxel-smooth-shade', 'kind': 'cube', 'mode': 'VOXEL',
                  'settings': {'voxel_size': 0.35, 'adaptivity': 0, 'use_smooth_shade': True}})
    for voxel_size in (0.2, 0.35):
        cases.append({'name': f'torus-levelset-probe-{voxel_size}', 'kind': 'torus',
                      'mode': 'VOXEL_PROBE', 'settings': {'voxel_size': voxel_size}})
    return cases


def evaluate_case(entry):
    clear_scene()
    verts, faces = source(entry['kind'])
    mesh = bpy.data.meshes.new(entry['kind'])
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(entry['name'], mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    entry['base'] = {'verts': [[float(c) for c in v.co] for v in mesh.vertices],
                     'faces': [list(poly.vertices) for poly in mesh.polygons]}
    if entry['mode'] == 'VOXEL_PROBE':
        import numpy as np
        import openvdb
        voxel_size = float(np.float32(entry['settings']['voxel_size']))
        points = np.array([vertex.co[:] for vertex in mesh.vertices], dtype=np.float32)
        quads = np.array([poly.vertices[:] for poly in mesh.polygons], dtype=np.uint32)
        grid = openvdb.FloatGrid.createLevelSetFromPolygons(
            points, quads=quads, transform=openvdb.createLinearTransform(voxel_size), halfWidth=3.0)
        accessor = grid.getConstAccessor()
        extent = 8 if voxel_size == float(np.float32(0.35)) else 10
        z_extent = 5 if extent == 8 else 10
        entry['evaluated'] = {'values': [
            [x, y, z, float(accessor.getValue((x, y, z)))]
            for x in range(-extent, extent + 1)
            for y in range(-extent, extent + 1)
            for z in range(-z_extent, z_extent + 1)
        ]}
        return entry
    if entry.get('operation') == 'OBJECT_VOXEL_REMESH':
        mesh.remesh_voxel_size = entry['settings']['voxel_size']
        mesh.remesh_voxel_adaptivity = entry['settings']['adaptivity']
        mesh.use_remesh_fix_poles = entry['settings']['use_remesh_fix_poles']
        mesh.use_remesh_preserve_volume = entry['settings']['use_remesh_preserve_volume']
        bpy.ops.object.voxel_remesh()
        result = mesh_data(obj.data)
    else:
        mod = obj.modifiers.new('Remesh', 'REMESH')
        mod.mode = entry['mode']
        for name, value in entry['settings'].items():
            setattr(mod, name, value)
        bpy.context.view_layer.update()
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        result_mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=bpy.context.evaluated_depsgraph_get())
        result = mesh_data(result_mesh)
        evaluated.to_mesh_clear()
    entry['evaluated'] = result
    return entry


data = {'blender': bpy.app.version_string,
        'cases': [evaluate_case(entry) for entry in make_cases()]}
with open(OUTPUT, 'w', encoding='utf-8', newline='\n') as file:
    json.dump(data, file, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    file.write('\n')
print(f'Wrote {len(data["cases"])} Remesh cases to {OUTPUT}')
