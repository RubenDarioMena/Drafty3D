# Windowed Blender reference fixture for UV loop and edge-ring selection.
# Run with:
# /Applications/Blender.app/Contents/MacOS/Blender --factory-startup --window-geometry 0 0 800 600 --python tests/fixtures/uv-select-loop-blender.py
import bpy, bmesh, json, math, os, traceback

OUT = {"blender": bpy.app.version_string, "meshes": {}, "cases": []}
STATE = {}
STICKY = ('DISABLED', 'SHARED_LOCATION', 'SHARED_VERTEX')
MODES = ('EDGE', 'VERTEX')
KINDS = ('grid', 'sphere', 'cube')
OPERATORS = ('uv.select_loop', 'uv.select_edge_ring')


def clear_scene():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)


def xyz(point):
    return tuple(float(value) for value in point)


def polygon_key(mesh, poly):
    return tuple(sorted(xyz(mesh.vertices[index].co) for index in poly.vertices))


def ordered_polygons(mesh):
    return sorted(mesh.polygons, key=lambda poly: polygon_key(mesh, poly))


def edge_faces(mesh, polygons):
    stable_index = {poly.index: index for index, poly in enumerate(polygons)}
    result = {}
    for poly in polygons:
        face_index = stable_index[poly.index]
        for loop_index in poly.loop_indices:
            edge_index = mesh.loops[loop_index].edge_index
            result.setdefault(edge_index, []).append(face_index)
    return result


def mark_sphere_seam(mesh):
    # A meridian from pole to pole on the positive-Y side.
    chosen = []
    for edge in mesh.edges:
        a, b = (mesh.vertices[index].co for index in edge.vertices)
        if abs(float(a.x)) < 1e-6 and abs(float(b.x)) < 1e-6 and a.y >= -1e-6 and b.y >= -1e-6:
            chosen.append(edge.index)
    if not chosen:
        raise RuntimeError('Could not locate the UV sphere meridian seam')
    for edge in mesh.edges:
        edge.use_seam = edge.index in set(chosen)


def mark_cube_seams(mesh):
    # Keep a deterministic spanning tree in the face-dual graph so unwrap makes
    # one connected cube net; every other shared edge is a seam.
    polygons = ordered_polygons(mesh)
    adjacent = edge_faces(mesh, polygons)
    neighbors = {index: [] for index in range(len(polygons))}
    for edge_index, faces in adjacent.items():
        if len(faces) == 2:
            a, b = faces
            neighbors[a].append((b, edge_index))
            neighbors[b].append((a, edge_index))
    tree_edges = set()
    visited = {0}
    queue = [0]
    while queue:
        face = queue.pop(0)
        for neighbor, edge_index in sorted(neighbors[face]):
            if neighbor in visited:
                continue
            visited.add(neighbor)
            tree_edges.add(edge_index)
            queue.append(neighbor)
    if len(visited) != len(polygons):
        raise RuntimeError('Cube face adjacency is disconnected')
    for edge in mesh.edges:
        edge.use_seam = edge.index not in tree_edges


def add_mesh(kind, override):
    if kind == 'grid':
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=4, y_subdivisions=4, size=2, calc_uvs=True)
    elif kind == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1)
    elif kind == 'cube':
        bpy.ops.mesh.primitive_cube_add(size=2)
    else:
        raise ValueError(kind)
    obj = bpy.context.object
    mesh = obj.data
    if kind == 'sphere':
        mark_sphere_seam(mesh)
    elif kind == 'cube':
        mark_cube_seams(mesh)
    if mesh.uv_layers.active is None:
        mesh.uv_layers.new(name='UVMap')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    if kind in ('sphere', 'cube'):
        with bpy.context.temp_override(**override):
            bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.001)
    return obj


def mesh_snapshot(obj):
    mesh = obj.data
    polygons = ordered_polygons(mesh)
    uv_layer = mesh.uv_layers.active
    faces = [list(poly.vertices) for poly in polygons]
    face_positions = []
    corner_address = []
    uv = []
    for poly in polygons:
        center = [sum(float(mesh.vertices[index].co[axis]) for index in poly.vertices) / len(poly.vertices)
                  for axis in range(3)]
        face_positions.append(center)
        corner_address.append([[center, list(xyz(mesh.vertices[index].co))] for index in poly.vertices])
        uv.append([[float(value) for value in uv_layer.data[loop_index].uv] for loop_index in poly.loop_indices])
    return {
        'verts': [list(xyz(vertex.co)) for vertex in mesh.vertices],
        # Edge order can vary between windowed runs; selections are keyed by position.
        'edges': sorted(sorted(edge.vertices) for edge in mesh.edges),
        'faces': faces,
        'facePositions': face_positions,
        'cornerAddress': corner_address,
        'seams': sorted([sorted(edge.vertices) for edge in mesh.edges if edge.use_seam]),
        'uv': uv,
    }


