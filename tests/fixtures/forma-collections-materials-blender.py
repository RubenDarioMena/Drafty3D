# Blender 5.3 reference for Forma collection membership and material-slot behavior.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/forma-collections-materials-blender.py
import bpy
import bmesh
import json
import os

here = os.path.dirname(__file__)

def memberships(obj):
    return sorted(collection.name for collection in obj.users_collection)

def layer_for(parent, collection):
    for layer in parent.children:
        if layer.collection == collection:
            return layer
        found = layer_for(layer, collection)
        if found:
            return found
    return None

def collection_parent(parent, target):
    for child in parent.children:
        if child == target:
            return parent.name
        found = collection_parent(child, target)
        if found:
            return found
    return None

# Collection creation links the selection while keeping its existing membership.
for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
root = bpy.context.scene.collection
root_collection = bpy.data.collections['Collection']
cube_mesh = bpy.data.meshes.new('FixtureMesh')
cube_mesh.from_pydata([(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
                       (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)], [],
                      [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
                       (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])
obj = bpy.data.objects.new('FixtureCube', cube_mesh)
root_collection.objects.link(obj)
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
bpy.ops.collection.create(name='Created')
after_create = memberships(obj)

# Collection membership: link, move, link again, unlink an object from a
# collection, then unlink a collection while preserving its child.
for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj, do_unlink=True)
bpy.data.collections.remove(bpy.data.collections['Created'], do_unlink=True)
cube_mesh = bpy.data.meshes.new('FixtureMesh')
cube_mesh.from_pydata([(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
                       (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)], [],
                      [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
                       (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])
obj = bpy.data.objects.new('FixtureCube', cube_mesh)
root_collection.objects.link(obj)
a = bpy.data.collections.new('Assembly')
root.children.link(a)
b = bpy.data.collections.new('Nested')
a.children.link(b)
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
bpy.ops.object.link_to_collection(collection_uid=a.session_uid)
after_link = memberships(obj)
bpy.ops.object.move_to_collection(collection_uid=b.session_uid)
after_move = memberships(obj)
bpy.ops.object.link_to_collection(collection_uid=a.session_uid)
after_relink = memberships(obj)
bpy.context.view_layer.active_layer_collection = layer_for(bpy.context.view_layer.layer_collection, a)
bpy.ops.collection.objects_remove_active()
after_object_unlink = memberships(obj)
bpy.context.view_layer.active_layer_collection = layer_for(bpy.context.view_layer.layer_collection, a)
bpy.ops.object.collection_unlink()
after_collection_unlink = {
    'memberships': memberships(obj),
    'collections': sorted(collection.name for collection in bpy.data.collections),
    'nested_parent': collection_parent(root, b),
}

# Material operations on a cube with three named slots and deliberately mixed indices.
for collection in list(bpy.data.collections):
    if collection != root_collection and collection.name in {'Assembly', 'Nested'}:
        bpy.data.collections.remove(collection)
for obj_to_remove in list(bpy.data.objects):
    bpy.data.objects.remove(obj_to_remove, do_unlink=True)
bpy.ops.mesh.primitive_cube_add(size=1)
obj = bpy.context.object
obj.name = 'MaterialCube'
obj.data.name = 'MaterialMesh'
for name in ('MatA', 'MatB', 'MatC'):
    material = bpy.data.materials.new(name)
    obj.data.materials.append(material)
for polygon, index in zip(obj.data.polygons, (0, 1, 2, 1, 0, 2)):
    polygon.material_index = index
obj.active_material_index = 2
bpy.ops.object.material_slot_move(direction='UP')
after_move_slots = {
    'names': [slot.material.name if slot.material else None for slot in obj.material_slots],
    'active': obj.active_material_index,
    'material_indices': [polygon.material_index for polygon in obj.data.polygons],
}
obj.active_material_index = 1
bpy.ops.object.material_slot_remove()
after_remove_slot = {
    'names': [slot.material.name if slot.material else None for slot in obj.material_slots],
    'active': obj.active_material_index,
    'material_indices': [polygon.material_index for polygon in obj.data.polygons],
}
bpy.ops.object.mode_set(mode='EDIT')
bpy.context.tool_settings.mesh_select_mode = (False, False, True)
bpy.ops.mesh.select_all(action='DESELECT')
bm = bmesh.from_edit_mesh(obj.data)
for face in bm.faces:
    face.select_set(face.index in (0, 2))
bmesh.update_edit_mesh(obj.data)
bpy.ops.object.material_slot_assign()
bm = bmesh.from_edit_mesh(obj.data)
after_assign = [face.material_index for face in sorted(bm.faces, key=lambda face: face.index)]
for face in bm.faces:
    face.select_set(face.index == 5)
bmesh.update_edit_mesh(obj.data)
bpy.ops.object.material_slot_select()
bm = bmesh.from_edit_mesh(obj.data)
after_slot_select = sorted(face.index for face in bm.faces if face.select)
bpy.ops.object.material_slot_deselect()
bm = bmesh.from_edit_mesh(obj.data)
after_slot_deselect = sorted(face.index for face in bm.faces if face.select)

result = {
    'blender': bpy.app.version_string,
    'collections': {
        'after_create': after_create,
        'after_link': after_link,
        'after_move': after_move,
        'after_relink': after_relink,
        'after_object_unlink': after_object_unlink,
        'after_collection_unlink': after_collection_unlink,
    },
    'materials': {
        'after_move_slots': after_move_slots,
        'after_remove_slot': after_remove_slot,
        'after_assign': after_assign,
        'after_slot_select': after_slot_select,
        'after_slot_deselect': after_slot_deselect,
    },
}
with open(os.path.join(here, 'forma-collections-materials-blender.json'), 'w', encoding='utf-8') as output:
    json.dump(result, output, indent=2, sort_keys=True, allow_nan=False)
    output.write('\n')
print('Wrote forma-collections-materials-blender.json')
