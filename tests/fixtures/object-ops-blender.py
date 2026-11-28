# Blender 5.3 ground truth for object operators: Join, Separate, Apply transform, Set Origin.
# Run: Blender --background --factory-startup --python tests/fixtures/object-ops-blender.py
import bpy, bmesh, json, os, math
from mathutils import Matrix

def obj_state(o):
    me = o.data
    return {"name": o.name, "location": [round(c, 6) for c in o.location],
            "rotation": [round(math.degrees(a), 5) for a in o.rotation_euler], "scale": [round(c, 6) for c in o.scale],
            "mesh": {"verts": [[round(c, 6) for c in v.co] for v in me.vertices],
                     "faces": [list(p.vertices) for p in me.polygons]}}

def scene_state():
    objs = sorted(bpy.context.scene.objects, key=lambda o: o.name)
    return {"objects": [obj_state(o) for o in objs],
            "active": bpy.context.view_layer.objects.active.name if bpy.context.view_layer.objects.active else None,
            "selected": sorted(o.name for o in bpy.context.selected_objects),
            "cursor": list(bpy.context.scene.cursor.location)}

def clear():
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes): bpy.data.meshes.remove(m)
    bpy.context.scene.cursor.location = (0, 0, 0)

def cube(name, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), offset=None):
    bpy.ops.mesh.primitive_cube_add(size=2, location=loc, rotation=[math.radians(a) for a in rot])
    o = bpy.context.object; o.name = o.data.name = name; o.scale = scale
    if offset: o.data.transform(Matrix.Translation(offset))
    return o

def select_only(*objs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]

def edit_select_faces(pick):
    bpy.ops.object.mode_set(mode='EDIT'); bm = bmesh.from_edit_mesh(bpy.context.object.data)
    bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT')
    for f in bm.faces: f.select_set(pick(f.calc_center_median()))
    bm.select_flush_mode(); bmesh.update_edit_mesh(bpy.context.object.data)

def setup_join():
    a = cube("Cube"); b = cube("Block", loc=(3, 0, 0), rot=(0, 0, 45), scale=(1, 2, 1)); select_only(a, b, active=a)
def setup_join_rotated_active():
    a = cube("Cube", loc=(0, 0, 1), rot=(30, 0, 0), scale=(2, 1, 1)); b = cube("Block", loc=(3, 0, 0)); select_only(a, b, active=a)
def setup_separate_selected():
    a = cube("Cube", loc=(1, 0, 0), rot=(0, 0, 30)); select_only(a); edit_select_faces(lambda c: c.z > 0.99)
def setup_separate_loose():
    setup_join(); bpy.ops.object.join(); edit_select_faces(lambda c: True)
def setup_apply():
    a = cube("Cube", loc=(1, 2, 3), rot=(30, 0, 60), scale=(2, 1, 0.5)); select_only(a)
def setup_origin():
    a = cube("Cube", loc=(1, 0, 0), scale=(1, 1, 2), offset=(2, 0, 1)); select_only(a)
    bpy.context.object.data.vertices[0].co.x -= 1  # make median and bounds centre differ
    bpy.context.scene.cursor.location = (1, 1, 0)

CASES = [
    ("join", setup_join, "object.join", {}),
    ("join-rotated-active", setup_join_rotated_active, "object.join", {}),
    ("separate-selected", setup_separate_selected, "mesh.separate", dict(type='SELECTED')),
    ("separate-loose", setup_separate_loose, "mesh.separate", dict(type='LOOSE')),
    ("apply-location", setup_apply, "object.transform_apply", dict(location=True, rotation=False, scale=False)),
    ("apply-rotation", setup_apply, "object.transform_apply", dict(location=False, rotation=True, scale=False)),
    ("apply-scale", setup_apply, "object.transform_apply", dict(location=False, rotation=False, scale=True)),
    ("apply-all", setup_apply, "object.transform_apply", dict(location=True, rotation=True, scale=True)),
    ("origin-to-geometry-median", setup_origin, "object.origin_set", dict(type='ORIGIN_GEOMETRY', center='MEDIAN')),
    ("origin-to-geometry-bounds", setup_origin, "object.origin_set", dict(type='ORIGIN_GEOMETRY', center='BOUNDS')),
    ("geometry-to-origin", setup_origin, "object.origin_set", dict(type='GEOMETRY_ORIGIN', center='MEDIAN')),
    ("origin-to-cursor", setup_origin, "object.origin_set", dict(type='ORIGIN_CURSOR')),
]
out = {"blender": bpy.app.version_string, "note": "rotation is XYZ Euler in degrees; mesh verts are local coordinates; objects sorted by name. For mesh.separate the 'before' is read after leaving Edit Mode with the face selection in 'beforeSelectedFaces'.", "cases": []}
for name, setup, op, kw in CASES:
    clear(); setup()
    sel = None
    if bpy.context.object.mode == 'EDIT':
        bpy.ops.object.mode_set(mode='OBJECT'); sel = [p.index for p in bpy.context.object.data.polygons if p.select]
    before = scene_state()
    if op == "mesh.separate": bpy.ops.object.mode_set(mode='EDIT')
    mod, fn = op.split("."); getattr(getattr(bpy.ops, mod), fn)(**kw)
    if bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    case = {"name": name, "operator": op, "params": kw, "before": before, "after": scene_state()}
    if sel is not None: case["beforeSelectedFaces"] = sel
    out["cases"].append(case)
    print("CASE", name, [o["name"] for o in case["after"]["objects"]])
json.dump(out, open(os.path.join(os.path.dirname(__file__), "object-ops-blender.json"), "w"), indent=1)