def selection_snapshot(obj):
    mesh = obj.data
    polygons = ordered_polygons(mesh)
    if obj.mode == 'EDIT':
        bm = bmesh.from_edit_mesh(mesh)
        by_index = {face.index: face for face in bm.faces}
        return {
            'uvSelection': [[bool(loop.uv_select_vert) for loop in by_index[poly.index].loops] for poly in polygons],
            'uvEdgeSelection': [[bool(loop.uv_select_edge) for loop in by_index[poly.index].loops] for poly in polygons],
        }
    vert_attr = mesh.attributes['.uv_select_vert']
    edge_attr = mesh.attributes['.uv_select_edge']
    return {
        'uvSelection': [[bool(vert_attr.data[index].value) for index in poly.loop_indices] for poly in polygons],
        'uvEdgeSelection': [[bool(edge_attr.data[index].value) for index in poly.loop_indices] for poly in polygons],
    }


def set_uv_selection(obj, mode, seed):
    scene_settings = bpy.context.scene.tool_settings
    scene_settings.use_uv_select_sync = False
    scene_settings.uv_select_mode = mode
    bm = bmesh.from_edit_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.active
    for face in bm.faces:
        face.select_set(True)
        for loop in face.loops:
            loop.uv_select_vert_set(False)
            loop.uv_select_edge_set(False)
            loop[uv_layer].pin_uv = False
    face_index, corner = seed
    polygons = ordered_polygons(obj.data)
    target = polygons[face_index]
    target_face = next(face for face in bm.faces if face.index == target.index)
    loops = list(target_face.loops)
    if mode == 'EDGE':
        loops[corner].uv_select_edge_set(True)
    else:
        loops[corner].uv_select_vert_set(True)
        loops[(corner + 1) % len(loops)].uv_select_vert_set(True)
    bmesh.update_edit_mesh(obj.data, loop_triangles=False, destructive=False)


def edge_candidates(obj):
    mesh = obj.data
    polygons = ordered_polygons(mesh)
    incidents = edge_faces(mesh, polygons)
    bm = bmesh.from_edit_mesh(mesh)
    uv_layer = bm.loops.layers.uv.active
    by_index = {face.index: face for face in bm.faces}
    candidates = []
    for face_index, poly in enumerate(polygons):
        face = by_index[poly.index]
        for corner, loop in enumerate(face.loops):
            loop_index = poly.loop_start + corner
            edge_index = mesh.loops[loop_index].edge_index
            if len(incidents.get(edge_index, ())) < 2 or mesh.edges[edge_index].use_seam:
                continue
            a = loop[uv_layer].uv
            b = face.loops[(corner + 1) % len(face.loops)][uv_layer].uv
            midpoint = (float((a.x + b.x) * 0.5), float((a.y + b.y) * 0.5))
            candidates.append((face_index, corner, edge_index, midpoint))
    if not candidates:
        raise RuntimeError('Could not locate an interior non-seam edge')
    center = (0.5, 0.5)
    return sorted(candidates, key=lambda item: (
        (item[3][0] - center[0]) ** 2 + (item[3][1] - center[1]) ** 2,
        item[0], item[1]))


def seed_pair(obj):
    candidates = edge_candidates(obj)
    target = candidates[0]
    remaining = [candidate for candidate in candidates if candidate[2] != target[2]]
    if not remaining:
        raise RuntimeError('Could not locate a separate initial selection edge')
    seed = sorted(remaining, key=lambda item: (
        -((item[3][0] - target[3][0]) ** 2 + (item[3][1] - target[3][1]) ** 2),
        item[0], item[1]))[0]
    return target, (seed[0], seed[1])


