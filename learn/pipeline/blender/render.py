"""Level 5: materials, lights, the camera and the render, recorded in the full Blender app.

The same recorder as Levels 1 and 2 (scene.py), plus what this level adds, all read from Blender:
- the Properties editor: every panel of the tab a step uses, drawn by Blender's own panel code into
  a recorder (properties.py) with the values of the lesson's real datablocks;
- the 3D Viewport's shading (Solid, Material Preview, Rendered) and its camera view;
- the topbar's File and Render menus, the real render (EEVEE or Cycles) in the Render window, and
  Blender's own file browser (Save As, Export), whose default file names are read from it.
No step clicks or drags in the 3D Viewport, so the recording also runs on a Mac (no xdotool).
"""
import json
import math
import os
import shutil
import sys
import traceback

import bpy
from mathutils import Vector

import properties as P
import scene as S
from scene import SceneLesson, rounded
from sculpt import override, window_parts

# Submenus this level opens, and the operators whose Adjust Last Operation panel it uses.
S.OPEN_MENUS |= {'VIEW3D_MT_light_add', 'VIEW3D_MT_view_cameras', 'TOPBAR_MT_file_export'}
S.OPERATORS += ['object.light_add', 'object.camera_add', 'view3d.object_as_camera', 'view3d.view_camera']
# Topbar menus get short keys too (TOPBAR_MT_file → file), like the 3D Viewport's (VIEW3D_MT_add → add).
S.menu_key = lambda name: name.replace('VIEW3D_MT_', '').replace('TOPBAR_MT_', '').replace('IMAGE_MT_', 'image_').lower()
S.KEYMAPS['IMAGE'] = ['Image', 'Image Generic', 'Window', 'Screen']
S.MODE_LABELS['IMAGE'] = 'Image Editor'



def find_shortcut(operator, props, keymaps, context, event_type=None):
    """scene.find_shortcut, stricter: a menu item that sets a property the key leaves at its default
    (Render Animation's animation=True, Save Copy's copy=True) is not that key's item."""
    import truth
    try:
        rna = S.op_rna(operator)
    except (AttributeError, KeyError):
        rna = None
    for keymap in keymaps:
        for idname, event, item_props in truth.keymap_items(keymap):
            if idname != operator or event.get('value') not in ('PRESS', 'CLICK', None):
                continue
            if event_type and event['type'] != event_type:
                continue
            if any(key in item_props and item_props[key] != value for key, value in props.items()):
                continue
            if any(key not in props for key in item_props if key not in ('release_confirm', 'toggle')):
                continue
            if rna is not None and any(key not in item_props and key in rna.properties
                                       and getattr(rna.properties[key], 'default', value) != value for key, value in props.items()):
                continue
            return {'keys': truth.key_names(event), 'context': context}
    return None


S.find_shortcut = find_shortcut

SHADING = ('WIREFRAME', 'SOLID', 'MATERIAL', 'RENDERED')
# Operators that open Blender's file browser; the step after one types a name and confirms.
FILE_OPERATORS = {'wm.save_as_mainfile', 'wm.stl_export', 'export_scene.gltf', 'image.save_as'}
RENDER_JPEG_QUALITY = 85


def run(script):
    """Steps a lesson generator from Blender's timer. Level 5 sends no mouse or key events."""
    generator = script()

    def tick():
        try:
            command = next(generator)
            if command:
                raise RuntimeError(f'Level 5 lessons send no input events: {command}')
        except StopIteration:
            sys.stdout.flush()
            os._exit(0)
        except Exception:  # noqa: BLE001 - any failure must end the recording with an error
            traceback.print_exc()
            sys.stdout.flush()
            os._exit(1)
        return 0.2

    bpy.app.timers.register(tick, first_interval=2.0)


def areas(kind):
    """Every area of a type in every open window (the Render window and file browsers open their own)."""
    return [(win, area) for win in bpy.context.window_manager.windows for area in win.screen.areas if area.type == kind]


def area_override(win, area, **extra):
    region = next(r for r in area.regions if r.type == 'WINDOW')
    return bpy.context.temp_override(window=win, area=area, region=region, **extra)


