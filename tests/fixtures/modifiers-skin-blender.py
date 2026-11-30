"""Run with Blender --background --factory-startup --python <this file>."""
import json
from pathlib import Path

import bpy


settings = dict(branch_smoothing=0.0, use_x_symmetry=False, use_y_symmetry=False,
                use_z_symmetry=False, use_smooth_shade=False)
cases = []


def case(name, vertices, edges=None, radii=None, root=0, **options):
    mesh = bpy.data.meshes.new(name)
    if edges is None:
        edges = [(i, i + 1) for i in range(len(vertices) - 1)]
    mesh.from_pydata(vertices, edges, [])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mod = obj.modifiers.new("Skin", "SKIN")
    for key, value in (settings | options).items():
        setattr(mod, key, value)
    skin = mesh.skin_vertices[0].data
    for i, value in enumerate(skin):
        value.radius = radii[i] if radii else (.25, .25)
        value.use_root = i == root
        value.use_loose = False
    bpy.context.view_layer.update()
    out = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    cases.append(dict(name=name, vertices=[list(v.co) for v in mesh.vertices],
                      edges=[list(e.vertices) for e in mesh.edges],
                      skin=[dict(radius=list(v.radius), use_root=v.use_root,
                                 use_loose=v.use_loose) for v in skin],
                      output=dict(vertices=[list(v.co) for v in out.vertices],
                                  edges=[list(e.vertices) for e in out.edges],
                                  faces=[list(p.vertices) for p in out.polygons])))
    if options:
        cases[-1]["settings"] = options
        cases[-1]["output"]["smooth"] = [p.use_smooth for p in out.polygons]
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)


case("straight", [(0, 0, 0), (1, 0, 0), (2, 0, 0)])
bent = [(0, 0, 0), (1, .5, .25), (1.25, 1.5, -.5), (2, 2, .75)]
radii = [(.25, .125), (.375, .25), (.2, .45), (.125, .375)]
case("bent", bent)
case("non-uniform radii", bent, radii=radii)
case("interior root", bent, radii=radii, root=1)
case("ignore radius y", bent, radii=[(x, x) for x, _ in radii])
case("vertical descending", [(0, 0, 1), (0, 0, -1)], radii=radii)
case("reversed edges and end root", bent, [(2, 1), (2, 3), (1, 0)], radii, root=3)
case("folded back", [(0, 0, 0), (1, 0, 0), (.125, 0, 0)])
case("isolated root", [(1, 2, 3)], radii=radii)
case("cycle", bent, [(0, 1), (1, 2), (2, 3), (3, 0)], radii)
branch = [(0, 0, 0), (0, 0, 1.5), (-1, .25, 2.25), (1, .125, 2.5)]
edges = [(0, 1), (1, 2), (1, 3)]
case("Y branch", branch, edges)
case("X branch", branch + [(.125, -1, 1.75)], edges + [(1, 4)])
case("small tree", branch + [(1.75, -.5, 3), (1.25, .75, 3.5)],
     edges + [(3, 4), (3, 5)])

case("smooth shaded branch", branch, edges, use_smooth_shade=True)
case("smoothed junction", branch, edges, branch_smoothing=.625)
case("X symmetry", branch, edges, use_x_symmetry=True)
case("Y symmetry", branch, edges, use_y_symmetry=True)
case("Z symmetry", [(x, y, z - 1.75) for x, y, z in branch], edges, use_z_symmetry=True)
case("elliptical branch frames", branch, edges, radii=radii)
case("branch rooted at opposite tip", branch, edges, radii=radii, root=2)

fixture = dict(blender=bpy.app.version_string, settings=settings, cases=cases)
Path(__file__).with_suffix(".json").write_text(json.dumps(fixture, indent=1) + "\n")
