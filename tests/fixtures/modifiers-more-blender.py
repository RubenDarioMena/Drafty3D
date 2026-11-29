# Blender 5.3 ground truth for additional modifiers (evaluated depsgraph mesh).
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/modifiers-more-blender.py
import bpy, json, os, math

def clear():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes): bpy.data.meshes.remove(m)

def mesh_data(me):
    data = {
        "verts": [[float(c) for c in v.co] for v in me.vertices],
        "faces": [list(p.vertices) for p in me.polygons],
        "edges": [list(e.vertices) for e in me.edges],
    }
    sharp = me.attributes.get('sharp_edge')
    if sharp:
        data['sharp_edges'] = [list(edge.vertices) for edge in me.edges if sharp.data[edge.index].value]
    return data

def from_data(name, verts, faces, edges=()):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, edges, faces)
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj

def base(kind):
    clear()
    if kind == 'sheet':
        return from_data('UnevenSheet', [
            (-1.2, -0.8, 0.10), (0.1, -0.9, -0.12), (1.4, -0.7, 0.26),
            (-1.0, 0.5, 0.32), (0.2, 0.4, 0.64), (1.2, 0.7, -0.18),
            (-0.8, 1.6, -0.22), (0.4, 1.5, 0.18), (1.5, 1.8, 0.52),
        ], [(0,1,4,3), (1,2,5,4), (3,4,7,6), (4,5,8,7)])
    if kind == 'wirequad':
        return from_data('UnevenWireQuad', [
            (-1.2, -0.8, 0.12), (1.1, -0.7, -0.16), (0.9, 1.0, 0.38), (-0.8, 0.7, 0.61),
        ], [(0,1,2,3)])
    if kind == 'closed':
        return from_data('UnevenClosed', [
            (-1.1,-0.8,-0.9), (1.3,-0.7,-1.0), (1.0,1.2,-0.8), (-0.8,0.9,-1.1),
            (-0.9,-1.0,1.2), (1.1,-0.8,0.8), (1.4,1.0,1.1), (-1.2,1.1,0.7),
        ], [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
    if kind == 'regular-cube':
        obj = base('closed')
        for v in obj.data.vertices:
            v.co = tuple(1 if c > 0 else -1 for c in v.co)
        obj.data.update()
        return obj
    if kind == 'collapse-tetra':
        return from_data('UnevenCollapseTetra', [
            (-1.1, -0.7, 0.12), (1.2, -0.6, -0.24), (0.82, 1.15, 0.31), (-0.48, 0.38, 1.72),
        ], [(0,2,1), (0,1,3), (1,2,3), (2,0,3)])
    if kind == 'sharp':
        obj = from_data('SharpWedge', [
            (-1.1,-0.8,0.0), (0.1,-0.8,0.0), (1.2,-0.8,0.1),
            (-1.0,0.4,0.0), (0.0,0.4,0.0), (1.1,0.4,0.8),
            (-0.8,1.5,0.2), (0.3,1.5,0.1), (1.3,1.5,1.0),
        ], [(0,1,4,3), (1,2,5,4), (3,4,7,6), (4,5,8,7)])
        # Mark the shared edge between the two right-hand faces sharp.
        edge_id = next(e.index for e in obj.data.edges if set(e.vertices) == {4,5})
        sharp = obj.data.attributes.new('sharp_edge', type='BOOLEAN', domain='EDGE')
        sharp.data[edge_id].value = True
        return obj
    if kind == 'unsubdiv':
        verts = []
        n = 2
        for y in range(n + 1):
            for x in range(n + 1):
                px, py = -1.4 + 0.7*x, -1.1 + 0.55*y
                z = 0.11*x*y + 0.07*((x + 2*y) % 3) + 0.03*x*x
                verts.append((px, py, z))
        faces = []
        for y in range(n):
            for x in range(n):
                a = y*(n+1)+x
                faces.append((a, a+1, a+n+2, a+n+1))
        return from_data('SubdividedUnevenGrid', verts, faces)
    if kind == 'collapse':
        obj = base('closed')
        obj.name = 'CollapseShape'
        return obj
    raise ValueError(kind)

CASES = [
    ('wireframe-quad-even-relative', 'wirequad', 'WIREFRAME', dict(thickness=0.17, offset=0.3, use_even_offset=True, use_relative_offset=True, use_boundary=True, use_replace=True, use_crease=False)),
    ('wireframe-sheet-even-relative', 'sheet', 'WIREFRAME', dict(thickness=0.17, offset=0.3, use_even_offset=True, use_relative_offset=True, use_boundary=True, use_replace=True, use_crease=False)),
    ('wireframe-sheet-keep-surface', 'sheet', 'WIREFRAME', dict(thickness=0.11, offset=-0.2, use_even_offset=False, use_relative_offset=False, use_boundary=False, use_replace=False, use_crease=False)),
    ('wireframe-closed-cube', 'closed', 'WIREFRAME', dict(thickness=0.09, offset=0.15, use_even_offset=True, use_relative_offset=False, use_boundary=False, use_replace=True, use_crease=False)),
    ('smooth-closed-limited-axes', 'closed', 'SMOOTH', dict(factor=0.42, iterations=2, use_x=True, use_y=False, use_z=True)),
    ('edge-split-angle-and-sharp', 'sharp', 'EDGE_SPLIT', dict(split_angle=0.38, use_edge_angle=True, use_edge_sharp=True)),
    ('edge-split-angle-only', 'sharp', 'EDGE_SPLIT', dict(split_angle=0.58, use_edge_angle=True, use_edge_sharp=False)),
    ('cast-sphere-axes', 'closed', 'CAST', dict(cast_type='SPHERE', factor=0.73, radius=0.0, size=0.0, use_x=True, use_y=False, use_z=True)),
    ('cast-cylinder', 'closed', 'CAST', dict(cast_type='CYLINDER', factor=0.61, radius=0.0, size=0.0, use_x=True, use_y=True, use_z=True)),
    ('cast-cuboid', 'closed', 'CAST', dict(cast_type='CUBOID', factor=0.54, radius=0.0, size=0.0, use_x=True, use_y=True, use_z=True)),
    ('decimate-dissolve-normal', 'sheet', 'DECIMATE', dict(decimate_type='DISSOLVE', angle_limit=0.34, delimit={'NORMAL'})),
    ('decimate-unsubdivide', 'unsubdiv', 'DECIMATE', dict(decimate_type='UNSUBDIV', iterations=1)),
    ('decimate-collapse-half', 'collapse', 'DECIMATE', dict(decimate_type='COLLAPSE', ratio=0.5, use_collapse_triangulate=False)),
    ('decimate-collapse-regular-half', 'regular-cube', 'DECIMATE', dict(decimate_type='COLLAPSE', ratio=0.5, use_collapse_triangulate=False)),
    # 5/6 entered to eight decimal places: Blender rounds the triangle target to 10.
    ('decimate-collapse-one-step', 'regular-cube', 'DECIMATE', dict(decimate_type='COLLAPSE', ratio=0.83333333, use_collapse_triangulate=True)),
    ('decimate-collapse-open-half', 'sheet', 'DECIMATE', dict(decimate_type='COLLAPSE', ratio=0.5, use_collapse_triangulate=False)),
    ('decimate-collapse-tetra-half', 'collapse-tetra', 'DECIMATE', dict(decimate_type='COLLAPSE', ratio=0.5, use_collapse_triangulate=False)),
]

out = {"blender": bpy.app.version_string,
       "note": "Identity transform. Inputs and outputs are local-space meshes; evaluated comes from the dependency graph. Unspecified modifier settings use Blender defaults.",
       "cases": []}
for name, kind, mtype, kw in CASES:
    obj = base(kind)
    before = mesh_data(obj.data)
    mod = obj.modifiers.new(name=mtype.title(), type=mtype)
    for key, value in kw.items(): setattr(mod, key, value)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    me = evaluated.to_mesh()
    settings = {key: sorted(value) if isinstance(value, set) else value for key, value in kw.items()}
    out['cases'].append({"name": name, "modifier": mtype, "settings": settings, "base": before, "evaluated": mesh_data(me)})
    print('CASE', name, len(before['verts']), '->', len(me.vertices), 'verts', len(me.polygons), 'faces')
    evaluated.to_mesh_clear()

with open(os.path.join(os.path.dirname(__file__), 'modifiers-more-blender.json'), 'w') as f:
    json.dump(out, f, indent=1, sort_keys=False)
