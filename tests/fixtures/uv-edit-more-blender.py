# Full precision UV operator reference data from Blender 5.3.
# Run with: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/uv-edit-more-blender.py
import bpy, bmesh, json, math, os

OUT = {"blender": bpy.app.version_string, "cases": []}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects): bpy.data.objects.remove(obj, do_unlink=True)
    for camera in list(bpy.data.cameras):
        if camera.users == 0: bpy.data.cameras.remove(camera)
    for image in list(bpy.data.images):
        if image.name.startswith('UVFixture') and image.users == 0: bpy.data.images.remove(image)

def add_mesh(kind):
    if kind == 'cube': bpy.ops.mesh.primitive_cube_add(size=2)
    elif kind == 'sphere': bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
    elif kind == 'grid': bpy.ops.mesh.primitive_grid_add(x_subdivisions=4, y_subdivisions=3, size=2, calc_uvs=True)
    else: raise ValueError(kind)
    return bpy.context.object

def snapshot(obj):
    me = obj.data; uv = me.uv_layers.active
    polygons = sorted(me.polygons, key=lambda poly: tuple(sorted(tuple(me.vertices[v].co) for v in poly.vertices)))
    faces = [list(poly.vertices) for poly in polygons]
    centers = []
    address = []
    for poly in polygons:
        center = [sum(me.vertices[v].co[i] for v in poly.vertices) / len(poly.vertices) for i in range(3)]
        centers.append(center)
        address.append([[center, list(me.vertices[v].co)] for v in poly.vertices])
    return {
        "verts": [list(v.co) for v in me.vertices],
        "faces": faces,
        "facePositions": centers,
        "cornerAddress": address,
        "seams": sorted([sorted(e.vertices) for e in me.edges if e.use_seam]),
        "uv": [[[float(c) for c in uv.data[li].uv] for li in p.loop_indices] for p in polygons],
        "uvSelection": [[bool(me.attributes['.uv_select_vert'].data[li].value) for li in p.loop_indices] for p in polygons],
        "uvEdgeSelection": [[bool(me.attributes['.uv_select_edge'].data[li].value) for li in p.loop_indices] for p in polygons],
        "uvPins": [[bool(uv.data[li].pin_uv) for li in p.loop_indices] for p in polygons],
    }

def operator_face_indices(obj):
    polygons = sorted(obj.data.polygons, key=lambda poly: tuple(sorted(tuple(obj.data.vertices[v].co) for v in poly.vertices)))
    return [int(poly.index) for poly in polygons]

def point(v): return tuple(round(float(c), 5) for c in v.co)
def face_key(face): return tuple(sorted(tuple(float(c) for c in vert.co) for vert in face.verts))
def ordered_faces(bm): return sorted(bm.faces, key=face_key)

