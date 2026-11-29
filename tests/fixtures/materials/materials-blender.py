# Blender 5.3 reference: Principled BSDF materials exported to glTF, and how Blender reads them back.
# Run: Blender --background --factory-startup --python tests/fixtures/materials/materials-blender.py
import bpy, json, os
here = os.path.dirname(__file__)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
# a tiny 4x4 checker texture
img = bpy.data.images.new("Checker", 4, 4, alpha=True)
img.pixels = [c for i in range(16) for c in ((1, 1, 1, 1) if (i // 4 + i % 4) % 2 else (0.1, 0.2, 0.8, 1))]
img.filepath_raw = os.path.join(here, "checker.png"); img.file_format = 'PNG'; img.save()

def principled(mat):
    return next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
SPECS = [
    ("Paint", dict(base=(0.8, 0.1, 0.1, 1), metallic=0.0, roughness=0.35)),
    ("Steel", dict(base=(0.6, 0.6, 0.65, 1), metallic=1.0, roughness=0.2)),
    ("Glow", dict(base=(0.05, 0.05, 0.05, 1), metallic=0.0, roughness=0.9, emission=(1.0, 0.5, 0.0), strength=2.0)),
    ("Glass", dict(base=(0.9, 0.95, 1.0, 1), metallic=0.0, roughness=0.05, alpha=0.4)),
    ("Checker", dict(texture=True, metallic=0.0, roughness=0.6)),
]
def read(mat):
    p = principled(mat); i = p.inputs
    linked = i["Base Color"].is_linked
    return {"name": mat.name, "baseColor": None if linked else [round(c, 5) for c in i["Base Color"].default_value],
            "baseColorTexture": linked, "metallic": round(i["Metallic"].default_value, 5), "roughness": round(i["Roughness"].default_value, 5),
            "emission": [round(c, 5) for c in i["Emission Color"].default_value][:3], "emissionStrength": round(i["Emission Strength"].default_value, 5),
            "alpha": round(i["Alpha"].default_value, 5)}
for k, (name, s) in enumerate(SPECS):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(2 * k, 0, 0)); o = bpy.context.object; o.name = name
    m = bpy.data.materials.new(name); m.use_nodes = True; p = principled(m)
    if s.get("texture"):
        t = m.node_tree.nodes.new("ShaderNodeTexImage"); t.image = img; t.interpolation = 'Closest'
        m.node_tree.links.new(t.outputs["Color"], p.inputs["Base Color"])
    else: p.inputs["Base Color"].default_value = s["base"]
    p.inputs["Metallic"].default_value = s["metallic"]; p.inputs["Roughness"].default_value = s["roughness"]
    if "emission" in s: p.inputs["Emission Color"].default_value = (*s["emission"], 1); p.inputs["Emission Strength"].default_value = s["strength"]
    if "alpha" in s: p.inputs["Alpha"].default_value = s["alpha"]; m.surface_render_method = 'BLENDED'
    o.data.materials.append(m)
authored = [read(m) for m in sorted(bpy.data.materials, key=lambda m: m.name) if m.node_tree]
bpy.ops.export_scene.gltf(filepath=os.path.join(here, "materials.glb"), export_format='GLB', export_draco_mesh_compression_enable=False)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
for m in list(bpy.data.materials): bpy.data.materials.remove(m)
bpy.ops.import_scene.gltf(filepath=os.path.join(here, "materials.glb"))
roundtrip = [read(m) for m in sorted(bpy.data.materials, key=lambda m: m.name) if m.node_tree and any(n.type == 'BSDF_PRINCIPLED' for n in m.node_tree.nodes)]
json.dump({"blender": bpy.app.version_string, "authored": authored, "afterGltfRoundTrip": roundtrip}, open(os.path.join(here, "materials.json"), "w"), indent=1)
print("DONE", len(authored), len(roundtrip))
