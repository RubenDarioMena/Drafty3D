# Blender 5.3 ground truth for selection operators.
# Run: Blender --background --factory-startup --python tests/fixtures/selection-ops-blender.py
import bpy, bmesh, json, os

def snapshot(bm):
    bm.verts.index_update(); bm.edges.index_update(); bm.faces.index_update()
    return {
        "verts": [[round(c, 6) for c in v.co] for v in bm.verts],
        "edges": [[e.verts[0].index, e.verts[1].index] for e in bm.edges],
        "faces": [[v.index for v in f.verts] for f in bm.faces],
        "select": {"verts": [v.index for v in bm.verts if v.select],
                   "edges": [e.index for e in bm.edges if e.select],
                   "faces": [f.index for f in bm.faces if f.select]},
    }

def fresh(prim):
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    if prim == 'grid': bpy.ops.mesh.primitive_grid_add(x_subdivisions=6, y_subdivisions=6, size=2)
    elif prim == 'cube_sub':
        bpy.ops.mesh.primitive_cube_add(size=2); bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.subdivide(number_cuts=2)
        bpy.ops.object.mode_set(mode='OBJECT')
    elif prim == 'cylinder': bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=1, depth=2)
    elif prim == 'two_cubes':
        bpy.ops.mesh.primitive_cube_add(size=1, location=(-1.5, 0, 0)); a = bpy.context.object
        bpy.ops.mesh.primitive_cube_add(size=1, location=(1.5, 0, 0)); b = bpy.context.object
        a.select_set(True); bpy.context.view_layer.objects.active = a; bpy.ops.object.join()
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT')
    return bmesh.from_edit_mesh(bpy.context.object.data)

def centre(el):
    if hasattr(el, 'co'): return el.co
    if hasattr(el, 'calc_center_median'): return el.calc_center_median()
    return (el.verts[0].co + el.verts[1].co) / 2

def select(bm, mode, pick):
    bpy.ops.mesh.select_mode(type=mode); bpy.ops.mesh.select_all(action='DESELECT')
    seq = {'VERT': bm.verts, 'EDGE': bm.edges, 'FACE': bm.faces}[mode]
    for el in seq:
        if pick(centre(el)): el.select_set(True)
    bm.select_flush_mode(); bmesh.update_edit_mesh(bpy.context.object.data)

near = lambda p, q, tol=1e-3: all(abs(a - b) < tol for a, b in zip(p, q))
third = 1 / 3
CASES = [
    ("loop-grid-edge", 'grid', 'EDGE', lambda c: near(c, (0.0, third / 2 * 0 + 1 / 6, 0)) , 'select_edge_loop_multi', {}),
    ("ring-grid-edge", 'grid', 'EDGE', lambda c: near(c, (0.0, 1 / 6, 0)), 'select_edge_ring_multi', {}),
    ("loop-cube-edge", 'cube_sub', 'EDGE', lambda c: near(c, (1, third * 2, 1)), 'select_edge_loop_multi', {}),
    ("loop-cube-mid-edge", 'cube_sub', 'EDGE', lambda c: near(c, (third, 0, 1)), 'select_edge_loop_multi', {}),
    ("ring-cube-edge", 'cube_sub', 'EDGE', lambda c: near(c, (1, third * 2, 1)), 'select_edge_ring_multi', {}),
    ("loop-cylinder-cap-edge", 'cylinder', 'EDGE', lambda c: c.z > 0.99 and c.x > 0.8 and c.y > 0.1, 'select_edge_loop_multi', {}),
    ("ring-cylinder-side-edge", 'cylinder', 'EDGE', lambda c: abs(c.z) < 1e-3 and c.x > 0.99, 'select_edge_ring_multi', {}),
    ("more-grid-vert", 'grid', 'VERT', lambda c: near(c, (0, 0, 0)), 'select_more', dict(use_face_step=True)),
    ("more-grid-vert-nofacestep", 'grid', 'VERT', lambda c: near(c, (0, 0, 0)), 'select_more', dict(use_face_step=False)),
    ("more-grid-face", 'grid', 'FACE', lambda c: near(c, (1 / 6, 1 / 6, 0)), 'select_more', dict(use_face_step=True)),
    ("less-grid-faces", 'grid', 'FACE', lambda c: abs(c.x) < 0.5 and abs(c.y) < 0.5, 'select_less', dict(use_face_step=True)),
    ("less-cube-verts", 'cube_sub', 'VERT', lambda c: c.z > 0.99, 'select_less', dict(use_face_step=True)),
    ("linked-two-cubes", 'two_cubes', 'VERT', lambda c: near(c, (-2, -0.5, -0.5)), 'select_linked', dict(delimit=set())),
    ("linked-two-cubes-face", 'two_cubes', 'FACE', lambda c: near(c, (1.5, 0, 0.5)), 'select_linked', dict(delimit=set())),
    ("region-to-loop-grid", 'grid', 'FACE', lambda c: abs(c.x) < 0.5 and abs(c.y) < 0.5, 'region_to_loop', {}),
    ("invert-cube-faces", 'cube_sub', 'FACE', lambda c: c.z > 0.99, 'select_all', dict(action='INVERT')),
]
out = {"blender": bpy.app.version_string, "note": "Object at origin, no transform: local == world. Topology is unchanged by every case; only select changes.", "cases": []}
for name, prim, mode, pick, op, kw in CASES:
    bm = fresh(prim); select(bm, mode, pick)
    before = snapshot(bm)
    assert any(before["select"].values()), name + ": empty selection"
    getattr(bpy.ops.mesh, op)(**kw)
    after = snapshot(bmesh.from_edit_mesh(bpy.context.object.data))
    assert after["verts"] == before["verts"] and after["faces"] == before["faces"], name + ": topology changed"
    out["cases"].append({"name": name, "selectMode": mode, "operator": "mesh." + op,
        "params": {k: (sorted(v) if isinstance(v, set) else v) for k, v in kw.items()}, "before": before, "afterSelect": after["select"]})
    print("CASE", name, {k: len(v) for k, v in before["select"].items()}, "->", {k: len(v) for k, v in after["select"].items()})
json.dump(out, open(os.path.join(os.path.dirname(__file__), "selection-ops-blender.json"), "w"), indent=1)