def properties_space():
    win, area = max(areas('PROPERTIES'), key=lambda pair: pair[1].height)
    return area.spaces.active


def principled(material):
    tree = material.node_tree if material else None
    return next((node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED'), None) if tree else None


def background(world):
    tree = world.node_tree if world else None
    return next((node for node in tree.nodes if node.type == 'BACKGROUND'), None) if tree else None


def socket(node, key):
    return next(s for s in node.inputs if P.slug(s.identifier) == key)


def rgb(values):
    return [round(v, 6) for v in list(values)[:3]]


# ---------------------------------------------------------------- UI truth for this level

def render_ui():
    """The 3D Viewport's menus (scene.py) with this level's submenus, plus the topbar's File and Render menus,
    the shading buttons and the Material Preview lighting. The Render window's menu is read later, from a real one."""
    ui = S.scene_ui()
    menus = ui['menus']
    queue = ['TOPBAR_MT_file', 'TOPBAR_MT_render']
    ui['topbar'] = [{'id': f'menu.{S.menu_key(name)}', 'menu': S.menu_key(name), 'label': getattr(bpy.types, name).bl_label,
                     'shortcut': None} for name in queue]
    while queue:
        name = queue.pop(0)
        if S.menu_key(name) not in menus:
            menus[S.menu_key(name)] = S._menu_items(name, 'OBJECT', queue)
    import bl_ui.space_topbar as topbar
    for menu in menus.values():
        for item in menu['items']:
            # Submenus Python registers under another id (Open Recent): their label is on the class.
            if item.get('label', '').startswith('TOPBAR_MT_') and hasattr(topbar, item['label']):
                item['label'] = getattr(topbar, item['label']).bl_label
    shading = bpy.types.View3DShading.bl_rna.properties['type']
    pie = S.find_shortcut('wm.call_menu_pie', {'name': 'VIEW3D_MT_shading_pie'}, ['3D View'], '3D Viewport')
    ui['shading'] = [{'id': f'shading.{item.identifier.lower()}', 'value': item.identifier, 'label': item.name,
                      'description': item.description, 'shortcut': pie}
                     for item in shading.enum_items if item.identifier in SHADING]
    win, area, region = window_parts()
    space = area.spaces.active
    space.shading.type = 'MATERIAL'
    light = bpy.context.preferences.studio_lights[space.shading.studio_light]
    ui['materialPreview'] = {
        'studioLight': space.shading.studio_light, 'path': os.path.basename(light.path),
        'rotation': round(math.degrees(space.shading.studiolight_rotate_z), 3),
        'intensity': space.shading.studiolight_intensity,
        'backgroundAlpha': space.shading.studiolight_background_alpha,
    }
    space.shading.type = 'SOLID'
    space_props = properties_space()
    ui['fileBrowser'] = {'cancel': 'Cancel'}
    ui['propertiesContext'] = space_props.context
    return ui


def studio_light_hdr(path, out_file, width=512):
    """Material Preview's lighting as a small Radiance .hdr three.js can load (the same CC0 image, scaled)."""
    image = bpy.data.images.load(path)
    image.scale(width, width // 2)
    image.file_format = 'HDR'
    image.filepath_raw = out_file
    image.save()
    bpy.data.images.remove(image)


def image_menu(win, area):
    """The Render window's Image menu, drawn by Blender in the real Image Editor showing the render."""
    original = S.override
    S.override = lambda **extra: area_override(win, area, **extra)
    try:
        menu = S._menu_items('IMAGE_MT_image', 'IMAGE', [])
    finally:
        S.override = original
    menu.update(id='menu.image', key='image', label='Image')
    for item in menu['items']:
        if 'id' in item:
            item['id'] = item['id'].replace('menu.image_image.', 'menu.image.')
        if item.get('shortcut'):
            item['shortcut']['context'] = 'Image Editor'
        if item.get('kind') == 'menu':
            item['menu'] = None
    return menu


# ---------------------------------------------------------------- the recorder

class RenderLesson(SceneLesson):
    def __init__(self, *, module, example, mode, title, out_dir, camera, text, ui, variant_of=None):
        _CURRENT[0] = self
        self.out_dir = out_dir
        self.scene = bpy.context.scene
        self.ui = ui
        shutil.rmtree(out_dir, ignore_errors=True)
        for folder in ('raw', 'renders', 'images', 'files'):
            os.makedirs(os.path.join(out_dir, folder), exist_ok=True)
        self.verify = self._verify_scene()
        win, area, region = window_parts()
        area.spaces.active.show_region_hud = False
        self.camera = camera
        self.framed = None
        self.redo = None
        self.snapshot = None
        self.last_props = {}
        self.tool = None
        self.steps = []
        self.dialog = None
        self.files = []
        self.render_image = None
        self._last_materials = None
        self.data = {'blenderVersion': bpy.app.version_string, 'module': module, 'example': example, 'mode': mode,
                     'title': title, 'text': text, 'initial': None, 'steps': self.steps}
        if variant_of:
            self.data['variantOf'] = variant_of

    # -------------------------------------------------------- reference renders, in a scene of their own

    def _verify_scene(self):
        """The lesson's own scene keeps its render settings, world and camera (the Render tab shows them);
        the checks render from a second scene that shares its objects (lesson.py's set-up)."""
        verify = bpy.data.scenes.new('Verify')
        from lesson import _setup_render
        _setup_render(verify)
        self.normals = verify.view_layers[0].material_override
        self.camera_obj = bpy.data.objects.new('LessonCamera', bpy.data.cameras.new('LessonCamera'))
        verify.collection.objects.link(self.camera_obj)
        verify.camera = self.camera_obj
        return verify

    def _objects(self):
        return list(self.scene.objects)

    def _sync_verify(self):
        for obj in self._objects():
            if obj.type == 'MESH' and obj.name not in self.verify.collection.objects:
                self.verify.collection.objects.link(obj)

    def _render_still(self, filepath, albedo=False):
        """Renders what the 3D Viewport shows: normals (the shape) or each material's base colour, unlit."""
        self._sync_verify()
        hidden = [obj for obj in self._objects() if obj.type == 'MESH' and not obj.visible_get() and not obj.hide_render]
        edits = self._albedo_materials() if albedo else []
        self.verify.view_layers[0].material_override = None if albedo else self.normals
        for obj in hidden:
            obj.hide_render = True
        try:
            self.verify.render.filepath = filepath
            with override():
                bpy.ops.render.render(write_still=True, scene=self.verify.name)
        finally:
            for obj in hidden:
                obj.hide_render = False
            for tree, node, output, previous in edits:
                if previous is not None:
                    tree.links.new(previous, output.inputs['Surface'])
                tree.nodes.remove(node)

    def _albedo_materials(self):
        """Each material shows its base colour as a flat emission while the check renders."""
        edits = []
        used = {slot.material for obj in self._visible_meshes() for slot in obj.material_slots if slot.material}
        for material in used:
            tree = material.node_tree
            output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output)
            surface = output.inputs['Surface']
            previous = surface.links[0].from_socket if surface.is_linked else None
            emission = tree.nodes.new('ShaderNodeEmission')
            node = principled(material)
            color = socket(node, 'base_color').default_value if node else material.diffuse_color
            emission.inputs['Color'].default_value = color
            tree.links.new(emission.outputs['Emission'], surface)
            edits.append((tree, emission, output, previous))
        return edits

    def _capture(self, index, camera):
        name = f'step-{index:02d}'
        glb = os.path.join(self.out_dir, 'raw', f'{name}.glb')

        def export():
            if self._visible_meshes():
                bpy.ops.export_scene.gltf(
                    filepath=glb, export_format='GLB', use_visible=True, use_selection=False, use_active_scene=True,
                    export_apply=True, export_yup=True, export_materials='EXPORT', export_image_format='NONE',
                    export_texcoords=False, export_normals=True, export_cameras=False, export_lights=False,
                    export_animations=False, export_draco_mesh_compression_enable=False,
                )
            else:
                S._empty_glb(glb)
            self._place_camera(camera)
            self._render_still(os.path.join(self.out_dir, 'renders', f'{name}.png'))
            self._render_still(os.path.join(self.out_dir, 'renders', f'albedo-{index:02d}.png'), albedo=True)
        self._in_object_mode(export)
        return f'{name}.glb'

    def _render_view(self, index, camera):
        name = f'view-{index:02d}'

        def render():
            self._place_camera(camera)
            self._render_still(os.path.join(self.out_dir, 'renders', f'{name}.png'))
        self._in_object_mode(render)
        return f'{name}.png'

    def _albedo_view(self, index):
        def render():
            self._place_camera(self.camera)
            self._render_still(os.path.join(self.out_dir, 'renders', f'albedo-{index:02d}.png'), albedo=True)
        self._in_object_mode(render)
        return f'albedo-{index:02d}.png'

    def _signature(self):
        """The shape, plus which material each face shows (Assign changes the glb's primitives)."""
        def materials():
            # The material each face shows: an empty slot, or a material in a slot no face uses, changes nothing.
            def shown(obj):
                names = [slot.material.name if slot.material else '' for slot in obj.material_slots]
                return tuple(names[p.material_index] if p.material_index < len(names) else '' for p in obj.data.polygons)
            return tuple((obj.name, shown(obj)) for obj in self._visible_meshes())
        return (super()._signature(), self._in_object_mode(materials))

    # -------------------------------------------------------- what Blender shows

    def _view3d(self):
        win, area, region = window_parts()
        return area.spaces.active

    def _scene_state(self):
        state = super()._scene_state()
        for entry in state['objects']:
            obj = bpy.data.objects[entry['name']]
            entry['type'] = obj.type
            if obj.type == 'LIGHT':
                light = obj.data
                record = {'type': light.type, 'color': rgb(light.color), 'energy': round(light.energy, 4),
                          'exposure': light.exposure, 'shadow': light.use_shadow}
                if light.type in ('POINT', 'SPOT'):
                    record['radius'] = round(light.shadow_soft_size, 4)
                if light.type == 'SPOT':
                    record.update(spotSize=round(math.degrees(light.spot_size), 3), spotBlend=round(light.spot_blend, 4))
                if light.type == 'SUN':
                    record['angle'] = round(math.degrees(light.angle), 4)
                if light.type == 'AREA':
                    record.update(shape=light.shape, size=round(light.size, 4), sizeY=round(light.size_y, 4))
                entry['light'] = record
            elif obj.type == 'CAMERA':
                camera = obj.data
                entry['camera'] = {'type': camera.type, 'lens': round(camera.lens, 4), 'sensor': round(camera.sensor_width, 4),
                                   'sensorFit': camera.sensor_fit, 'fov': round(math.degrees(camera.angle), 4)}
        state['camera'] = self.scene.camera.name if self.scene.camera else None
        return state

    def _materials(self):
        """What each material looks like: the Principled BSDF's main inputs (the app's three.js material)."""
        found = {}
        for material in bpy.data.materials:
            if material.users == 0 or material is self.normals:
                continue
            node = principled(material)
            if node is None:
                found[material.name] = {'color': rgb(material.diffuse_color), 'metallic': material.metallic,
                                        'roughness': material.roughness}
                continue
            value = lambda key: round(socket(node, key).default_value, 6)  # noqa: E731
            found[material.name] = {
                'color': rgb(socket(node, 'base_color').default_value), 'metallic': value('metallic'),
                'roughness': value('roughness'), 'ior': value('ior'), 'alpha': value('alpha'),
                'transmission': value('transmission_weight'), 'specular': value('specular_ior_level'),
                'coat': value('coat_weight'), 'coatRoughness': value('coat_roughness'),
                'sheen': value('sheen_weight'), 'emission': rgb(socket(node, 'emission_color').default_value),
                'emissionStrength': value('emission_strength'),
            }
        return found

    def _world(self):
        world = self.scene.world
        node = background(world)
        if world is None:
            return None
        if node is None:
            return {'name': world.name, 'color': rgb(world.color), 'strength': 1.0}
        return {'name': world.name, 'color': rgb(socket(node, 'color').default_value),
                'strength': round(socket(node, 'strength').default_value, 6)}

    def _tabs(self, space):
        """The Properties tabs Blender offers for the active object (a light has no Material tab)."""
        current = space.context
        tabs = []
        for tab in P.TAB_MODULES.keys() | {'OBJECT', 'TOOL', 'VIEW_LAYER', 'SCENE', 'COLLECTION', 'MODIFIER',
                                            'PARTICLES', 'PHYSICS', 'CONSTRAINT', 'TEXTURE'}:
            try:
                space.context = tab
                tabs.append(tab)
            except TypeError:
                pass
        space.context = current
        return [tab for tab in (item.get('identifier') for item in S_TABS()) if tab in tabs]

    def _panels(self):
        space = properties_space()
        obj = bpy.context.view_layer.objects.active
        tab = space.context
        if tab not in P.TAB_MODULES:
            return tab, []
        return tab, P.tab_panels(tab, P.context_for(obj, self.scene, space))

    def _state(self):
        state = super()._state()
        space = properties_space()
        view = self._view3d()
        tab, panels = self._panels()
        state.update(
            shading=view.shading.type,
            view='CAMERA' if view.region_3d.view_perspective == 'CAMERA' else None,
            panel=f'panel.properties.{tab.lower()}',
            tabs=self._tabs(space),
            properties=panels,
            materials=self._materials(),
            world=self._world(),
            render=self.render_image,
            dialog=dict(self.dialog) if self.dialog else None,
            files=list(self.files),
        )
        return state

    def _camera_record(self):
        """The 3D Viewport looking through the scene camera: where it stands, where it looks, and its frame."""
        camera = self.scene.camera
        matrix = camera.matrix_world
        position = matrix.translation
        forward = (matrix.to_quaternion() @ Vector((0, 0, -1))).normalized()
        up = (matrix.to_quaternion() @ Vector((0, 1, 0))).normalized()
        render = self.scene.render
        aspect = render.resolution_x * render.pixel_aspect_x / (render.resolution_y * render.pixel_aspect_y)
        data = camera.data
        horizontal = data.angle if data.sensor_fit != 'VERTICAL' and aspect >= 1 else 2 * math.atan(math.tan(data.angle / 2) * aspect)
        vertical = 2 * math.atan(math.tan(horizontal / 2) / aspect)
        # Blender fits the frame inside the viewport with a margin; the app does the same for its screen.
        return {'position': rounded(position), 'target': rounded(position + forward * 6), 'up': rounded(up),
                'fov': round(math.degrees(vertical) * 1.25, 3),
                'frame': {'fov': round(math.degrees(vertical), 4), 'aspect': round(aspect, 6), 'camera': camera.name}}

    def _record(self, step):
        if self._view3d().region_3d.view_perspective == 'CAMERA':
            self.camera = self._camera_record()
        materials = json.dumps(self._materials(), sort_keys=True)
        super()._record(step)
        index = len(self.steps)
        if step['mesh']:
            step['albedo'] = f'albedo-{index:02d}.png'
        elif materials != self._last_materials and self._visible_meshes():
            step['albedo'] = self._albedo_view(index)
        self._last_materials = materials

    def begin(self):
        """Starts the recording once Blender has drawn the starting file (the Properties tabs follow the active object)."""
        bpy.context.view_layer.update()
        yield from self._settle(3)
        self.start()

    def start(self):
        super().start()
        self.data['initial']['albedo'] = 'albedo-00.png'
        self._last_materials = json.dumps(self._materials(), sort_keys=True)

    # -------------------------------------------------------- menus: the 3D Viewport's, the topbar's, the Render window's

    def _menu_path(self, labels, operator, props):
        mode = self._state()['mode']
        headers = self.ui['header'][mode] + self.ui['topbar'] + ([self.ui['imageHeader']] if self.render_image else [])
        entry = next((item for item in headers if item['label'] == labels[0]), None)
        if entry is None:
            raise LookupError(f'No {labels[0]} menu here')
        ids = [entry['id']]
        menu = self.ui['menus'][entry['menu']]
        item = None
        for label in labels[1:]:
            item = next((candidate for candidate in menu['items'] if candidate.get('label') == label), None)
            if item is None:
                raise LookupError(f'{label} is not in Blender\'s {menu["label"]} menu')
            ids.append(item['id'])
            if item['kind'] == 'menu':
                if not item['menu']:
                    raise LookupError(f'{label} is a submenu the app does not open')
                menu = self.ui['menus'][item['menu']]
        if item is None or item['kind'] != 'operator' or item['operator'] != operator:
            raise LookupError(f'{" ▸ ".join(labels)} does not run {operator}')
        fixed = {k: v for k, v in item['props'].items() if not isinstance(v, dict)}
        for key, value in fixed.items():
            if key in props and props[key] != value:
                raise ValueError(f'{" ▸ ".join(labels)} runs {operator} with {key}={value}')
        return ids, item, fixed

    def menu(self, path, operator, props=None, *, text, help=None, remember=True, duration=2.4):
        if operator == 'render.render':
            yield from self._render_image(path, text, help)
        elif operator in FILE_OPERATORS:
            yield from self._open_dialog(path, operator, text, help)
        else:
            yield from super().menu(path, operator, props, text=text, help=help, remember=remember, duration=duration)
            yield from self._settle(2)

    def _render_image(self, path, text, help):
        """Render ▸ Render Image: Blender renders in its Render window; the app shows that very image."""
        ids, item, fixed = self._menu_path(path, 'render.render', {})
        with override():
            bpy.ops.render.render('INVOKE_DEFAULT', **fixed)
        yield from self._settle(3)
        while bpy.app.is_job_running('RENDER'):
            yield None
        yield from self._settle(3)
        index = len(self.steps) + 1
        name = f'render-{index:02d}.jpg'
        settings = self.scene.render.image_settings
        stash = (settings.file_format, settings.color_mode, settings.quality)
        settings.file_format, settings.color_mode, settings.quality = 'JPEG', 'RGB', RENDER_JPEG_QUALITY
        try:
            bpy.data.images['Render Result'].save_render(os.path.join(self.out_dir, 'images', name), scene=self.scene)
        finally:
            settings.file_format, settings.color_mode, settings.quality = stash
        self.render_image = name
        if 'imageHeader' not in self.ui:
            raise RuntimeError('render-ui.json has no Render window menu (record the ui first)')
        self._record({'id': ids[-1], 'action': 'menu', 'path': ids, 'operator': 'render.render', 'shortcut': item['shortcut'],
                      'text': text, 'help': help, 'duration': 2.6})

    def _browser(self):
        found = areas('FILE_BROWSER')
        return found[0] if found else None

    def _open_dialog(self, path, operator, text, help):
        """A menu item that opens Blender's file browser (Save As, Export): its title and default name are Blender's."""
        ids, item, fixed = self._menu_path(path, operator, {})
        if operator == 'image.save_as':
            win, area = areas('IMAGE_EDITOR')[-1]
            context = area_override(win, area)
        else:
            context = override()
        # The File menu's Save As asks about unsaved images first; driven from a timer that check crashes
        # Blender 5.3 in file.execute. These scenes have no images, so the prompt would never show anyway.
        invoke = {key: value for key, value in fixed.items() if key != 'show_save_modified_images_dialog'}
        with context:
            S.op_function(operator)('INVOKE_DEFAULT', **invoke)
        for _ in range(20):
            yield None
            if self._browser():
                break
        else:
            raise RuntimeError(f'{operator} opened no file browser')
        win, area = self._browser()
        params = area.spaces.active.params
        self.dialog = {'operator': operator, 'title': params.title, 'filename': params.filename, 'confirm': params.title}
        self._record({'id': ids[-1], 'action': 'menu', 'path': ids, 'operator': operator, 'shortcut': item['shortcut'],
                      'text': text, 'help': help, 'duration': 2.4})

    def file_save(self, name, *, text, help=None):
        """Types a file name in the file browser and presses its button (Save As, Export STL…)."""
        if not self.dialog:
            raise RuntimeError('No file browser is open')
        win, area = self._browser()
        params = area.spaces.active.params
        params.directory = os.path.join(self.out_dir, 'files').encode()
        params.filename = name
        operator = self.dialog['operator']
        if operator == 'wm.save_as_mainfile':
            # Blender 5.3 crashes in file.execute (file_sfile_to_operator_ex) when a script presses Save As in
            # the browser. Closing the browser and running Save As with the same path writes the same file.
            path = os.path.join(self.out_dir, 'files', name)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with area_override(win, area):
                bpy.ops.file.cancel()
            yield from self._settle(2)
            with override():
                result = bpy.ops.wm.save_as_mainfile(filepath=path)
        else:
            with area_override(win, area):
                result = bpy.ops.file.execute()
        if 'FINISHED' not in result:
            raise RuntimeError(f'file.execute returned {result}')
        yield from self._settle(4)
        if not os.path.exists(os.path.join(self.out_dir, 'files', name)):
            raise RuntimeError(f'Blender did not write {name}')
        self.dialog = None
        self.files.append(name)
        if operator in ('wm.save_as_mainfile',):
            self.redo = None
        self._record({'id': 'file.execute', 'action': 'file_save', 'value': name, 'operator': operator,
                      'text': text, 'help': help, 'duration': 2.4})

    # -------------------------------------------------------- the 3D Viewport header and the Properties editor

    def shading(self, kind, *, text, help=None):
        entry = next(item for item in self.ui['shading'] if item['value'] == kind)
        self._view3d().shading.type = kind
        yield from self._settle(2)
        self._record({'id': entry['id'], 'action': 'shading', 'value': kind, 'shortcut': entry['shortcut'],
                      'text': text, 'help': help, 'duration': 1.8})

    def tab(self, identifier, *, text, help=None):
        """A click on a Properties tab (Material, Light, World, Render…)."""
        space = properties_space()
        if space.context == identifier:
            raise ValueError(f'The {identifier} tab is already open')
        space.context = identifier
        yield from self._settle(2)
        self._record({'id': f'panel.properties.{identifier.lower()}', 'action': 'select_panel', 'value': identifier,
                      'text': text, 'help': help, 'duration': 1.6})

    def _target(self, field_id):
        """The datablock (or shader node) and property a Properties field shows."""
        owner, name = field_id.split('.', 1)
        obj = bpy.context.view_layer.objects.active
        if owner == 'bsdfprincipled':
            return socket(principled(obj.active_material), name), 'default_value'
        if owner == 'background':
            return socket(background(self.scene.world), name), 'default_value'
        data = {
            'light': obj.data if obj and obj.type == 'LIGHT' else None,
            'camera': obj.data if obj and obj.type == 'CAMERA' else None,
            'render': self.scene.render, 'eevee': self.scene.eevee, 'cycles': getattr(self.scene, 'cycles', None),
            'scene': self.scene, 'object': obj, 'material': obj.active_material if obj else None, 'world': self.scene.world,
            'view_settings': self.scene.view_settings,
        }[owner]
        return data, name

    def prop(self, field_id, value, *, text, step=None, help=None):
        """Changes one field of the open Properties tab: a number, a checkbox, a dropdown or a colour (H, S, V)."""
        tab, panels = self._panels()
        fields = P.flat_fields(panels)
        if field_id not in fields:
            raise LookupError(f'{field_id} is not shown in the {tab} tab: {sorted(fields)}; panels {json.dumps(panels, default=str)[:3000]}')
        field = fields[field_id]
        if field['kind'] == 'color':
            if any(abs(round(v / step) * step - v) > 1e-9 for v in value):
                raise ValueError(f'{field_id} = {value} is not on the {step} grid')
            if field['value']['hsv'] == list(value):
                raise ValueError(f'{field_id} is already {value}')
        elif field['value'] == value:
            raise ValueError(f'{field_id} is already {value}')
        if field['kind'] in ('float', 'int') and (not step or abs(round(value / step) * step - value) > 1e-9):
            raise ValueError(f'{field_id} = {value} needs a ◀ ▶ step it sits on')
        data, name = self._target(field_id)
        if field['kind'] == 'color':
            color = P.color_from_hsv(*value)
            current = getattr(data, name)
            setattr(data, name, color + list(current)[3:])
        elif field.get('unit') == '°':
            setattr(data, name, math.radians(value))
        else:
            setattr(data, name, value)
        yield from self._settle(2)
        shown = P.flat_fields(self._panels()[1]).get(field_id)
        if shown is None:
            raise RuntimeError(f'{field_id} disappeared after the change')
        got = shown['value']['hsv'] if field['kind'] == 'color' else shown['value']
        if field['kind'] == 'color':
            if any(abs(a - b) > 2e-3 for a, b in zip(got, value)):
                raise ValueError(f'Blender shows {field_id} as {got}, not {value}')
        elif isinstance(value, float) and abs(got - value) > 1e-4 or not isinstance(value, float) and got != value:
            raise ValueError(f'Blender shows {field_id} as {got}, not {value}')
        record = {'id': field_id, 'action': 'prop_value', 'value': list(value) if field['kind'] == 'color' else value,
                  'kind': field['kind'], 'text': text, 'help': help, 'duration': 2.2}
        if step:
            record['step'] = step
        self._record(record)

    def prop_operator(self, operator_id, *, text, help=None):
        """A button of the open Properties tab: New (a material), + (a material slot), Assign…"""
        tab, panels = self._panels()
        buttons = []

        def walk(items):
            for item in items:
                if item.get('kind') == 'operator':
                    buttons.append(item['id'])
                if item.get('kind') == 'datablock' and item.get('new') and not item.get('value'):
                    buttons.append(item['new'])
                for key in ('items', 'header'):
                    if isinstance(item.get(key), list):
                        walk(item[key])
        walk(panels)
        if operator_id not in buttons:
            raise LookupError(f'{operator_id} is not a button in the {tab} tab: {buttons}')
        idname = operator_id[len('op.'):]
        obj = bpy.context.view_layer.objects.active
        if idname in ('material.new', 'world.new'):
            # template_ID's New: the operator makes the datablock, then the field it sits in points at it.
            kind = bpy.data.materials if idname == 'material.new' else bpy.data.worlds
            before = set(kind)
            with override(object=obj, active_object=obj):
                bpy.ops.material.new() if idname == 'material.new' else bpy.ops.world.new()
            made = next(item for item in kind if item not in before)
            if idname == 'material.new':
                obj.active_material = made
            else:
                self.scene.world = made
        else:
            with override(object=obj, active_object=obj):
                result = S.op_function(idname)()
            if 'FINISHED' not in result:
                raise RuntimeError(f'{idname} returned {result}')
        if 'UNDO' in S.op_function(idname).bl_options:
            self.redo = None
        yield from self._settle(2)
        self._record({'id': operator_id, 'action': 'prop_operator', 'operator': idname, 'text': text, 'help': help,
                      'duration': 2.0})

    def slot_select(self, index, *, text, help=None):
        """A click on a row of the material slot list."""
        obj = bpy.context.view_layer.objects.active
        if obj.active_material_index == index:
            raise ValueError(f'Slot {index} is already active')
        obj.active_material_index = index
        yield from self._settle(2)
        self._record({'id': f'object.material_slots.{index}', 'action': 'slot_select', 'value': index,
                      'text': text, 'help': help, 'duration': 1.6})


def S_TABS():
    import truth
    return [tab for tab in truth.properties_tabs() if not tab.get('separator')]


# Blender's 3D Viewport camera record, for steps that end looking through the scene camera.
_read_view = S.read_view


def read_view():
    win, area, region = window_parts()
    if area.spaces.active.region_3d.view_perspective == 'CAMERA' and bpy.context.scene.camera:
        return _CURRENT[0]._camera_record()
    return _read_view()


_CURRENT = [None]
S.read_view = read_view
