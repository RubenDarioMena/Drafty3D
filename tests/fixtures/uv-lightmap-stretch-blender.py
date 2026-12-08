# Blender 5.3 ground truth for lightmap packing and minimize stretch.
# Run from the repo root with:
# /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/uv-lightmap-stretch-blender.py
import bpy, bmesh, json, math, os


def snapshot(obj, *, full_precision=False):
    coord = float if full_precision else lambda c: round(c, 8)
    me = obj.data
    uv = me.uv_layers.active
    return {
        "verts": [[coord(c) for c in v.co] for v in me.vertices],
        "faces": [list(p.vertices) for p in me.polygons],
        "uv": [[[coord(c) for c in uv.data[li].uv] for li in p.loop_indices] for p in me.polygons],
        "uvPins": [[bool(uv.data[li].pin_uv) for li in p.loop_indices] for p in me.polygons],
    }


def uv_selection_snapshot(obj):
    bm = bmesh.from_edit_mesh(obj.data)
    return [[bool(loop.uv_select_vert) for loop in face.loops] for face in bm.faces]


def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)


def make_mesh(kind):
    if kind == 'quad':
        mesh = bpy.data.meshes.new('UnevenQuad')
        mesh.from_pydata([(-1.3, -0.4, 0.0), (1.2, -0.25, 0.2),
                          (0.9, 0.55, 0.35), (-1.1, 0.7, -0.1)], [], [(0, 1, 2, 3)])
        mesh.update()
        obj = bpy.data.objects.new('UnevenQuad', mesh)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        mesh.uv_layers.new(name='UVMap')
        return obj
    elif kind == 'cube':
        bpy.ops.mesh.primitive_cube_add(size=2, calc_uvs=True)
    elif kind == 'grid':
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=5, y_subdivisions=4, size=2, calc_uvs=True)
        obj = bpy.context.object
        for vert in obj.data.vertices:
            x, y = vert.co.x, vert.co.y
            vert.co.z = 0.27*x*x + 0.11*x*y + 0.08*y*y
            vert.co.x *= 1.0 + 0.17*y
        obj.data.update()
    elif kind == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=4, calc_uvs=True)
        obj = bpy.context.object
        source = obj.data
        verts = [tuple(vertex.co) for vertex in source.vertices]

        def canonical_cycle(cycle):
            cycle = list(cycle)
            return min(cycle[offset:] + cycle[:offset] for offset in range(len(cycle)))

        faces = sorted(canonical_cycle(poly.vertices) for poly in source.polygons)
        mesh = bpy.data.meshes.new('DeterministicSphere')
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        mesh.uv_layers.new(name='UVMap')
        obj.data = mesh
        bpy.data.meshes.remove(source)
    else:
        raise ValueError(kind)
    return bpy.context.object


def distort_uvs(obj):
    uv = obj.data.uv_layers.active
    for poly in obj.data.polygons:
        for li in poly.loop_indices:
            loop = obj.data.loops[li]
            x, y, z = obj.data.vertices[loop.vertex_index].co
            # A smooth but nonuniform warp; shared vertices stay continuous except at the sphere seam.
            uv.data[li].uv = (0.5 + 0.31*x + 0.07*math.sin(2.3*y + 0.4*z),
                              0.5 + 0.29*y + 0.06*math.sin(1.7*x - 0.5*z))
            uv.data[li].pin_uv = False


def image_override():
    window = bpy.context.window
    screen = window.screen if window else bpy.context.screen
    area = next((a for a in screen.areas if a.type == 'IMAGE_EDITOR'), None)
    if area is None:
        area = next(a for a in screen.areas if a.type == 'VIEW_3D')
        area.type = 'IMAGE_EDITOR'
    area.ui_type = 'UV'
    region = next(r for r in area.regions if r.type == 'WINDOW')
    return {"window": window, "area": area, "region": region}


def prepare_stretch(obj, pin_indices):
    bpy.context.tool_settings.use_uv_select_sync = False
    bpy.context.tool_settings.uv_select_mode = 'VERTEX'
    distort_uvs(obj)
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    layer = bm.loops.layers.uv.active
    for face in bm.faces:
        face.select_set(True)
        for loop in face.loops:
            loop.uv_select_vert_set(True)
            loop.uv_select_edge_set(True)
            if loop.vert.index in pin_indices:
                loop[layer].pin_uv = True
    bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)
    assert bpy.context.tool_settings.use_uv_select_sync is False
    assert bpy.context.tool_settings.uv_select_mode == 'VERTEX'
    assert all(loop.uv_select_vert for face in bm.faces for loop in face.loops)
    assert all(bool(loop[layer].pin_uv) == (loop.vert.index in pin_indices)
               for face in bm.faces for loop in face.loops)


