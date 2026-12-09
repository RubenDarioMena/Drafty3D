"""Which side Blender 5.3's line gestures act on (Line Project, Line Trim, Line Mask).

Runs in a real window (xvfb-run on Linux), because gesture operators need a 3D Viewport region:
    xvfb-run -a -s "-screen 0 1920x1080x24" learn/pipeline/.blender/blender-5.3.0-linux-x64/blender \
      --factory-startup --gpu-backend opengl --python tests/fixtures/sculpt-gestures-blender.py

A UV sphere is seen from the front in an orthographic view; a horizontal line crosses the region's middle,
drawn left to right and right to left. It prints the sphere's top and bottom after each gesture, and the mask
at the poles. tests/fixtures/sculpt-gestures.json keeps that output; tests/forma-sculpt.test.mjs checks that
Forma acts on the same side.
"""
import bpy, json, traceback
def ctx():
    win = bpy.context.window_manager.windows[0]
    area = max((a for a in win.screen.areas if a.type == 'VIEW_3D'), key=lambda a: a.width * a.height)
    region = next(r for r in area.regions if r.type == 'WINDOW')
    return win, area, region
def fresh():
    win, area, region = ctx()
    with bpy.context.temp_override(window=win, area=area, region=region):
        if bpy.context.object and bpy.context.object.mode != 'OBJECT':
            bpy.ops.object.mode_set(mode='OBJECT')
        bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()
        bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24)
        bpy.ops.object.mode_set(mode='SCULPT')
    r3d = area.spaces.active.region_3d
    r3d.view_perspective = 'ORTHO'; r3d.view_distance = 6; r3d.view_location = (0, 0, 0)
    import mathutils
    r3d.view_rotation = mathutils.Euler((1.5707963, 0, 0)).to_quaternion()  # front view: looking along +Y
    return bpy.context.view_layer.objects.active
def run():
    out = {}
    try:
        win, area, region = ctx(); w, h = region.width, region.height
        out['region'] = [w, h]
        cases = [('project', 'sculpt.project_line_gesture', {}), ('project', 'sculpt.project_line_gesture', {'flip': True}),
                 ('trim', 'sculpt.trim_line_gesture', {}), ('mask', 'paint.mask_line_gesture', {})]
        for label, op, extra in cases:
            for direction in ('lr', 'rl'):
                obj = fresh()
                xs, xe = (0, w) if direction == 'lr' else (w, 0)
                kw = dict(xstart=xs, ystart=h // 2, xend=xe, yend=h // 2, **extra)
                category, name = op.split('.')
                with bpy.context.temp_override(window=win, area=area, region=region):
                    getattr(getattr(bpy.ops, category), name)(**kw)
                obj = bpy.context.view_layer.objects.active
                zs = [v.co.z for v in obj.data.vertices]
                entry = {'top': round(max(zs), 3), 'bottom': round(min(zs), 3), 'verts': len(zs)}
                mask = obj.data.attributes.get('.sculpt_mask')
                if mask:
                    entry['mask_top'] = max(mask.data[v.index].value for v in obj.data.vertices if v.co.z > 0.9)
                    entry['mask_bottom'] = max(mask.data[v.index].value for v in obj.data.vertices if v.co.z < -0.9)
                out[f"{label}{'_flip' if extra else ''}_{direction}"] = entry
    except Exception:
        traceback.print_exc()
    print('RESULT', json.dumps(out), flush=True)
    import os
    if os.environ.get('SCULPT_GESTURES_OUTPUT'):
        with open(os.environ['SCULPT_GESTURES_OUTPUT'], 'w') as handle:
            json.dump(out, handle, indent=1)
            handle.write('\n')
    bpy.ops.wm.quit_blender()
bpy.app.timers.register(lambda: (run(), None)[1], first_interval=1.0)
