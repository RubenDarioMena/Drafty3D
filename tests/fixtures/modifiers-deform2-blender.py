# Blender 5.3 ground truth for additional deform modifiers.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/modifiers-deform2-blender.py
import bpy, json, os


def clear():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)
    for lattice in list(bpy.data.lattices):
        bpy.data.lattices.remove(lattice)


def mesh_data(mesh, full_precision=False):
    mesh.calc_loop_triangles()
    return {
        'verts': [[float(c) if full_precision else round(float(c), 6) for c in vertex.co] for vertex in mesh.vertices],
        'faces': [list(poly.vertices) for poly in mesh.polygons],
        'edges': [list(edge.vertices) for edge in mesh.edges],
        'triangles': [list(triangle.vertices) for triangle in mesh.loop_triangles],
    }


def from_data(name, verts, faces=(), edges=()):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, edges, faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj


def closed_shape(name='UnevenClosed'):
    return from_data(name, [
        (-1.1, -0.8, -0.9), (1.3, -0.7, -1.0), (1.0, 1.2, -0.8), (-0.8, 0.9, -1.1),
        (-0.9, -1.0, 1.2), (1.1, -0.8, 0.8), (1.4, 1.0, 1.1), (-1.2, 1.1, 0.7),
    ], [(0,3,2,1), (4,5,6,7), (0,1,5,4), (1,2,6,5), (2,3,7,6), (3,0,4,7)])


def laplacian_tetra(open_base=False):
    faces = [(0,1,3), (1,2,3), (2,0,3)]
    if not open_base:
        faces = [(0,2,1)] + faces
    return from_data('LaplacianTetra', [
        (0, 0, 0), (1.7, 0.1, 0.2), (0.2, 1.2, -0.1), (-0.3, 0.4, 1.5),
    ], faces)


def shrink_base(inside=False):
    obj = from_data('ShrinkSource', [
        (-0.55, -0.35, 1.8), (0.05, -0.45, 1.8), (0.7, -0.25, 1.8),
        (-0.45, 0.1, 1.8), (0.05, 0.25, 1.8), (0.8, 0.35, 1.8),
        (-0.55, 0.65, 1.8), (0.2, 0.6, 1.8), (0.55, 0.75, 1.8),
    ], [(0,1,4,3), (1,2,5,4), (3,4,7,6), (4,5,8,7)])
    if inside:
        obj.data.vertices[4].co.z = 0.7
        obj.data.update()
    return obj


def shrink_target():
    verts = [
        (-1.1, -0.8, -0.9), (1.3, -0.7, -1.0), (1.0, 1.2, -0.8), (-0.8, 0.9, -1.1),
        (-0.9, -1.0, 1.0), (1.1, -0.8, 1.0), (1.4, 1.0, 1.0), (-1.2, 1.1, 1.0),
    ]
    quads = [(0,3,2,1), (4,5,6,7), (0,1,5,4), (1,2,6,5), (2,3,7,6), (3,0,4,7)]
    faces = [tri for quad in quads for tri in [(quad[0], quad[1], quad[2]), (quad[0], quad[2], quad[3])]]
    return from_data('UnevenTarget', verts, faces)


def make_lattice(name, dims, variant):
    data = bpy.data.lattices.new(name + 'Data')
    data.points_u, data.points_v, data.points_w = dims
    data.interpolation_type_u = variant
    data.interpolation_type_v = variant
    data.interpolation_type_w = variant
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.scale = (2.0, 2.0, 2.0)
    data_points = []
    nx, ny, nz = dims
    bounds = [(-0.5, 0.5) if count == 2 else (-1.0, 1.0) for count in dims]
    for k in range(nz):
        for j in range(ny):
            for i in range(nx):
                x = bounds[0][0] + (bounds[0][1] - bounds[0][0])*i/(nx-1)
                y = bounds[1][0] + (bounds[1][1] - bounds[1][0])*j/(ny-1)
                z = bounds[2][0] + (bounds[2][1] - bounds[2][0])*k/(nz-1)
                dx = 0.075*(j-0.7) + 0.025*k*i
                dy = -0.06*(i-0.4) + 0.02*j*k
                dz = 0.09*((i + 2*j + k) % 3 - 0.8) + 0.028*i*j
                if variant == 'KEY_BSPLINE':
                    dx *= 1.25
                    dz *= 0.8
                point = data.points[k*nx*ny + j*nx + i]
                point.co_deform = (x + dx, y + dy, z + dz)
                data_points.append([round(float(c), 6) for c in point.co_deform])
    return obj, {'dimensions': list(dims), 'points': data_points, 'interpolation': variant,
                 'bounds': [list(axis) for axis in bounds], 'scale': [2.0, 2.0, 2.0]}


