"""Records the Level 5 examples (materials, lights, the camera, the render) in the full Blender app.
Run through `npm run learn:examples -- --only=render`, not directly.

build-examples.mjs starts one Blender per lesson (LEARN_RENDER_ONLY=<lesson>). LEARN_RENDER_ONLY=ui
writes the menus, shading buttons and Material Preview lighting first; LEARN_RENDER_ONLY=window then
renders once to read the Render window's Image menu from a real one. Every lesson checks its steps
against both. Colours are given as Blender's colour picker shows them: Hue, Saturation, Value.
"""
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

import bmesh  # noqa: E402
import bpy  # noqa: E402

import render as R  # noqa: E402
from render import RenderLesson, run  # noqa: E402
from sculpt import mode_set, override  # noqa: E402

OUT = sys.argv[sys.argv.index('--') + 1]
UI_FILE = os.path.join(OUT, 'render-ui.json')
HSV = 0.05  # the colour picker's H, S, V fields move in steps of 0.05 in the lessons


def lesson(example, mode, title, text, camera, variant_of=None):
    with open(UI_FILE) as handle:
        ui = json.load(handle)
    return RenderLesson(module='render', example=example, mode=mode, title=title, text=text, camera=camera, ui=ui,
                        out_dir=os.path.join(OUT, 'render', example), variant_of=variant_of)


# ---------------------------------------------------------------- the lesson's starting file

def studio():
    """What every Level 5 file starts with: Blender's default grey world and a 960 × 540 image."""
    scene = bpy.context.scene
    world = bpy.data.worlds.new('World')
    world.use_nodes = True
    node = R.background(world)
    node.inputs['Color'].default_value = (0.050876, 0.050876, 0.050876, 1)
    scene.world = world
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 960, 540, 100
    scene.cycles.samples = 256
    scene.cycles.device = 'CPU'


def add(kind, name, location=(0, 0, 0), scale=None, smooth=False, **props):
    with override():
        getattr(bpy.ops.mesh, f'primitive_{kind}_add')(location=location, **props)
    obj = bpy.context.view_layer.objects.active
    obj.name = obj.data.name = name
    if scale:
        obj.scale = scale
    if smooth:
        with override(active_object=obj, object=obj, selected_editable_objects=[obj]):
            bpy.ops.object.shade_smooth()
    return obj


def join(name, *parts):
    """Several primitives as one object (a mug and its handle): one material slot list for all of it."""
    select_only(parts[0])
    for part in parts[1:]:
        part.select_set(True)
    with override(active_object=parts[0], object=parts[0], selected_editable_objects=list(parts)):
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = obj.data.name = name
    return obj


def material(name, hsv, roughness=0.5, metallic=0.0):
    made = bpy.data.materials.new(name)
    made.use_nodes = True
    node = R.principled(made)
    node.inputs['Base Color'].default_value = R.P.color_from_hsv(*hsv) + [1.0]
    node.inputs['Roughness'].default_value = roughness
    node.inputs['Metallic'].default_value = metallic
    return made


def paint(obj, made):
    obj.data.materials.append(made)


def light(kind, name, location, rotation=(0, 0, 0), energy=None):
    data = bpy.data.lights.new(name, kind)
    if energy is not None:
        data.energy = energy
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = [math.radians(a) for a in rotation]
    return obj


def camera(name, location, rotation, lens=50):
    data = bpy.data.cameras.new(name)
    data.lens = lens
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = [math.radians(a) for a in rotation]
    bpy.context.scene.camera = obj
    return obj