out = {"blender": bpy.app.version_string,
       "note": "UV values and pins are per face corner in Blender loop order. Lightmap params use the app-facing snake_case aliases mapped to Blender's PREF_* RNA properties.",
       "cases": []}


def lightmap_case(name, kind, margin, share=True):
    clear(); obj = make_mesh(kind)
    # Scramble every map before packing so the case proves the operator rewrites its input.
    distort_uvs(obj)
    before = snapshot(obj)
    params = {"PREF_CONTEXT": "ALL_FACES", "share_tex_space": share,
              "pref_new_uv_layer": False, "pref_pack_quality": 12,
              "pref_margin_div": margin}
    result = bpy.ops.uv.lightmap_pack(PREF_CONTEXT='ALL_FACES', PREF_PACK_IN_ONE=share,
                                     PREF_NEW_UVLAYER=False, PREF_BOX_DIV=12,
                                     PREF_MARGIN_DIV=margin)
    if 'FINISHED' not in result:
        raise RuntimeError((name, result))
    out["cases"].append({"name": name, "operator": "uv.lightmap_pack", "params": params,
                         "before": before, "after": snapshot(obj)})
    print("CASE", name)


def stretch_case(name, kind, fill_holes, blend, iterations, pin_indices):
    clear(); obj = make_mesh(kind)
    prepare_stretch(obj, pin_indices)
    before_selection = uv_selection_snapshot(obj)
    bpy.ops.object.mode_set(mode='OBJECT'); before = snapshot(obj, full_precision=True)
    expected_pins = [[vertex in pin_indices for vertex in poly.vertices] for poly in obj.data.polygons]
    assert before["uvPins"] == expected_pins, (name, "pins did not survive edit mode")
    before["uvSelection"] = before_selection
    bpy.ops.object.mode_set(mode='EDIT')
    override = image_override()
    params = {"fill_holes": fill_holes, "blend": blend, "iterations": iterations}
    assert bpy.context.tool_settings.use_uv_select_sync is False
    assert all(value for face in uv_selection_snapshot(obj) for value in face)
    assert bpy.context.object == obj and obj.mode == 'EDIT'
    with bpy.context.temp_override(**override):
        result = bpy.ops.uv.minimize_stretch(**params)
    if 'FINISHED' not in result:
        raise RuntimeError((name, result))
    after_selection = uv_selection_snapshot(obj)
    bpy.ops.object.mode_set(mode='OBJECT')
    after = snapshot(obj, full_precision=True)
    after["uvSelection"] = after_selection
    out["cases"].append({"name": name, "operator": "uv.minimize_stretch", "params": params,
                         "before": before, "after": after})
    print("CASE", name)


lightmap_case('lightmap-uneven-cube-margin-01', 'cube', 0.1)
lightmap_case('lightmap-uneven-cube-margin-02', 'cube', 0.2)
lightmap_case('lightmap-single-uneven-quad', 'quad', 0.1)
lightmap_case('lightmap-distorted-grid', 'grid', 0.1)
lightmap_case('lightmap-uv-sphere', 'sphere', 0.2)

stretch_case('stretch-single-quad-boundary', 'quad', False, 0.0, 5, set())

grid_pins = {0, 19}
stretch_case('stretch-grid-fill-off-blend-0-iter-1', 'grid', False, 0.0, 1, grid_pins)
stretch_case('stretch-grid-fill-off-blend-half-iter-5', 'grid', False, 0.5, 5, grid_pins)
stretch_case('stretch-grid-fill-on-blend-half-iter-5', 'grid', True, 0.5, 5, grid_pins)
stretch_case('stretch-grid-fill-on-blend-0-iter-20', 'grid', True, 0.0, 20, grid_pins)
sphere_pins = {0, 15}
stretch_case('stretch-sphere-fill-off-blend-half-iter-1', 'sphere', False, 0.5, 1, sphere_pins)
stretch_case('stretch-sphere-fill-on-blend-half-iter-20', 'sphere', True, 0.5, 20, sphere_pins)

json.dump(out, open(os.path.join(os.path.dirname(__file__), 'uv-lightmap-stretch-blender.json'), 'w'), indent=1)