def setup(obj, kind, selected=None, pins=None, edge_selected=None, mode='VERTEX', overlap=False):
    ts = bpy.context.tool_settings
    ts.use_uv_select_sync = False
    ts.uv_select_mode = mode
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table(); bm.faces.index_update()
    stable_faces = ordered_faces(bm)
    uv_layer = bm.loops.layers.uv.active or bm.loops.layers.uv.new('UVMap')
    for face in bm.faces:
        face.select_set(True)
        for corner, loop in enumerate(face.loops):
            if kind == 'cube':
                local = ((0, 0), (1, 0), (1, 1), (0, 1))[corner % 4]
                loop[uv_layer].uv = (local[0] + (face.index % 3) * 1.2, local[1] + (face.index // 3) * 1.2)
            elif kind == 'grid':
                x, y = point(loop.vert)[:2]
                right_island = sum(vertex.co.x for vertex in face.verts) / len(face.verts) > 0
                u = 0.5 * (x + 1) if not right_island or overlap else 0.8 + 0.5 * x
                loop[uv_layer].uv = (u, 0.5 * (y + 1))
            # Blender's primitive UV sphere already has a seam-aware UV unwrap.
            loop.uv_select_vert_set(False); loop.uv_select_edge_set(False)
            loop[uv_layer].pin_uv = False
    for face, corner in selected or []:
        if face < len(stable_faces) and corner < len(stable_faces[face].loops):
            list(stable_faces[face].loops)[corner].uv_select_vert_set(True)
    for face, corner in edge_selected or []:
        if face < len(stable_faces) and corner < len(stable_faces[face].loops):
            list(stable_faces[face].loops)[corner].uv_select_edge_set(True)
    for face, corner in pins or []:
        if face < len(stable_faces) and corner < len(stable_faces[face].loops):
            list(stable_faces[face].loops)[corner][uv_layer].pin_uv = True
    if mode == 'FACE':
        for face in bm.faces:
            if all(loop.uv_select_vert for loop in face.loops): face.uv_select_set(True)
    bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)
    return bm

def image_override():
    window = bpy.context.window; screen = window.screen if window else bpy.context.screen
    area = next((a for a in screen.areas if a.type == 'IMAGE_EDITOR'), None)
    if area is None:
        area = next((a for a in screen.areas if a.type == 'VIEW_3D'), None)
        if area is None: area = next((a for a in screen.areas if a.type == 'DOPESHEET_EDITOR'), None)
        if area is None: raise RuntimeError('No area available for Image Editor context')
        area.type = 'IMAGE_EDITOR'
    area.ui_type = 'UV'
    if area.spaces.active.image is None:
        area.spaces.active.image = bpy.data.images.new('UVFixture', width=512, height=512)
    region = next(r for r in area.regions if r.type == 'WINDOW')
    return {"window": window, "area": area, "region": region}

def view_override(camera=False, orthographic=True):
    window = bpy.context.window; screen = window.screen if window else bpy.context.screen
    area = next((a for a in screen.areas if a.type == 'VIEW_3D'), None)
    if area is None:
        area = next(a for a in screen.areas if a.type == 'IMAGE_EDITOR')
        area.type = 'VIEW_3D'
    region = next(r for r in area.regions if r.type == 'WINDOW')
    rv3d = area.spaces.active.region_3d
    rv3d.view_perspective = 'CAMERA' if camera else ('ORTHO' if orthographic else 'PERSP')
    rv3d.view_location = (0, 0, 0)
    rv3d.view_rotation = (1, 0, 0, 0)
    rv3d.view_distance = 4
    return {"window": window, "area": area, "region": region}, rv3d

def call(op, params, override, setup_params):
    p = dict(params)
    ts = bpy.context.tool_settings
    if 'sticky_select_mode' in p:
        ts.uv_sticky_select_mode = p.pop('sticky_select_mode')
    if op.startswith('transform.'):
        pivot = p.pop('pivot_point', 'MEDIAN')
        override['area'].spaces.active.pivot_point = {'CENTER': 'BOUNDING_BOX_CENTER', 'MEDIAN': 'MEDIAN_POINT', 'CURSOR': 'CURSOR', 'INDIVIDUAL_ORIGINS': 'INDIVIDUAL_ORIGINS'}[pivot]
        name = op.split('.', 1)[1]
        with bpy.context.temp_override(**override): return getattr(bpy.ops.transform, name)(**p)
    if op == 'uv.project_from_view':
        p.pop('view_matrix', None); p.pop('projection_matrix', None)
        with bpy.context.temp_override(**override): return bpy.ops.uv.project_from_view(**p)
    if op == 'uv.select_linked' and isinstance(p.get('delimit'), (tuple, list)):
        p['delimit'] = set(p['delimit'])
    if op == 'uv.select_similar':
        p['type'] = {'AREA_UV': 'AREA', 'LENGTH_UV': 'LENGTH', 'FACE': 'SIDES'}.get(p.get('type'), p.get('type'))
    with bpy.context.temp_override(**override):
        if op in ('uv.select_loop', 'uv.select_edge_ring'):
            return getattr(bpy.ops.uv, op.split('.', 1)[1])('EXEC_DEFAULT', **p)
        return getattr(bpy.ops.uv, op.split('.', 1)[1])(**p)

def run_case(name, op, params, kind='grid', selected=None, pins=None, edge_selected=None,
             mode='VERTEX', seams=None, overlap=False, matrix_context=None):
    clear(); obj = add_mesh(kind)
    setup(obj, kind, selected, pins, edge_selected, mode, overlap)
    if seams:
        for edge in obj.data.edges:
            if tuple(sorted(edge.vertices)) in {tuple(sorted(x)) for x in seams}: edge.use_seam = True
    if op == 'uv.copy':
        override = image_override()
        with bpy.context.temp_override(**override): result = bpy.ops.uv.copy()
        bpy.ops.object.mode_set(mode='OBJECT')
        state = snapshot(obj)
        selected_faces = [index for index, flags in enumerate(state['uvSelection']) if any(flags)]
        selected_position = {face: index for index, face in enumerate(selected_faces)}
        edge_faces = {}
        for face_index, vertices in enumerate(state['faces']):
            for corner, vertex in enumerate(vertices):
                edge = tuple(sorted((vertex, vertices[(corner + 1) % len(vertices)])))
                edge_faces.setdefault(edge, []).append(face_index)
        adjacency = [set() for _ in selected_faces]
        for incident in edge_faces.values():
            for left in incident:
                for right in incident:
                    if left != right and left in selected_position and right in selected_position:
                        adjacency[selected_position[left]].add(selected_position[right])
        clipboard = []
        for position, face_index in enumerate(selected_faces):
            vertices = state['faces'][face_index]
            clipboard.append({"size": len(vertices),
                              "signature": [state['verts'][vertex] for vertex in vertices],
                              "neighbors": sorted(adjacency[position]),
                              "uv": state['uv'][face_index]})
        OUT['cases'].append({"name": name, "operator": op, "params": params, "before": state, "after": state,
                             "clipboard": clipboard})
        return
    if op == 'uv.paste':
        override = image_override()
        bm = bmesh.from_edit_mesh(obj.data); uv_layer = bm.loops.layers.uv.active
        # The source island is copied through Blender's own window clipboard before selecting the destination.
        for stable_index, face in enumerate(ordered_faces(bm)):
            for loop in face.loops: loop.uv_select_vert_set(stable_index < 6)
        bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)
        with bpy.context.temp_override(**override): bpy.ops.uv.copy()
        for stable_index, face in enumerate(ordered_faces(bm)):
            for loop in face.loops: loop.uv_select_vert_set(stable_index >= 6)
        bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)
        params = {}
    if op == 'uv.project_from_view':
        use_camera = params.get('camera_bounds', False)
        orthographic = bool(params.get('orthographic', True))
        override, rv3d = view_override(use_camera, orthographic)
        view = [[float(rv3d.view_matrix[r][c]) for c in range(4)] for r in range(4)]
        projection = [[float(rv3d.window_matrix[r][c]) for c in range(4)] for r in range(4)]
        matrix_context = {"view_matrix": view, "projection_matrix": projection,
                          "orthographic": bool(params.get('orthographic', True)),
                          "aspect": max(1e-12, override['area'].width / override['area'].height)}
        if use_camera:
            bpy.ops.object.mode_set(mode='OBJECT')
            bpy.ops.object.camera_add(location=(0, -5, 0), rotation=(math.pi / 2, 0, 0))
            camera_obj = bpy.context.object
            bpy.context.scene.camera = camera_obj
            bpy.ops.object.select_all(action='DESELECT'); obj.select_set(True); bpy.context.view_layer.objects.active = obj
            bpy.ops.object.mode_set(mode='EDIT')
            override, rv3d = view_override(True, False)
            matrix_context['view_matrix'] = [[float(rv3d.view_matrix[r][c]) for c in range(4)] for r in range(4)]
            matrix_context['projection_matrix'] = [[float(rv3d.window_matrix[r][c]) for c in range(4)] for r in range(4)]
            matrix_context['camera'] = {"matrix_world": [[float(camera_obj.matrix_world[r][c]) for c in range(4)] for r in range(4)],
                                        "type": camera_obj.data.type, "lens": float(camera_obj.data.lens),
                                        "sensor_width": float(camera_obj.data.sensor_width), "sensor_height": float(camera_obj.data.sensor_height)}
    elif op not in ('uv.copy', 'uv.paste'):
        override = image_override()
        if op in ('uv.select_loop', 'uv.select_edge_ring', 'uv.rip'):
            address = edge_selected if op in ('uv.select_loop', 'uv.select_edge_ring') else selected
            face_id, corner = (address or [(0, 0)])[0]
            bm = bmesh.from_edit_mesh(obj.data); uv_layer = bm.loops.layers.uv.active
            edge_loops = list(ordered_faces(bm)[face_id].loops)
            if op == 'uv.rip': uv = edge_loops[corner][uv_layer].uv
            else:
                uv_a = edge_loops[corner][uv_layer].uv
                uv_b = edge_loops[(corner + 1) % len(edge_loops)][uv_layer].uv
                uv = ((uv_a.x + uv_b.x) * 0.5, (uv_a.y + uv_b.y) * 0.5)
            location = (float(uv[0]), float(uv[1]))
            params['location'] = tuple(location)
            if op == 'uv.rip':
                matrix_context = {"location_uv": [float(uv[0]), float(uv[1])]}
    if op in ('uv.align_rotation', 'uv.randomize_uv_transform'):
        with bpy.context.temp_override(**override): bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.object.mode_set(mode='OBJECT'); before = snapshot(obj)
    if op == 'uv.randomize_uv_transform': before['operatorFaceIndex'] = operator_face_indices(obj)
    bpy.ops.object.mode_set(mode='EDIT')
    if op in ('uv.mark_seam', 'uv.clear_seam'):
        params = {"clear": op == 'uv.clear_seam'}; op = 'uv.mark_seam'
    if op == 'transform.translate' and 'value' not in params: params['value'] = (0.19, -0.11, 0)
    if op == 'transform.rotate' and 'value' not in params: params['value'] = 0.47
    if op == 'transform.resize' and 'value' not in params: params['value'] = (1.7, 0.63, 1)
    try:
        if op == 'uv.randomize_uv_transform':
            with bpy.context.temp_override(**override): bpy.ops.uv.select_all(action='SELECT')
        if op == 'uv.project_from_view':
            with bpy.context.temp_override(**override): result = bpy.ops.uv.project_from_view(**params)
        else: result = call(op, params, override, {})
        if 'FINISHED' not in result: raise RuntimeError('did not finish: ' + str(result))
    except Exception as exc:
        print('DROP', name, repr(exc))
        if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
        return
    bpy.ops.object.mode_set(mode='OBJECT'); after = snapshot(obj)
    if op == 'uv.randomize_uv_transform': after['operatorFaceIndex'] = operator_face_indices(obj)
    entry = {"name": name, "operator": op, "params": params, "before": before, "after": after}
    if matrix_context: entry['context'] = matrix_context
    OUT['cases'].append(entry)
    print('CASE', name)