CASES = [
    ('displace-normal', 'closed', 'DISPLACE', dict(direction='NORMAL', strength=0.37, mid_level=0.31, space='LOCAL')),
    ('displace-x', 'closed', 'DISPLACE', dict(direction='X', strength=-0.42, mid_level=0.28, space='LOCAL')),
    ('shrinkwrap-nearest-on-surface', 'shrink', 'SHRINKWRAP', dict(wrap_method='NEAREST_SURFACEPOINT', wrap_mode='ON_SURFACE', offset=0.12)),
    ('shrinkwrap-nearest-outside', 'shrink', 'SHRINKWRAP', dict(wrap_method='NEAREST_SURFACEPOINT', wrap_mode='OUTSIDE', offset=0.09)),
    ('shrinkwrap-nearest-above', 'shrink', 'SHRINKWRAP', dict(wrap_method='NEAREST_SURFACEPOINT', wrap_mode='ABOVE_SURFACE', offset=0.07)),
    ('shrinkwrap-nearest-vertex', 'shrink', 'SHRINKWRAP', dict(wrap_method='NEAREST_VERTEX', wrap_mode='ON_SURFACE', offset=0.0)),
    ('shrinkwrap-project', 'shrink', 'SHRINKWRAP', dict(wrap_method='PROJECT', wrap_mode='ON_SURFACE', offset=0.06, use_project_z=True, use_negative_direction=True, use_positive_direction=True, cull_face='OFF')),
    ('shrinkwrap-target-project', 'shrink', 'SHRINKWRAP', dict(wrap_method='TARGET_PROJECT', wrap_mode='ON_SURFACE', offset=0.08)),
    ('laplacian-smooth-preserve-normalized', 'closed', 'LAPLACIANSMOOTH', dict(iterations=3, lambda_factor=0.24, lambda_border=0.13, use_volume_preserve=True, use_normalized=True)),
    ('laplacian-smooth-sparse-tetra-normalized', 'tetra', 'LAPLACIANSMOOTH', dict(iterations=1, lambda_factor=0.2, lambda_border=0.1, use_volume_preserve=False, use_normalized=True)),
    ('laplacian-smooth-free-unnormalized', 'closed', 'LAPLACIANSMOOTH', dict(iterations=2, lambda_factor=0.19, lambda_border=0.08, use_volume_preserve=False, use_normalized=False)),
    ('laplacian-smooth-open-tetra-unnormalized', 'open-tetra', 'LAPLACIANSMOOTH', dict(iterations=2, lambda_factor=0.6, lambda_border=-0.15, use_volume_preserve=True, use_normalized=False, use_y=False)),
]
for dims in [(2, 2, 2), (3, 3, 3)]:
    for interpolation in ['KEY_LINEAR', 'KEY_BSPLINE']:
        CASES.append((f'lattice-{dims[0]}-{interpolation.lower().replace("_", "-")}', 'lattice', 'LATTICE',
                      {'strength': 0.82, 'lattice_dimensions': list(dims), 'interpolation': interpolation}))


out = {
    'blender': bpy.app.version_string,
    'note': 'Identity transforms. Inputs and outputs are local-space meshes; evaluated comes from the dependency graph.',
    'cases': [],
}
for name, kind, modifier_type, settings in CASES:
    clear()
    if kind == 'closed':
        obj = closed_shape()
        targets = []
    elif kind in ('tetra', 'open-tetra'):
        obj = laplacian_tetra(open_base=kind == 'open-tetra')
        targets = []
    elif kind == 'shrink':
        obj = shrink_base(inside=settings.get('wrap_mode') == 'OUTSIDE')
        target_obj = shrink_target()
        targets = [{'name': target_obj.name, 'mesh': mesh_data(target_obj.data)}]
        settings['target'] = target_obj.name
    else:
        obj = closed_shape('LatticeSource')
        lattice_obj, target_data = make_lattice('LatticeTarget', tuple(settings['lattice_dimensions']), settings['interpolation'])
        targets = [{'name': lattice_obj.name, 'lattice': target_data}]
        settings['object'] = lattice_obj.name

    full_precision = modifier_type == 'LAPLACIANSMOOTH'
    before = mesh_data(obj.data, full_precision)
    mod = obj.modifiers.new(name=modifier_type.title(), type=modifier_type)
    for key, value in settings.items():
        if key in ('lattice_dimensions', 'interpolation'):
            continue
        if modifier_type == 'SHRINKWRAP' and key == 'target':
            mod.target = bpy.data.objects[value]
        elif modifier_type == 'LATTICE' and key == 'object':
            mod.object = bpy.data.objects[value]
        else:
            setattr(mod, key, value)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    result_mesh = evaluated.to_mesh()
    stored_settings = {key: value for key, value in settings.items() if key != 'lattice_dimensions'}
    out['cases'].append({
        'name': name, 'modifier': modifier_type, 'settings': stored_settings,
        'base': before, 'evaluated': mesh_data(result_mesh, full_precision), 'targets': targets,
    })
    print('CASE', name, len(before['verts']), '->', len(result_mesh.vertices), 'verts', len(result_mesh.polygons), 'faces')
    evaluated.to_mesh_clear()

with open(os.path.join(os.path.dirname(__file__), 'modifiers-deform2-blender.json'), 'w') as file:
    json.dump(out, file, indent=1, sort_keys=False)
    file.write('\n')