def run_case(override, kind, operator, extend, sticky, mode):
    clear_scene()
    obj = add_mesh(kind, override)
    target, seed = seed_pair(obj)
    set_uv_selection(obj, mode, seed)
    before = selection_snapshot(obj)
    location = [float(target[3][0]), float(target[3][1])]
    params = {
        'extend': bool(extend),
        'sticky_select_mode': sticky,
        'uv_select_mode': mode,
        'location': location,
    }
    bpy.context.scene.tool_settings.uv_sticky_select_mode = sticky
    operator_params = {'extend': bool(extend), 'location': tuple(location)}
    with bpy.context.temp_override(**override):
        result = getattr(bpy.ops.uv, operator.split('.', 1)[1])('EXEC_DEFAULT', **operator_params)
    if 'FINISHED' not in result:
        raise RuntimeError('%s returned %s for %s' % (operator, result, kind))
    bpy.ops.object.mode_set(mode='OBJECT')
    after = selection_snapshot(obj)
    if kind not in OUT['meshes']:
        OUT['meshes'][kind] = mesh_snapshot(obj)
    name = '%s-%s-extend-%s-sticky-%s-mode-%s' % (
        operator.split('.', 1)[1].replace('_', '-'), kind,
        str(extend).lower(), sticky.lower().replace('_', '-'), mode.lower())
    OUT['cases'].append({
        'name': name,
        'operator': operator,
        'mesh': kind,
        'params': params,
        'target': {'face': target[0], 'corner': target[1]},
        'seed': {'face': seed[0], 'corner': seed[1]},
        'before': before,
        'after': after,
    })
    print('CASE', name, flush=True)


def case_name(operator, kind, extend, sticky, mode):
    return '%s-%s-extend-%s-sticky-%s-mode-%s' % (
        operator.split('.', 1)[1].replace('_', '-'), kind,
        str(extend).lower(), sticky.lower().replace('_', '-'), mode.lower())


def write_fixture():
    OUT['cases'].sort(key=lambda entry: entry['name'])
    OUT['neighborPairs'] = []
    for operator in OPERATORS:
        for kind in KINDS:
            # Parameter-neighbor controls: retain-selection, select mode, and sticky mode.
            OUT['neighborPairs'].extend([
                [case_name(operator, kind, False, 'DISABLED', 'EDGE'),
                 case_name(operator, kind, True, 'DISABLED', 'EDGE')],
                [case_name(operator, kind, False, 'DISABLED', 'EDGE'),
                 case_name(operator, kind, False, 'DISABLED', 'VERTEX')],
                [case_name(operator, kind, False, 'DISABLED', 'EDGE'),
                 case_name(operator, kind, False, 'SHARED_VERTEX', 'EDGE')],
            ])
    OUT['negativeControl'] = {
        'operator': 'uv.select_loop',
        'referenceOperator': 'uv.select_edge_ring',
        'case': case_name('uv.select_edge_ring', 'grid', False, 'DISABLED', 'EDGE'),
    }
    output = os.environ.get('FLASHCRAFT_UV_SELECT_OUTPUT',
                            os.path.join(os.path.dirname(__file__), 'uv-select-loop-blender.json'))
    with open(output, 'w', encoding='utf-8', newline='\n') as handle:
        handle.write(json.dumps(OUT, indent=1, sort_keys=True, allow_nan=False))
        handle.write('\n')
    print('WROTE', output, flush=True)


def run_all():
    window = bpy.context.window_manager.windows[0]
    area = max(window.screen.areas, key=lambda item: item.width * item.height)
    area.type = 'IMAGE_EDITOR'
    area.ui_type = 'UV'
    region = next(item for item in area.regions if item.type == 'WINDOW')
    override = {'window': window, 'area': area, 'region': region}
    try:
        for operator in OPERATORS:
            for kind in KINDS:
                for extend in (False, True):
                    for sticky in STICKY:
                        for mode in MODES:
                            run_case(override, kind, operator, extend, sticky, mode)
        write_fixture()
    except Exception:
        traceback.print_exc()
    finally:
        bpy.ops.wm.quit_blender()


def prepare_window():
    window = bpy.context.window_manager.windows[0]
    area = max(window.screen.areas, key=lambda item: item.width * item.height)
    area.type = 'IMAGE_EDITOR'
    area.ui_type = 'UV'
    # Give the UV editor one draw/timer tick so its RegionView2D is initialized.
    bpy.app.timers.register(run_all, first_interval=1.5)


bpy.app.timers.register(prepare_window, first_interval=0.5)