def selected_all(kind='grid'):
    clear(); obj = add_mesh(kind); setup(obj, kind)
    bm = bmesh.from_edit_mesh(obj.data)
    return [[stable_index, i] for stable_index, face in enumerate(ordered_faces(bm)) for i, _ in enumerate(face.loops)]

# Stitch pairs isolate the requested mode difference over two UV islands sharing geometry.
run_case('stitch-vertex-midpoint', 'uv.stitch', {'mode':'VERTEX','midpoint_snap':True,'snap_islands':False,'use_limit':False,'limit':0.1,'clear_seams':False}, 'cube', [(0,0)], seams=[(0,1),(0,3)])
run_case('stitch-edge-midpoint', 'uv.stitch', {'mode':'EDGE','stored_mode':'EDGE','midpoint_snap':True,'snap_islands':False,'use_limit':False,'limit':0.1,'clear_seams':False}, 'cube', edge_selected=[(0,0)], mode='EDGE')
run_case('stitch-limited', 'uv.stitch', {'mode':'VERTEX','midpoint_snap':False,'snap_islands':False,'use_limit':True,'limit':0.01,'clear_seams':True}, 'cube', [(0,0),(2,0)])
run_case('stitch-islands-no-snap', 'uv.stitch', {'mode':'VERTEX','midpoint_snap':False,'snap_islands':False,'use_limit':False,'limit':0.1,'clear_seams':True}, 'grid', [(3,1),(3,2),(6,0),(6,3)])
run_case('stitch-snap-islands', 'uv.stitch', {'mode':'VERTEX','midpoint_snap':False,'snap_islands':True,'use_limit':False,'limit':0.1,'clear_seams':True}, 'grid', [(3,1),(3,2),(6,0),(6,3)])