def select_only(obj=None):
    for other in bpy.context.scene.objects:
        other.select_set(False)
    if obj:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def select_faces(obj, test):
    """Selects (in the mesh data) the faces whose world centre passes `test`: Edit Mode opens with them selected."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    world = obj.matrix_world
    for element in (*bm.verts, *bm.edges, *bm.faces):
        element.select = False
    for face in bm.faces:
        if test(world @ face.calc_center_median()):
            face.select_set(True)
    bm.select_mode = {'VERT'}
    bm.select_flush_mode()
    bm.to_mesh(obj.data)
    bm.free()
    bpy.context.tool_settings.mesh_select_mode = (True, False, False)


def floor(size=12, hsv=None):
    ground = add('plane', 'Floor', size=size)
    if hsv:
        paint(ground, material('Floor', hsv, roughness=0.8))
    return ground


# ---------------------------------------------------------------- 5.1 First material

BALL_VIEW = {'position': [5.5, -7.5, 4.2], 'target': [0, 0, 0.9], 'fov': 32}


def first_material():
    les = lesson('first-material', 'watch', 'First material',
                 'A material decides what a surface looks like: its colour, how shiny it is. '
                 'This ball has none yet, so it is plain grey.', BALL_VIEW)
    studio()
    floor()
    select_only(add('uv_sphere', 'Ball', location=(0, 0, 1), radius=1, segments=32, ring_count=16, smooth=True))
    yield from les.begin()
    yield from les.shading('MATERIAL', text='Switch the 3D Viewport to Material Preview, the third shading button in the header. '
                                            'It shows materials under soft studio light.')
    yield from les.tab('MATERIAL', text='Open the Material tab of the Properties editor.')
    yield from les.prop_operator('op.material.new', text='Click New. Blender makes a material called Material, '
                                                         'with a Principled BSDF surface.')
    yield from les.prop('bsdfprincipled.base_color', [0.0, 0.8, 0.9], step=HSV,
                        text='Set Base Color to red: Hue 0, Saturation 0.8, Value 0.9.')
    yield from les.prop('bsdfprincipled.roughness', 0.2, step=0.1,
                        text='Lower Roughness to 0.2. A smoother surface shows sharper reflections.')
    les.finish(text='One object, one material: Base Color sets its colour, Roughness how shiny it is.')


def toy_block():
    les = lesson('toy-block', 'your-turn', 'Your turn: toy block', 'Give the block a material of its own: orange and matte.',
                 BALL_VIEW, variant_of='first-material')
    studio()
    floor()
    block = add('cube', 'Block', location=(0, 0, 0.75), size=1.5)
    block.rotation_euler.z = math.radians(30)
    select_only(block)
    yield from les.begin()
    yield from les.shading('MATERIAL', text='Show materials in the 3D Viewport.',
                           help='Material Preview is the third of the four shading buttons in the header.')
    yield from les.tab('MATERIAL', text='Open the Material tab.', help='The Material tab is the last tab of the Properties editor.')
    yield from les.prop_operator('op.material.new', text='Make a new material.', help='Click New in the Material tab.')
    yield from les.prop('bsdfprincipled.base_color', [0.1, 0.85, 0.95], step=HSV,
                        text='Make it orange: Hue 0.1, Saturation 0.85, Value 0.95.',
                        help='Open Base Color and set H 0.1, S 0.85, V 0.95.')
    yield from les.prop('bsdfprincipled.roughness', 0.8, step=0.1, text='Make it matte: Roughness 0.8.',
                        help='Raise Roughness from 0.5 to 0.8.')
    les.finish(text='Your block has its own material.')


# ---------------------------------------------------------------- 5.2 Several materials

BOX_VIEW = {'position': [5.6, -6.8, 5.0], 'target': [0, 0, 0.9], 'fov': 32}


def gift_box():
    les = lesson('two-materials', 'watch', 'Two materials, one object',
                 'An object can carry several materials, one per slot, and each face shows one of them. '
                 'The top of this box is already selected in Edit Mode, ready for its own colour.', BOX_VIEW)
    studio()
    floor()
    box = add('cube', 'Gift', location=(0, 0, 1), size=2)
    select_faces(box, lambda c: c.z > 1.9)
    select_only(box)
    yield from les.begin()
    yield from les.shading('MATERIAL', text='Switch to Material Preview to see materials.')
    yield from les.tab('MATERIAL', text='Open the Material tab.')
    yield from les.prop_operator('op.material.new', text='Click New: the whole box gets the first material.')
    yield from les.prop('bsdfprincipled.base_color', [0.95, 0.75, 0.85], step=HSV,
                        text='Make it a raspberry red: Hue 0.95, Saturation 0.75, Value 0.85.')
    yield from les.prop_operator('op.object.material_slot_add', text='Click + beside the slot list to add a second, empty slot.')
    yield from les.prop_operator('op.material.new', text='Click New again: the second slot gets its own material, Material.001.')
    yield from les.prop('bsdfprincipled.base_color', [0.15, 0.75, 0.95], step=HSV,
                        text='Make this one gold: Hue 0.15, Saturation 0.75, Value 0.95.')
    les.set_mode('EDIT', text='Switch to Edit Mode. The top face is selected.')
    yield from les.prop_operator('op.object.material_slot_assign',
                                 text='Click Assign: the selected faces take the material of the active slot.')
    les.set_mode('OBJECT', text='Back to Object Mode: a red box with a gold lid.')
    les.finish(text='Slots hold materials; Assign decides which faces show which.')


def paint_can():
    les = lesson('paint-can', 'your-turn', 'Your turn: paint can', 'A blue can with a green lid. The lid is already selected.',
                 BOX_VIEW, variant_of='two-materials')
    studio()
    floor()
    can = add('cylinder', 'Can', location=(0, 0, 0.9), radius=0.9, depth=1.8, vertices=24)
    select_faces(can, lambda c: c.z > 1.75)
    select_only(can)
    yield from les.begin()
    yield from les.shading('MATERIAL', text='Show materials.', help='Click Material Preview in the 3D Viewport header.')
    yield from les.tab('MATERIAL', text='Open the Material tab.', help='The Material tab is the last tab of the Properties editor.')
    yield from les.prop_operator('op.material.new', text='Give the can a material.', help='Click New.')
    yield from les.prop('bsdfprincipled.base_color', [0.6, 0.7, 0.8], step=HSV, text='Make it blue: H 0.6, S 0.7, V 0.8.',
                        help='Set Base Color to H 0.6, S 0.7, V 0.8.')
    yield from les.prop_operator('op.object.material_slot_add', text='Add a second slot.', help='Click + beside the slot list.')
    yield from les.prop_operator('op.material.new', text='Give the new slot a material.', help='Click New.')
    yield from les.prop('bsdfprincipled.base_color', [0.35, 0.6, 0.85], step=HSV, text='Make it green: H 0.35, S 0.6, V 0.85.',
                        help='Set Base Color to H 0.35, S 0.6, V 0.85.')
    les.set_mode('EDIT', text='Go to Edit Mode.', help='Pick Edit Mode in the mode menu, or press Tab.')
    yield from les.prop_operator('op.object.material_slot_assign', text='Put the green material on the lid.',
                                 help='With the second slot active, click Assign.')
    les.set_mode('OBJECT', text='Back to Object Mode.', help='Pick Object Mode in the mode menu, or press Tab.')
    les.finish(text='Blue can, green lid.')


# ---------------------------------------------------------------- 5.3 Lights

STATUE_VIEW = {'position': [4.8, -8.0, 3.6], 'target': [0, 0, 1.0], 'fov': 30}


def statue(name, make):
    studio()
    floor(hsv=(0.0, 0.0, 0.6))
    obj = make()
    obj.name = obj.data.name = name
    paint(obj, material('Clay', (0.08, 0.3, 0.8), roughness=0.5))
    select_only(obj)
    return obj


def lights():
    les = lesson('lights', 'watch', 'Lights',
                 'Rendered view lights the scene with its own lights, like the final image. '
                 'This statue has a material but no lights yet.', STATUE_VIEW)
    statue('Statue', lambda: add('monkey', 'Statue', location=(0, 0, 1), smooth=True))
    yield from les.begin()
    yield from les.shading('RENDERED', text='Switch to Rendered, the last shading button. With no lights only the dim grey world lights it.')
    yield from les.menu(['Add', 'Light', 'Point'], 'object.light_add',
                        text='Add ▸ Light ▸ Point. A point light shines in every direction, like a bare bulb.')
    les.redo_value('location.y', -2.5, step=0.5, text='It starts inside the statue. In Adjust Last Operation set Location Y to −2.5 m.')
    les.redo_value('location.z', 3.0, step=0.5, text='Set Location Z to 3 m: the light now shines from the front and above.')
    yield from les.tab('DATA', text='Open the light\'s own tab in the Properties editor, the green bulb.')
    yield from les.prop('light.energy', 600, step=100, text='Lower Power to 600 W.')
    yield from les.prop('light.color', [0.1, 0.4, 1.0], step=HSV, text='Make it warm: Hue 0.1, Saturation 0.4, Value 1.')
    yield from les.menu(['Add', 'Light', 'Sun'], 'object.light_add',
                        text='Add ▸ Light ▸ Sun. A sun lights everything from one direction, wherever it is.')
    les.redo_value('rotation.x', -50, step=10, text='Set Rotation X to −50°: the sun shines from behind, outlining the statue.')
    yield from les.prop('light.energy', 3.0, step=0.5, text='Raise its Strength to 3.')
    les.finish(text='A warm key light in front, a sun behind: two lights already shape an object.')


def vase_lights():
    les = lesson('vase-lights', 'your-turn', 'Your turn: light a vase', 'Light this vase with a cool point light and a sun.',
                 STATUE_VIEW, variant_of='lights')
    statue('Vase', lambda: add('uv_sphere', 'Vase', location=(0, 0, 1.2), scale=(0.8, 0.8, 1.2), segments=32, ring_count=16, smooth=True))
    yield from les.begin()
    yield from les.shading('RENDERED', text='Look at the scene with its own lights.', help='Click Rendered, the last shading button.')
    yield from les.menu(['Add', 'Light', 'Point'], 'object.light_add', text='Add a point light.', help='Add ▸ Light ▸ Point.')
    les.redo_value('location.y', -3.0, step=0.5, text='Move it to Location Y −3 m.', help='In Adjust Last Operation, set Location Y to −3 m.')
    les.redo_value('location.z', 2.5, step=0.5, text='Raise it to Location Z 2.5 m.', help='Set Location Z to 2.5 m.')
    yield from les.tab('DATA', text='Open the light\'s tab.', help='The green bulb tab in the Properties editor.')
    yield from les.prop('light.energy', 800, step=100, text='Set Power to 800 W.', help='Lower Power from 1000 W to 800 W.')
    yield from les.prop('light.color', [0.6, 0.3, 1.0], step=HSV, text='Make it cool blue: H 0.6, S 0.3, V 1.',
                        help='Set Color to H 0.6, S 0.3, V 1.')
    yield from les.menu(['Add', 'Light', 'Sun'], 'object.light_add', text='Add a sun.', help='Add ▸ Light ▸ Sun.')
    les.redo_value('rotation.x', -40, step=10, text='Tilt it: Rotation X −40°.', help='In Adjust Last Operation, set Rotation X to −40°.')
    yield from les.prop('light.energy', 2.0, step=0.5, text='Set its Strength to 2.', help='Raise Strength from 1 to 2.')
    les.finish(text='Your vase is lit.')


# ---------------------------------------------------------------- 5.4 Camera

WIDE_VIEW = {'position': [9.0, -11.0, 7.0], 'target': [0, -1.5, 1.0], 'fov': 36}


def mushroom():
    studio()
    floor(hsv=(0.3, 0.3, 0.5))
    stem = add('cylinder', 'Stem', location=(0, 0, 0.6), radius=0.35, depth=1.2, vertices=24, smooth=True)
    paint(stem, material('Stem', (0.12, 0.15, 0.95)))
    cap = add('uv_sphere', 'Cap', location=(0, 0, 1.25), scale=(1, 1, 0.55), radius=1.1, segments=32, ring_count=16, smooth=True)
    paint(cap, material('Cap', (0.0, 0.85, 0.8), roughness=0.4))
    light('SUN', 'Sun', (3, -3, 6), rotation=(40, 0, 30), energy=3)
    select_only(None)


def frame_shot():
    les = lesson('camera', 'watch', 'The camera',
                 'The camera decides what the final image shows. Add one, aim it, then look through it.', WIDE_VIEW)
    mushroom()
    yield from les.begin()
    yield from les.menu(['Add', 'Camera'], 'object.camera_add', text='Add ▸ Camera. It appears at the 3D cursor, looking straight down.')
    les.redo_value('location.y', -6.0, step=0.5, text='Set Location Y to −6 m to move it in front of the mushroom.')
    les.redo_value('location.z', 1.5, step=0.5, text='Set Location Z to 1.5 m, about the height of the cap.')
    les.redo_value('rotation.x', 80, step=5, text='Set Rotation X to 80°: the camera tips up to look forward.')
    yield from les.menu(['View', 'Cameras', 'Set Active Object as Camera'], 'view3d.object_as_camera',
                        text='View ▸ Cameras ▸ Set Active Object as Camera: it becomes the scene camera and you look through it.')
    yield from les.tab('DATA', text='Open the camera\'s own tab in the Properties editor.')
    yield from les.prop('camera.lens', 35, step=5, text='Set Focal Length to 35 mm: a wider lens fits more in the frame.')
    les.finish(text='The frame shows what will be rendered: aim the camera, then adjust its lens.')


def robot_shot():
    les = lesson('robot-shot', 'your-turn', 'Your turn: frame a robot', 'Set up a camera for this robot.', WIDE_VIEW,
                 variant_of='camera')
    studio()
    floor(hsv=(0.6, 0.15, 0.5))
    body = add('cube', 'Body', location=(0, 0, 1.0), scale=(0.7, 0.5, 0.9))
    paint(body, material('Metal', (0.58, 0.15, 0.8), roughness=0.3, metallic=1.0))
    head = add('uv_sphere', 'Head', location=(0, 0, 2.3), radius=0.5, segments=32, ring_count=16, smooth=True)
    paint(head, material('Paint', (0.55, 0.7, 0.9), roughness=0.4))
    light('SUN', 'Sun', (3, -3, 6), rotation=(40, 0, 30), energy=3)
    select_only(None)
    yield from les.begin()
    yield from les.menu(['Add', 'Camera'], 'object.camera_add', text='Add a camera.', help='Add ▸ Camera.')
    les.redo_value('location.y', -7.0, step=0.5, text='Move it to Location Y −7 m.', help='In Adjust Last Operation, set Location Y to −7 m.')
    les.redo_value('location.z', 2.0, step=0.5, text='Raise it to Location Z 2 m.', help='Set Location Z to 2 m.')
    les.redo_value('rotation.x', 85, step=5, text='Tip it up: Rotation X 85°.', help='Set Rotation X to 85°.')
    yield from les.menu(['View', 'Cameras', 'Set Active Object as Camera'], 'view3d.object_as_camera',
                        text='Make it the scene camera and look through it.', help='View ▸ Cameras ▸ Set Active Object as Camera.')
    yield from les.tab('DATA', text='Open the camera\'s tab.', help='The green camera tab in the Properties editor.')
    yield from les.prop('camera.lens', 70, step=5, text='Zoom in: Focal Length 70 mm.', help='Raise Focal Length from 50 mm to 70 mm.')
    les.finish(text='The robot is framed.')


# ---------------------------------------------------------------- 5.5 The final image

FRONT_VIEW = {'position': [6.5, -8.5, 4.5], 'target': [0, 0, 1.2], 'fov': 34}


def snowman():
    studio()
    floor(hsv=(0.58, 0.1, 0.9))
    white = material('Snow', (0.6, 0.05, 0.95), roughness=0.7)
    for name, z, radius in (('Base', 0.8, 0.8), ('Middle', 2.0, 0.6), ('Head', 2.9, 0.42)):
        paint(add('uv_sphere', name, location=(0, 0, z), radius=radius, segments=32, ring_count=16, smooth=True), white)
    nose = add('cone', 'Nose', location=(0, -0.55, 2.9), rotation=(math.radians(90), 0, 0), radius1=0.08, depth=0.35, vertices=16)
    paint(nose, material('Carrot', (0.07, 0.9, 0.95)))
    light('SUN', 'Sun', (3, -3, 6), rotation=(45, 0, 35), energy=3)
    camera('Camera', (0, -9, 2.0), (88, 0, 0), lens=35)
    select_only(None)


def render_image():
    les = lesson('render-image', 'watch', 'The final image',
                 'Rendering turns the scene, seen through its camera, into a finished image. '
                 'Pick a render engine, render, then save the picture.', FRONT_VIEW)
    snowman()
    yield from les.begin()
    yield from les.tab('RENDER', text='Open the Render tab of the Properties editor.')
    yield from les.prop('render.engine', 'CYCLES', text='Set Render Engine to Cycles. It traces light bouncing around, '
                                                        'like in real life: slower than EEVEE, more realistic.')
    yield from les.prop('cycles.samples', 64, step=64, text='Set Max Samples to 64: fewer samples render faster, '
                                                            'and the denoiser cleans up the grain.')
    yield from les.menu(['Render', 'Render Image'], 'render.render',
                        text='Render ▸ Render Image. Blender opens the Render window and draws the image.')
    yield from les.menu(['Image', 'Save As...'], 'image.save_as', text='In the Render window, Image ▸ Save As.')
    yield from les.file_save('snowman.png', text='Name the file snowman.png and click Save As Image.')
    les.finish(text='Engine, samples, Render Image, Save As: that is how every still image leaves Blender.')


def lighthouse_render():
    les = lesson('lighthouse-render', 'your-turn', 'Your turn: render a lighthouse', 'Render this lighthouse with Cycles and save it.',
                 FRONT_VIEW, variant_of='render-image')
    studio()
    floor(hsv=(0.12, 0.3, 0.8))
    tower = add('cylinder', 'Tower', location=(0, 0, 1.5), radius=0.55, depth=3, vertices=32, smooth=True)
    paint(tower, material('White paint', (0.0, 0.05, 0.95)))
    roof = add('cone', 'Roof', location=(0, 0, 3.4), radius1=0.75, depth=0.8, vertices=32)
    paint(roof, material('Red paint', (0.98, 0.8, 0.8), roughness=0.3))
    light('SUN', 'Sun', (3, -3, 6), rotation=(45, 0, 35), energy=3)
    camera('Camera', (0, -9, 2.0), (88, 0, 0), lens=35)
    select_only(None)
    yield from les.begin()
    yield from les.tab('RENDER', text='Open the Render tab.', help='The camera-back icon near the top of the Properties tabs.')
    yield from les.prop('render.engine', 'CYCLES', text='Render with Cycles.', help='Set Render Engine to Cycles.')
    yield from les.prop('cycles.samples', 128, step=64, text='Set Max Samples to 128.', help='Lower Max Samples from 256 to 128.')
    yield from les.menu(['Render', 'Render Image'], 'render.render', text='Render the image.', help='Render ▸ Render Image (F12).')
    yield from les.menu(['Image', 'Save As...'], 'image.save_as', text='Save the image.', help='In the Render window: Image ▸ Save As.')
    yield from les.file_save('lighthouse.png', text='Call it lighthouse.png and save.', help='Type lighthouse.png and click Save As Image.')
    les.finish(text='Your lighthouse is a picture now.')


# ---------------------------------------------------------------- 5.6 The world

BALLOON_VIEW = {'position': [6.5, -8.5, 3.5], 'target': [0, 0, 1.6], 'fov': 34}


def balloon(name='Balloon', hsv=(0.0, 0.8, 0.85)):
    studio()
    floor(hsv=(0.3, 0.45, 0.45))
    envelope = add('uv_sphere', name, location=(0, 0, 2.4), scale=(1, 1, 1.15), radius=1, segments=32, ring_count=16, smooth=True)
    paint(envelope, material('Fabric', hsv, roughness=0.6))
    basket = add('cube', 'Basket', location=(0, 0, 0.6), size=0.6)
    paint(basket, material('Wicker', (0.08, 0.6, 0.45), roughness=0.9))
    light('SUN', 'Sun', (3, -3, 6), rotation=(45, 0, 35), energy=3)
    camera('Camera', (0, -9, 2.0), (85, 0, 0), lens=40)
    select_only(None)


def world_color():
    les = lesson('world', 'watch', 'The world',
                 'The world is everything around the scene: the background colour, and soft light from every direction.',
                 BALLOON_VIEW)
    balloon()
    yield from les.begin()
    yield from les.shading('RENDERED', text='Switch to Rendered view to see the world.')
    yield from les.tab('WORLD', text='Open the World tab of the Properties editor.')
    yield from les.prop('background.color', [0.6, 0.45, 0.9], step=HSV, text='Set Color to a sky blue: Hue 0.6, Saturation 0.45, Value 0.9.')
    yield from les.prop('background.strength', 1.5, step=0.5, text='Raise Strength to 1.5: the sky lights the scene more.')
    yield from les.menu(['Render', 'Render Image'], 'render.render', text='Render ▸ Render Image to see it in the final picture.')
    les.finish(text='The world\'s colour is the background and a soft fill light at once.')


def sunset_world():
    les = lesson('sunset-world', 'your-turn', 'Your turn: sunset sky', 'Give this balloon a warm sunset sky.', BALLOON_VIEW,
                 variant_of='world')
    balloon('Balloon', (0.55, 0.7, 0.8))
    yield from les.begin()
    yield from les.shading('RENDERED', text='Look at the scene in Rendered view.', help='Click Rendered, the last shading button.')
    yield from les.tab('WORLD', text='Open the World tab.', help='The red globe tab in the Properties editor.')
    yield from les.prop('background.color', [0.05, 0.6, 0.9], step=HSV, text='Make the sky orange: H 0.05, S 0.6, V 0.9.',
                        help='Set Color to H 0.05, S 0.6, V 0.9.')
    yield from les.prop('background.strength', 2.0, step=0.5, text='Set Strength to 2.', help='Raise Strength from 1 to 2.')
    yield from les.menu(['Render', 'Render Image'], 'render.render', text='Render it.', help='Render ▸ Render Image (F12).')
    les.finish(text='A sunset sky, in the render too.')


# ---------------------------------------------------------------- 5.7 Save and export

ROCKET_VIEW = {'position': [5.5, -7.0, 4.0], 'target': [0, 0, 1.4], 'fov': 34}


def save_export():
    les = lesson('save-export', 'watch', 'Save and export',
                 'Save keeps your work as a .blend file to open in Blender again. Export writes copies other programs read: '
                 'STL for 3D printing, glTF for the web and games.', ROCKET_VIEW)
    studio()
    floor()
    body = add('cylinder', 'Body', location=(0, 0, 1.2), radius=0.45, depth=2.4, vertices=24)
    nose = add('cone', 'Nose', location=(0, 0, 2.85), radius1=0.45, depth=0.9, vertices=24)
    select_only(join('Rocket', body, nose))
    yield from les.begin()
    yield from les.menu(['File', 'Save As...'], 'wm.save_as_mainfile', text='File ▸ Save As opens Blender\'s file browser.')
    yield from les.file_save('rocket.blend', text='Name it rocket.blend and click Save As.')
    yield from les.menu(['File', 'Export', 'STL (.stl)'], 'wm.stl_export',
                        text='File ▸ Export ▸ STL, the format 3D printers read. The name already follows the saved file.')
    yield from les.file_save('rocket.stl', text='Keep rocket.stl and click Export STL.')
    yield from les.menu(['File', 'Export', 'glTF 2.0 (.glb/.gltf)'], 'export_scene.gltf',
                        text='File ▸ Export ▸ glTF 2.0, for web pages, games and apps.')
    yield from les.file_save('rocket.glb', text='Keep rocket.glb and click Export glTF 2.0.')
    les.finish(text='One .blend to keep working, and an STL and a glTF to share.')


def car_export():
    les = lesson('car-export', 'your-turn', 'Your turn: save and export a car', 'Save this car, then export it twice.',
                 ROCKET_VIEW, variant_of='save-export')
    studio()
    floor()
    body = add('cube', 'Body', location=(0, 0, 0.7), scale=(1.4, 0.7, 0.35))
    cabin = add('cube', 'Cabin', location=(-0.1, 0, 1.25), scale=(0.7, 0.6, 0.25))
    wheels = [add('cylinder', f'Wheel{i}', location=(x, y, 0.35), rotation=(math.radians(90), 0, 0), radius=0.35, depth=0.25,
                  vertices=20) for i, (x, y) in enumerate(((0.9, 0.75), (-0.9, 0.75), (0.9, -0.75), (-0.9, -0.75)))]
    select_only(join('Car', body, cabin, *wheels))
    yield from les.begin()
    yield from les.menu(['File', 'Save As...'], 'wm.save_as_mainfile', text='Save the file.', help='File ▸ Save As.')
    yield from les.file_save('car.blend', text='Call it car.blend.', help='Type car.blend and click Save As.')
    yield from les.menu(['File', 'Export', 'STL (.stl)'], 'wm.stl_export', text='Export it for 3D printing.', help='File ▸ Export ▸ STL.')
    yield from les.file_save('car.stl', text='Keep car.stl and export.', help='Click Export STL.')
    yield from les.menu(['File', 'Export', 'glTF 2.0 (.glb/.gltf)'], 'export_scene.gltf', text='Export it for the web.',
                        help='File ▸ Export ▸ glTF 2.0.')
    yield from les.file_save('car.glb', text='Keep car.glb and export.', help='Click Export glTF 2.0.')
    les.finish(text='Saved, and exported twice.')


# ---------------------------------------------------------------- Project 5: a product photo

PRODUCT_VIEW = {'position': [9.0, -11.0, 6.5], 'target': [0, -1.5, 1.0], 'fov': 36}


def mug():
    body = add('cylinder', 'Mug', location=(0, 0, 0.75), radius=0.6, depth=1.5, vertices=32, smooth=True)
    handle = add('torus', 'Handle', location=(0.65, 0, 0.8), rotation=(math.radians(90), 0, 0), major_radius=0.38, minor_radius=0.09)
    return join('Mug', body, handle)


def bottle():
    body = add('cylinder', 'Bottle', location=(0, 0, 0.9), radius=0.5, depth=1.8, vertices=32, smooth=True)
    neck = add('cylinder', 'Neck', location=(0, 0, 2.1), radius=0.18, depth=0.6, vertices=32, smooth=True)
    return join('Bottle', body, neck)


def product_photo(example, title, text, make, values, variant_of=None):
    les = lesson(example, 'your-turn' if variant_of else 'watch', title, text, PRODUCT_VIEW, variant_of=variant_of)
    studio()
    floor(hsv=(0.1, 0.05, 0.9))
    select_only(make())
    yield from les.begin()
    v = values
    yield from les.tab('MATERIAL', text=v['texts'][0], help=v['help'][0])
    yield from les.prop_operator('op.material.new', text=v['texts'][1], help=v['help'][1])
    yield from les.prop('bsdfprincipled.base_color', v['color'], step=HSV, text=v['texts'][2], help=v['help'][2])
    yield from les.prop('bsdfprincipled.roughness', v['roughness'], step=0.1, text=v['texts'][3], help=v['help'][3])
    yield from les.menu(['Add', 'Light', 'Point'], 'object.light_add', text=v['texts'][4], help=v['help'][4])
    les.redo_value('location.x', v['light'][0], step=0.5, text=v['texts'][5], help=v['help'][5])
    les.redo_value('location.z', v['light'][1], step=0.5, text=v['texts'][6], help=v['help'][6])
    yield from les.tab('DATA', text=v['power_texts'][0], help=v['power_help'][0])
    yield from les.prop('light.energy', v['power'], step=100, text=v['power_texts'][1], help=v['power_help'][1])
    yield from les.menu(['Add', 'Camera'], 'object.camera_add', text=v['texts'][7], help=v['help'][7])
    les.redo_value('location.y', v['camera'][0], step=0.5, text=v['texts'][8], help=v['help'][8])
    les.redo_value('location.z', v['camera'][1], step=0.5, text=v['texts'][9], help=v['help'][9])
    les.redo_value('rotation.x', v['camera'][2], step=5, text=v['texts'][10], help=v['help'][10])
    yield from les.menu(['View', 'Cameras', 'Set Active Object as Camera'], 'view3d.object_as_camera', text=v['texts'][11], help=v['help'][11])
    yield from les.menu(['Render', 'Render Image'], 'render.render', text=v['texts'][12], help=v['help'][12])
    yield from les.menu(['Image', 'Save As...'], 'image.save_as', text=v['texts'][13], help=v['help'][13])
    yield from les.file_save(v['file'], text=v['texts'][14], help=v['help'][14])
    les.finish(text=v['outro'])


def project_product_photo():
    yield from product_photo(
        'project-product-photo', 'Project: product photo',
        'Put it all together: a material, a light, a camera, and a saved render of this mug.', mug, {
            'color': [0.5, 0.6, 0.75], 'roughness': 0.2, 'light': (-3.0, 4.0), 'camera': (-7.0, 2.0, 80), 'file': 'mug.png',
            'power': 800, 'power_texts': ['A new point light is only 10 W. Open the Light tab (the green bulb).',
                                          'Set Power to 800 W so the mug is well lit.'],
            'power_help': [None, None],
            'texts': ['Open the Material tab.', 'Click New to give the mug a material.',
                      'Set Base Color to teal: Hue 0.5, Saturation 0.6, Value 0.75.', 'Set Roughness to 0.2 for a glazed look.',
                      'Add ▸ Light ▸ Point.', 'Set Location X to −3 m.', 'Set Location Z to 4 m: light from the upper left.',
                      'Add ▸ Camera.', 'Set its Location Y to −7 m.', 'Location Z 2 m.', 'Rotation X 80°.',
                      'View ▸ Cameras ▸ Set Active Object as Camera.', 'Render ▸ Render Image.', 'Image ▸ Save As.',
                      'Name it mug.png and click Save As Image.'],
            'help': [None] * 15,
            'outro': 'Material, light, camera, render, save: a product photo made entirely in Blender.',
        })


def project_bottle_photo():
    yield from product_photo(
        'project-bottle-photo', 'Your turn: bottle photo', 'Make a product photo of this bottle on your own.', bottle, {
            'color': [0.35, 0.7, 0.6], 'roughness': 0.1, 'light': (3.0, 3.5), 'camera': (-8.0, 1.5, 85), 'file': 'bottle.png',
            'power': 600, 'power_texts': ['Open the Light tab.', 'Make the light brighter: Power 600 W.'],
            'power_help': ['The Light tab is the green bulb, under the Object tab.', 'Raise Power from 10 W to 600 W.'],
            'texts': ['Open the Material tab.', 'Give the bottle a material.', 'Make it green glass: H 0.35, S 0.7, V 0.6.',
                      'Make it glossy: Roughness 0.1.', 'Add a point light.', 'Move it to Location X 3 m.', 'Raise it to Location Z 3.5 m.',
                      'Add a camera.', 'Move it to Location Y −8 m.', 'Location Z 1.5 m.', 'Rotation X 85°.',
                      'Look through it as the scene camera.', 'Render the image.', 'Save the image.', 'Call it bottle.png.'],
            'help': ['The Material tab is the last tab of the Properties editor.', 'Click New.',
                     'Set Base Color to H 0.35, S 0.7, V 0.6.', 'Lower Roughness from 0.5 to 0.1.', 'Add ▸ Light ▸ Point.',
                     'In Adjust Last Operation, set Location X to 3 m.', 'Set Location Z to 3.5 m.', 'Add ▸ Camera.',
                     'In Adjust Last Operation, set Location Y to −8 m.', 'Set Location Z to 1.5 m.', 'Set Rotation X to 85°.',
                     'View ▸ Cameras ▸ Set Active Object as Camera.', 'Render ▸ Render Image (F12).',
                     'In the Render window: Image ▸ Save As.', 'Type bottle.png and click Save As Image.'],
            'outro': 'Your second product photo, start to finish.',
        }, variant_of='project-product-photo')


LESSONS = ('first_material', 'toy_block', 'gift_box', 'paint_can', 'lights', 'vase_lights', 'frame_shot', 'robot_shot',
           'render_image', 'lighthouse_render', 'world_color', 'sunset_world', 'save_export', 'car_export',
           'project_product_photo', 'project_bottle_photo')


def record_ui():
    """3D Viewport and topbar menus, shading, Material Preview lighting (render-ui.json, step 1 of 2)."""
    os.makedirs(OUT, exist_ok=True)
    ui = R.render_ui()
    preview = bpy.context.preferences.studio_lights[ui['materialPreview']['studioLight']]
    R.studio_light_hdr(preview.path, os.path.join(OUT, 'material-preview.hdr'))
    with open(UI_FILE, 'w') as handle:
        json.dump(ui, handle, indent=2)
        handle.write('\n')
    print('Drafty3D Learn: Level 5 menus written to', UI_FILE, flush=True)
    yield None


def record_window():
    """Renders once to open a real Render window and read its Image menu (render-ui.json, step 2 of 2)."""
    with open(UI_FILE) as handle:
        ui = json.load(handle)
    studio()
    select_only(add('cube', 'Cube'))
    camera('Camera', (0, -6, 1), (85, 0, 0))
    with override():
        bpy.ops.render.render('INVOKE_DEFAULT', use_viewport=True)
    for _ in range(10):
        yield None
    while bpy.app.is_job_running('RENDER'):
        yield None
    win, area = R.areas('IMAGE_EDITOR')[-1]
    ui['menus']['image'] = R.image_menu(win, area)
    ui['imageHeader'] = {'id': 'menu.image', 'menu': 'image', 'label': ui['menus']['image']['label'], 'shortcut': None}
    with open(UI_FILE, 'w') as handle:
        json.dump(ui, handle, indent=2)
        handle.write('\n')
    print('Drafty3D Learn: Render window menu written to', UI_FILE, flush=True)


def main():
    only = os.environ.get('LEARN_RENDER_ONLY')
    if only == 'ui':
        yield from record_ui()
        return
    if only == 'window':
        yield from record_window()
        return
    for name in LESSONS:
        if not only or only == name:
            yield from globals()[name]()
    print('Drafty3D Learn: Level 5 examples recorded in', OUT, flush=True)


run(main)
