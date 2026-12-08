"""Generate deterministic Forma transform references with Blender in background mode."""
import bpy
import bmesh
import json
from pathlib import Path

OUTPUT = Path(__file__).with_suffix('.json')
BASE_VERTS = [(-1.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 0.0, 0.0),
              (1.0, 1.0, 0.0), (0.0, 1.0, 0.0), (-1.0, 1.0, 0.0)]
BASE_FACES = [(0, 1, 4, 5), (1, 2, 3, 4)]


def reset():
    bpy.ops.object.mode_set(mode='OBJECT') if bpy.context.object and bpy.context.object.mode != 'OBJECT' else None
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)


def run_case(name, operator, kwargs, selected=(1,), rotation=(0.0, 0.0, 0.0)):
    reset()
    mesh = bpy.data.meshes.new(name + 'Mesh')
    mesh.from_pydata(BASE_VERTS, [], BASE_FACES)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.rotation_euler = rotation
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.context.tool_settings.mesh_select_mode = (True, False, False)
    bm = bmesh.from_edit_mesh(mesh)
    bm.verts.ensure_lookup_table()
    for vert in bm.verts:
        vert.select_set(False)
    for index in selected:
        bm.verts[index].select_set(True)
    bm.select_flush_mode()
    bmesh.update_edit_mesh(mesh)
    getattr(bpy.ops.transform, operator)(**kwargs)
    bpy.ops.object.mode_set(mode='OBJECT')
    return {
        'selected': list(selected),
        'rotation': list(rotation),
        'verts': [[float(value) for value in vertex.co] for vertex in mesh.vertices],
    }


def main():
    transform = {
        'translate_global_xz': run_case('TranslateGlobalXZ', 'translate', {
            # In Blender's background EXEC context, constraint_axis is not
            # applied as an interactive modal constraint; zero the free axis.
            'value': (2.0, 0.0, 4.0), 'constraint_axis': (True, False, True),
            'orient_type': 'GLOBAL',
        }),
        'rotate_global_z': run_case('RotateGlobalZ', 'rotate', {
            'value': 1.5707963267948966, 'orient_axis': 'Z', 'constraint_axis': (False, False, True),
            'orient_type': 'GLOBAL',
        }, selected=(1, 2)),
        'resize_global_xz': run_case('ResizeGlobalXZ', 'resize', {
            'value': (2.0, 1.0, 1.0), 'constraint_axis': (True, False, False),
            'orient_type': 'GLOBAL',
        }, selected=(1, 2)),
        'translate_local_x': run_case('TranslateLocalX', 'translate', {
            'value': (1.0, 0.0, 0.0), 'constraint_axis': (True, False, False),
            'orient_type': 'LOCAL',
        }, rotation=(0.0, 0.0, 1.5707963267948966)),
        'translate_proportional_linear': run_case('TranslateProportionalLinear', 'translate', {
            'value': (1.0, 0.0, 0.0), 'constraint_axis': (True, False, False),
            'orient_type': 'GLOBAL', 'use_proportional_edit': True,
            'proportional_size': 2.0, 'proportional_edit_falloff': 'LINEAR',
            'use_proportional_connected': True,
        }, selected=(1,)),
    }
    OUTPUT.write_text(json.dumps({'blender': bpy.app.version_string, 'base_verts': BASE_VERTS,
                                  'base_faces': BASE_FACES, 'cases': transform}, indent=2) + '\n')
    print('Wrote', OUTPUT)


main()