run_case('rip-selected-corners', 'uv.rip', {'mirror':False,'release_confirm':False,'use_accurate':False,'location':(600,400)}, 'grid', [(4,0),(4,1)])
for method in ('AUTO','EDGE','GEOMETRY'):
    if method == 'EDGE':
        run_case('align-rotation-'+method.lower(), 'uv.align_rotation', {'method':method,'axis':'X','correct_aspect':True}, 'grid', edge_selected=[(0,0)], mode='EDGE')
    else:
        run_case('align-rotation-'+method.lower(), 'uv.align_rotation', {'method':method,'axis':'X','correct_aspect':True}, 'grid', [(0,0),(0,1),(0,2),(0,3)], mode='FACE')
for seed in (17, 29):
    run_case('randomize-seed-'+str(seed), 'uv.randomize_uv_transform', {'random_seed':seed,'use_loc':True,'loc':(0.17,0.23),'use_rot':True,'rot':0.41,'use_scale':True,'scale_even':False,'scale':(0.22,0.31)}, 'grid', selected_all('grid'), mode='FACE')
run_case('randomize-location-seed-17', 'uv.randomize_uv_transform', {'random_seed':17,'use_loc':True,'loc':(1,1),'use_rot':False,'rot':0,'use_scale':False,'scale_even':False,'scale':(0,0)}, 'grid', selected_all('grid'), mode='FACE')
run_case('randomize-scale-seed-17', 'uv.randomize_uv_transform', {'random_seed':17,'use_loc':False,'loc':(0,0),'use_rot':False,'rot':0,'use_scale':True,'scale_even':False,'scale':(0.5,0.5)}, 'grid', selected_all('grid'), mode='FACE')
run_case('randomize-even-scale', 'uv.randomize_uv_transform', {'random_seed':17,'use_loc':False,'loc':(0,0),'use_rot':False,'rot':0.0,'use_scale':True,'scale_even':True,'scale':(0.35,0.35)}, 'grid', selected_all('grid'), mode='FACE')

