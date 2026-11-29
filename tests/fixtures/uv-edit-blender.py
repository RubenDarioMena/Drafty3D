# Blender 5.3 ground truth for UV editor editing operators.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/uv-edit-blender.py
import bpy, bmesh, json, math, os

def snapshot(obj):
    me = obj.data; uv = me.uv_layers.active
    return {
        "verts": [[round(c, 6) for c in v.co] for v in me.vertices],
        "faces": [list(p.vertices) for p in me.polygons],
        "seams": sorted([sorted(e.vertices) for e in me.edges if e.use_seam]),
        "uv": [[[round(c, 6) for c in uv.data[li].uv] for li in p.loop_indices] for p in me.polygons],
        "uvSelection": [[bool(me.attributes['.uv_select_vert'].data[li].value) for li in p.loop_indices] for p in me.polygons],
        "uvPins": [[bool(uv.data[li].pin_uv) for li in p.loop_indices] for p in me.polygons],
    }

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects): bpy.data.objects.remove(obj, do_unlink=True)

def grid():
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=5, y_subdivisions=5, size=2, calc_uvs=True)
    obj = bpy.context.object
    for v in obj.data.vertices:
        x, y = v.co.x, v.co.y
        v.co.z = 0.13 * x*x + 0.08 * y*y + 0.05*x*y
    obj.data.update()
    return obj

def point(v): return (round(v.co.x, 5), round(v.co.y, 5))

def setup(obj, uv_fn=None, selected_points=None, selected_corners=None, pinned_corners=None,
          selected_edges=None, uv_mode='VERTEX'):
    bpy.context.tool_settings.use_uv_select_sync = False
    bpy.context.tool_settings.uv_select_mode = uv_mode
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table(); bm.faces.index_update()
    uv_layer = bm.loops.layers.uv.active
    if uv_layer is None: uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        face.select_set(True)
        for corner, loop in enumerate(face.loops):
            if uv_fn: loop[uv_layer].uv = uv_fn(face.index, corner, point(loop.vert))
            loop.uv_select_vert_set(False)
            loop.uv_select_edge_set(False)
            loop[uv_layer].pin_uv = False
    if selected_points:
        chosen = set(selected_points)
        for face in bm.faces:
            for loop in face.loops:
                if point(loop.vert) in chosen: loop.uv_select_vert_set(True)
    for face_index, corner in selected_corners or []:
        list(bm.faces[face_index].loops)[corner].uv_select_vert_set(True)
    for face_index, corner in selected_edges or []:
        list(bm.faces[face_index].loops)[corner].uv_select_edge_set(True)
    for face_index, corner in pinned_corners or []:
        list(bm.faces[face_index].loops)[corner][uv_layer].pin_uv = True
    bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)
    return bm

def image_override():
    # Blender's UV operators poll for an Image Editor area. Reuse a startup
    # screen area where possible and provide its WINDOW region in background mode.
    window = bpy.context.window
    screen = window.screen if window else bpy.context.screen
    if screen is None: return None
    area = next((a for a in screen.areas if a.type == 'IMAGE_EDITOR'), None)
    if area is None:
        area = next((a for a in screen.areas if a.type == 'VIEW_3D'), None)
        if area is None: return None
        area.type = 'IMAGE_EDITOR'
    area.ui_type = 'UV'
    region = next((r for r in area.regions if r.type == 'WINDOW'), None)
    if region is None: return None
    values = {"area": area, "region": region}
    if window: values["window"] = window
    return values

def case(name, op, kw, uv_fn=None, selected_points=None, selected_corners=None, pinned_corners=None,
         selected_edges=None, uv_mode='VERTEX', cursor=None):
    clear(); obj = grid()
    setup(obj, uv_fn, selected_points, selected_corners, pinned_corners, selected_edges, uv_mode)
    cursor_before = None
    if cursor is not None:
        # UV cursor is stored by the active Image Editor space.
        override = image_override()
        if override:
            override["area"].spaces.active.cursor_location = cursor
            cursor_before = list(override["area"].spaces.active.cursor_location)
    bpy.ops.object.mode_set(mode='OBJECT'); before = snapshot(obj); bpy.ops.object.mode_set(mode='EDIT')
    override = image_override()
    if override is None:
        print("DROP", name, "no Image Editor context in background")
        return
    try:
        with bpy.context.temp_override(**override):
            result = getattr(bpy.ops.uv, op)(**kw)
        if 'FINISHED' not in result:
            print("DROP", name, "operator did not finish", result)
            bpy.ops.object.mode_set(mode='OBJECT'); return
    except Exception as e:
        print("DROP", name, "operator failed in background:", repr(e))
        if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
        return
    bpy.ops.object.mode_set(mode='OBJECT')
    cursor_after = list(override["area"].spaces.active.cursor_location) if cursor is not None else None
    out["cases"].append({"name": name, "operator": "uv." + op, "params": kw,
                         "cursor": list(cursor) if cursor else None,
                         "cursorBefore": cursor_before, "cursorAfter": cursor_after,
                         "before": before, "after": snapshot(obj)})
    print("CASE", name)

