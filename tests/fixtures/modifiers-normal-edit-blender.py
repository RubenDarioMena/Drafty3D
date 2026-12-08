"""Generate with Blender --background --factory-startup --python <this file>."""
import json
from math import degrees
from pathlib import Path

import bpy


def transform(obj):
    return dict(location=list(obj.location), rotation=list(map(degrees, obj.rotation_euler)),
                scale=list(obj.scale))


def snapshot(mesh):
    attr = mesh.attributes.get("custom_normal")
    if attr:
        assert attr.data_type == "INT16_2D" and attr.domain == "CORNER"
    normals = [list(n.vector) for n in mesh.corner_normals]
    result = []
    for face in mesh.polygons:
        positions = [list(mesh.vertices[i].co) for i in face.vertices]
        center = [sum(axis) / len(positions) for axis in zip(*sorted(positions))]
        corners = [[point, normals[i], list(attr.data[i].value) if attr else None]
                   for point, i in zip(positions, face.loop_indices)]
        result.append(dict(center=center, corners=corners))
    return result


bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()
target = bpy.data.objects.new("Target", None)
bpy.context.collection.objects.link(target)
target.location = (2.25, -1.125, 1.75)
target.rotation_euler = (.3, -.2, .4)
target.scale = (.75, 1.25, 1.5)
fixture = dict(blender=bpy.app.version_string, target=transform(target), meshes={}, cases=[])


def register(name, obj):
    obj.location = (-.25, .5, -.75)
    obj.rotation_euler = (.125, -.25, .375)
    obj.scale = (1.25, .75, 1.5)
    group = obj.vertex_groups.new(name="Mask")
    weights = [None if i % 4 == 0 else (i % 4) / 3 for i in range(len(obj.data.vertices))]
    for i, weight in enumerate(weights):
        if weight is not None:
            group.add([i], weight, "REPLACE")
    me = obj.data
    fixture["meshes"][name] = dict(vertices=[list(v.co) for v in me.vertices],
                                   faces=[list(p.vertices) for p in me.polygons],
                                   smooth=[p.use_smooth for p in me.polygons],
                                   sharp=[list(e.vertices) for e in me.edges if e.use_edge_sharp],
                                   transform=transform(obj), weights=weights)
    return obj


def case(name, mesh, obj, previous=None, **settings):
    if previous:
        entry = next(c for c in fixture["cases"] if c["name"] == previous)
        prior = obj.modifiers.new("Prior normals", "NORMAL_EDIT")
        for key, value in entry["settings"].items():
            setattr(prior, key, target if key == "target" else value)
    mod = obj.modifiers.new("Normals", "NORMAL_EDIT")
    for key, value in settings.items():
        setattr(mod, key, target if key == "target" else value)
    bpy.context.view_layer.update()
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    fixture["cases"].append(dict(name=name, mesh=mesh, settings=settings, previous=previous,
                                 faces=snapshot(evaluated.data)))
    obj.modifiers.remove(mod)
    if previous:
        obj.modifiers.remove(prior)


bpy.ops.mesh.primitive_cube_add()
cube = register("cube", bpy.context.object)
directional = dict(mode="DIRECTIONAL", target="Target")
case("radial origin", "cube", cube)
case("radial offset", "cube", cube, offset=[.375, -.125, .25])
case("radial target", "cube", cube, target="Target")
case("directional target", "cube", cube, **directional)
case("parallel", "cube", cube, **directional, use_direction_parallel=True)
case("parallel offset", "cube", cube, **directional, use_direction_parallel=True, offset=[.375, -.125, .25])
case("keep winding", "cube", cube, **directional, no_polynors_fix=True)
for mode in ("COPY", "ADD", "SUB", "MUL"):
    case("mix " + mode, "cube", cube, **directional, mix_mode=mode, mix_factor=.625)
case("angle limit", "cube", cube, **directional, mix_factor=.625, mix_limit=.32)
case("group", "cube", cube, **directional, vertex_group="Mask")
case("inverted group", "cube", cube, **directional, vertex_group="Mask", invert_vertex_group=True)
case("mix existing custom normals", "cube", cube, previous="radial offset", **directional, mix_factor=.625)
case("directional without target", "cube", cube, mode="DIRECTIONAL")

bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5)
sphere = bpy.context.object
# The primitive operator can emit polygons in a different order on each run.
# Fix that order before evaluation: Blender uses it to choose smooth fan bases.
coords = [list(v.co) for v in sphere.data.vertices]
cycles = []
for poly in sphere.data.polygons:
    cycle = list(poly.vertices)
    start = cycle.index(min(cycle))
    cycles.append(cycle[start:] + cycle[:start])
sphere.data = bpy.data.meshes.new("Ordered UV sphere")
sphere.data.from_pydata(coords, [], sorted(cycles))
sphere.data.update()
for face in sphere.data.polygons:
    face.use_smooth = True
register("sphere", sphere)
case("sphere radial", "sphere", sphere)
case("sphere offset", "sphere", sphere, offset=[.375, -.125, .25])

bpy.ops.mesh.primitive_plane_add()
plane = bpy.context.object
bevel = plane.modifiers.new("Bevel corners", "BEVEL")
bevel.affect = "VERTICES"
bevel.width = .25
bevel.segments = 3
bpy.ops.object.modifier_apply(modifier=bevel.name)
register("beveled plane", plane)
case("plane directional", "beveled plane", plane, **directional)
case("plane parallel", "beveled plane", plane, **directional, use_direction_parallel=True)

Path(__file__).with_suffix(".json").write_text(json.dumps(fixture, allow_nan=False,
                                                          separators=(",", ":")) + "\n")