for pivot in ('CENTER','MEDIAN','CURSOR','INDIVIDUAL_ORIGINS'):
    run_case('transform-rotate-'+pivot.lower(), 'transform.rotate', {'pivot_point':pivot,'value':0.61}, 'grid', [(0,0),(0,1),(1,1),(2,1)])
run_case('transform-translate-cursor', 'transform.translate', {'pivot_point':'CURSOR','value':(0.19,-0.11,0)}, 'grid', [(0,0),(0,1)])
run_case('transform-resize-center', 'transform.resize', {'pivot_point':'CENTER','value':(1.7,0.63,1)}, 'grid', [(0,0),(0,1),(1,1)])

run_case('project-view-orthographic', 'uv.project_from_view', {'orthographic':True,'camera_bounds':False,'correct_aspect':True,'clip_to_bounds':False,'scale_to_bounds':False}, 'cube', [(0,0)], matrix_context={})
run_case('project-view-perspective', 'uv.project_from_view', {'orthographic':False,'camera_bounds':False,'correct_aspect':True,'clip_to_bounds':False,'scale_to_bounds':False}, 'cube', [(0,0)], matrix_context={})
run_case('project-view-camera-bounds', 'uv.project_from_view', {'orthographic':False,'camera_bounds':True,'correct_aspect':True,'clip_to_bounds':False,'scale_to_bounds':True}, 'cube', [(0,0)], matrix_context={})

