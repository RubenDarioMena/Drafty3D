# Blender 5.3 ground truth for the mesh-level UV unwrap operator.
# Run with Blender --background --factory-startup --python this-file.
import bpy, bmesh, json, os

OUT = {"blender": bpy.app.version_string,
       "note": "Full-precision Blender loop UVs. Unselected UVs remain as they were; free unwrap charts are packed with the operator margin.",
       "cases": []}


def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)


def grid_mesh(name, xs, ys, height):
    verts = [(x, y, height(x, y)) for y in ys for x in xs]
    faces = []
    width = len(xs)
    for j in range(len(ys) - 1):
        for i in range(width - 1):
            a = j * width + i
            faces.append((a, a + 1, a + width + 1, a + width))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def disconnected_quads():
    verts = [(-2, -1, 0), (-1, -1, 0), (-1, 1, .2), (-2, 1, 0),
             (1, -1, 0), (2, -1, .3), (2, 1, .1), (1, 1, 0)]
    mesh = bpy.data.meshes.new("TwoQuads")
    mesh.from_pydata(verts, [], [(0, 1, 2, 3), (4, 5, 6, 7)])
    mesh.update()
    obj = bpy.data.objects.new("TwoQuads", mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def pinned_grid_with_free_quad():
    xs, ys = [-1, 0, 1], [-1, 0, 1]
    verts = [(x, y, .16 * x * y + .07 * x * x) for y in ys for x in xs]
    verts.extend([(3, -.5, 0), (4, -.5, .1), (4, .5, 0), (3, .5, .2)])
    faces = [(0, 1, 4, 3), (1, 2, 5, 4), (3, 4, 7, 6), (4, 5, 8, 7), (9, 10, 11, 12)]
    mesh = bpy.data.meshes.new('PinnedGridAndFreeQuad')
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new('PinnedGridAndFreeQuad', mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def make_case(kind):
    if kind == 'cube':
        bpy.ops.mesh.primitive_cube_add(size=2)
        return bpy.context.object
    if kind == 'grid':
        return grid_mesh('WavyGrid', [-1, -.5, 0, .5, 1], [-1, -.5, 0, .5, 1],
                         lambda x, y: .24 * (x * x - y * y) + .08 * x * y)
    if kind == 'pins':
        return pinned_grid_with_free_quad()
    if kind == 'two-quads':
        return disconnected_quads()
    if kind == 'cylinder':
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, depth=2)
        return bpy.context.object
    raise ValueError(kind)


def initial_uv(obj, kind):
    if not obj.data.uv_layers:
        obj.data.uv_layers.new(name='UVMap')
    layer = obj.data.uv_layers.active
    for poly in obj.data.polygons:
        for corner, loop_index in enumerate(poly.loop_indices):
            if kind == 'pins':
                co = obj.data.vertices[poly.vertices[corner]].co
                layer.data[loop_index].uv = (0.31 + co.x * .17, 0.42 + co.y * .13)
            else:
                layer.data[loop_index].uv = (.07 + .031 * poly.index + .013 * corner,
                                             .11 + .027 * poly.index - .009 * corner)


def configure_edit(obj, kind, selected_faces, pin_corners):
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.active
    if uv_layer is None:
        uv_layer = bm.loops.layers.uv.new('UVMap')
    bm.faces.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.verts.ensure_lookup_table()

    if kind == 'cube':
        for edge in bm.edges:
            a, b = edge.verts
            top_edge = a.co.z > .99 and b.co.z > .99 and not (a.co.y < -.99 and b.co.y < -.99)
            vertical = abs(a.co.z - b.co.z) > 1 and not (a.co.x > .99 and a.co.y < -.99)
            edge.seam = top_edge or vertical
    elif kind == 'cylinder':
        for edge in bm.edges:
            a, b = edge.verts
            edge.seam = (abs(a.co.z - b.co.z) > 1 and a.co.x > .99) or (
                abs(a.co.z - b.co.z) < 1e-6 and abs(a.co.z) > .99 and
                a.co.xy.length > .99 and b.co.xy.length > .99)

    for face in bm.faces:
        face.select_set(selected_faces is None or face.index in selected_faces)
    for face_index, corner in pin_corners:
        loop = list(bm.faces[face_index].loops)[corner]
        loop[uv_layer].pin_uv = True
    bmesh.update_edit_mesh(obj.data)


def snapshot(obj, selected_faces):
    me = obj.data
    uv = me.uv_layers.active
    pins = [[bool(uv.data[li].pin_uv) for li in poly.loop_indices] for poly in me.polygons]
    result = {
        "verts": [[float(c) for c in vert.co] for vert in me.vertices],
        "faces": [list(poly.vertices) for poly in me.polygons],
        "seams": sorted([sorted(edge.vertices) for edge in me.edges if edge.use_seam]),
        "uv": [[[float(c) for c in uv.data[li].uv] for li in poly.loop_indices] for poly in me.polygons],
        "uvPins": pins,
    }
    if selected_faces is not None:
        result['selection'] = {"verts": [], "edges": [], "faces": sorted(selected_faces)}
    return result


def run(name, kind, method, selected_faces=None, pin_corners=(), margin=.001):
    clear()
    obj = make_case(kind)
    initial_uv(obj, kind)
    configure_edit(obj, kind, selected_faces, pin_corners)
    bpy.ops.object.mode_set(mode='OBJECT')
    before = snapshot(obj, selected_faces)
    bpy.ops.object.mode_set(mode='EDIT')
    params = {"method": method, "fillHoles": False, "correctAspect": True,
              "margin": margin, "marginMethod": "SCALED", "useSubsurfData": False}
    bpy.ops.uv.unwrap(method=method, fill_holes=False, correct_aspect=True,
                      margin=margin, use_subsurf_data=False)
    bmesh.update_edit_mesh(obj.data)
    bpy.ops.object.mode_set(mode='OBJECT')
    after = snapshot(obj, selected_faces)
    OUT['cases'].append({"name": name, "params": params, "before": before, "after": after,
                         "selectedFaces": sorted(selected_faces) if selected_faces is not None else None,
                         "pinnedCorners": [list(corner) for corner in pin_corners]})
    print('CASE', name, 'faces', len(before['faces']), 'selected', selected_faces, 'pins', len(pin_corners))


run('cube-cross-conformal', 'cube', 'CONFORMAL')
run('wavy-grid-no-seams-angle-based', 'grid', 'ANGLE_BASED')
run('cube-cross-face-subset', 'cube', 'CONFORMAL', selected_faces={0, 1, 4})
run('wavy-grid-two-pins', 'pins', 'CONFORMAL', pin_corners=[(0, 0), (3, 2)])
run('disconnected-quads-minimum-stretch', 'two-quads', 'MINIMUM_STRETCH')
run('cylinder-side-angle-based', 'cylinder', 'ANGLE_BASED')

path = os.path.join(os.path.dirname(__file__), 'uv-unwrap-mesh-blender.json')
with open(path, 'w', encoding='utf-8', newline='\n') as stream:
    json.dump(OUT, stream, indent=1, allow_nan=False)
    stream.write('\n')