def uv_grid(face, corner, p):
    x, y = p
    # The same vertex gets the same coordinate on both incident faces, with a
    # nonlinear warp that makes straightening and snapping observable.
    return (0.5 + 0.31*x + 0.045*math.sin(3*y + x),
            0.5 + 0.29*y + 0.04*math.sin(2*x - y))

def edge_chain_uv(face, corner, p):
    u, v = uv_grid(face, corner, p)
    x, y = p
    if abs(y + 1.0) < 0.001:
        offsets = { -1.0: 0.0, -0.6: 0.085, -0.2: -0.055, 0.2: 0.11, 0.6: -0.035, 1.0: 0.02 }
        v += offsets.get(x, 0.0)
    return (u, v)

def corner_uv(face, corner, p):
    return uv_grid(face, corner, p)

def adjacent_uv(face, corner, p):
    u, v = uv_grid(face, corner, p)
    # Face 1 is across face 0's internal edge; offset its two shared corners
    # so snapping the selected edge has distinct adjacent, unselected targets.
    if face == 1 and corner in (0, 3): return (u + 0.12, v - 0.07)
    return (u, v)

def close_pair_uv(face, corner, p):
    u, v = uv_grid(face, corner, p)
    # Make face 0 corners 0 and 2 near doubles separated by 0.01.
    if face == 0 and corner == 2:
        u, v = uv_grid(0, 0, (-1.0, -1.0))
        return (u + 0.01, v)
    return (u, v)

out = {"blender": bpy.app.version_string,
       "note": "UV, UV selection and pins are per face corner in Blender loop order; selection is set through bmesh loop UV attributes with UV sync disabled.",
       "cases": []}

# Selected chain: bottom row of the 5x5 face grid (six vertices along the row).
chain = [(-1.0, -1.0), (-0.6, -1.0), (-0.2, -1.0), (0.2, -1.0), (0.6, -1.0), (1.0, -1.0)]
for axis in ('ALIGN_X', 'ALIGN_Y', 'ALIGN_AUTO', 'ALIGN_S'):
    case('align-' + axis.lower(), 'align', {'axis': axis}, edge_chain_uv, selected_points=chain)

# Weld two selected, irregular UVs; and merge near doubles with/without moving
# an unselected UV point. Corner addresses are face index plus loop corner.
case('weld-two-selected', 'weld', {}, corner_uv, selected_corners=[(0, 0), (0, 2)])
case('remove-doubles-selected', 'remove_doubles', {'threshold': 0.02, 'use_unselected': False},
     close_pair_uv, selected_corners=[(0, 0), (0, 2)])
case('remove-doubles-include-unselected', 'remove_doubles', {'threshold': 0.02, 'use_unselected': True},
     close_pair_uv, selected_corners=[(0, 0)])

# Cursor targets use a deliberately non-default location.
case('snap-selected-cursor', 'snap_selected', {'target': 'CURSOR'}, corner_uv,
     selected_corners=[(0, 0), (0, 2)], cursor=(0.3, 0.7))
case('snap-selected-adjacent', 'snap_selected', {'target': 'ADJACENT_UNSELECTED'}, adjacent_uv,
     selected_edges=[(0, 1)], uv_mode='EDGE', cursor=(0.3, 0.7))
case('snap-cursor-selected', 'snap_cursor', {'target': 'SELECTED'}, corner_uv,
     selected_corners=[(0, 0), (0, 2)], cursor=(0.3, 0.7))

# Split selection across a shared mesh vertex, leaving neighboring loops
# selected so Blender can expose which corners belong to separate UV vertices.
case('select-split', 'select_split', {}, corner_uv,
     selected_corners=[(0, 0), (0, 1), (0, 2), (0, 3), (1, 0)])
case('pin-selected', 'pin', {'clear': False}, corner_uv,
     selected_corners=[(0, 0), (0, 2)])
case('clear-pin-selected', 'pin', {'clear': True}, corner_uv,
     selected_corners=[(0, 0), (0, 2)], pinned_corners=[(0, 0), (0, 1), (0, 2)])

json.dump(out, open(os.path.join(os.path.dirname(__file__), 'uv-edit-blender.json'), 'w'), indent=1)