run_case('mark-seam-selected-edge', 'uv.mark_seam', {}, 'grid', edge_selected=[(0,0),(0,1)], mode='EDGE')
run_case('clear-seam-selected-edge', 'uv.clear_seam', {}, 'grid', edge_selected=[(0,0),(0,1)], mode='EDGE', seams=[(0,1)])

run_case('select-linked-location', 'uv.select_linked', {'delimit':[],'sticky_select_mode':'SHARED_LOCATION'}, 'grid', [(1,2)])
run_case('select-linked-vertex', 'uv.select_linked', {'delimit':[],'sticky_select_mode':'SHARED_VERTEX'}, 'grid', [(1,2)])
run_case('select-loop', 'uv.select_loop', {'extend':False,'sticky_select_mode':'DISABLED'}, 'grid', edge_selected=[(4,0)], mode='EDGE')
run_case('select-edge-ring', 'uv.select_edge_ring', {'extend':False,'sticky_select_mode':'DISABLED'}, 'grid', edge_selected=[(4,0)], mode='EDGE')
run_case('select-more', 'uv.select_more', {'sticky_select_mode':'DISABLED'}, 'grid', [(4,2)])
run_case('select-more-location', 'uv.select_more', {'sticky_select_mode':'SHARED_LOCATION'}, 'grid', [(4,2)])
run_case('select-more-vertex', 'uv.select_more', {'sticky_select_mode':'SHARED_VERTEX'}, 'grid', [(4,2)])
run_case('select-less', 'uv.select_less', {'sticky_select_mode':'DISABLED'}, 'grid', [(0,0),(0,1),(0,2),(1,0),(1,1),(1,2)])
run_case('select-overlap', 'uv.select_overlap', {'extend':False}, 'grid', [(0,0)], overlap=True)
run_case('select-overlap-extend', 'uv.select_overlap', {'extend':True}, 'grid', [(0,0)], overlap=True)
for kind in ('AREA','AREA_UV','FACE','PIN','LENGTH_UV'):
    selected = [(0,i) for i in range(4)] if kind in ('AREA','AREA_UV','FACE','PIN') else None
    run_case('select-similar-'+kind.lower(), 'uv.select_similar', {'type':kind,'compare':'EQUAL','threshold':0.01}, 'sphere', selected, pins=[(0,0),(1,1)] if kind == 'PIN' else None, edge_selected=[(0,0)] if kind == 'LENGTH_UV' else None, mode='VERTEX' if kind == 'PIN' else ('EDGE' if kind == 'LENGTH_UV' else 'FACE'))
run_case('select-pinned', 'uv.select_pinned', {}, 'sphere', [], pins=[(0,0),(2,1),(5,0)])
run_case('select-pinned-empty', 'uv.select_pinned', {}, 'sphere', [], pins=[])

run_case('copy-island', 'uv.copy', {}, 'grid', [(face, corner) for face in range(6) for corner in range(4)])
run_case('paste-matching-topology', 'uv.paste', {}, 'grid', [(face, corner) for face in range(6, 12) for corner in range(4)])

OUT['neighborPairs'] = [
    ['stitch-vertex-midpoint', 'stitch-edge-midpoint'],
    ['stitch-islands-no-snap', 'stitch-snap-islands'],
    ['randomize-seed-17', 'randomize-seed-29'],
    ['randomize-location-seed-17', 'randomize-scale-seed-17'],
    ['align-rotation-auto', 'align-rotation-geometry'],
    ['transform-rotate-center', 'transform-rotate-cursor'],
    ['transform-translate-cursor', 'transform-resize-center'],
    ['project-view-orthographic', 'project-view-perspective'],
    ['project-view-perspective', 'project-view-camera-bounds'],
    ['mark-seam-selected-edge', 'clear-seam-selected-edge'],
    ['select-more-location', 'select-more-vertex'],
    ['select-overlap', 'select-overlap-extend'],
    ['select-pinned', 'select-pinned-empty'],
    ['select-similar-area', 'select-similar-pin'],
    ['copy-island', 'paste-matching-topology'],
]

json.dump(OUT, open(os.path.join(os.path.dirname(__file__), 'uv-edit-more-blender.json'), 'w'), indent=1, sort_keys=True, allow_nan=False)
