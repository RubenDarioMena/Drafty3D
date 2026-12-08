# Blender 5.3 reference scene exported to OBJ and GLB, plus its state.
# Run: Blender --background --factory-startup --python tests/fixtures/io/io-blender.py
import bpy, json, os, math
here = os.path.dirname(__file__)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 1)); c = bpy.context.object; c.name = c.data.name = 'Crate'
c.rotation_euler = (0, 0, math.radians(30)); c.scale = (1, 2, 0.5)
bpy.ops.mesh.primitive_circle_add(vertices=6, radius=1, fill_type='NGON', location=(3, 0, 0)); h = bpy.context.object; h.name = h.data.name = 'Hex'
bpy.ops.mesh.primitive_cone_add(vertices=5, location=(-3, 1, 0.5), rotation=(math.radians(90), 0, 0)); k = bpy.context.object; k.name = k.data.name = 'Spike'
state = {"blender": bpy.app.version_string, "objects": []}
for o in sorted(bpy.context.scene.objects, key=lambda o: o.name):
    state["objects"].append({"name": o.name, "location": [round(v, 6) for v in o.location],
        "rotation": [round(math.degrees(a), 5) for a in o.rotation_euler], "scale": [round(v, 6) for v in o.scale],
        "mesh": {"verts": [[round(v, 6) for v in p.co] for p in o.data.vertices], "faces": [list(f.vertices) for f in o.data.polygons]},
        "worldVerts": [[round(v, 6) for v in (o.matrix_world @ p.co)] for p in o.data.vertices]})
json.dump(state, open(os.path.join(here, "scene.json"), "w"), indent=1)
bpy.ops.wm.obj_export(filepath=os.path.join(here, "scene.obj"), export_materials=False, export_normals=False, export_uv=False, forward_axis='NEGATIVE_Z', up_axis='Y')
bpy.ops.export_scene.gltf(filepath=os.path.join(here, "scene.glb"), export_format='GLB', export_materials='NONE', export_draco_mesh_compression_enable=False, export_normals=True, export_texcoords=False)
print("DONE", [o["name"] for o in state["objects"]])
