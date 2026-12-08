"""The Properties editor as Blender draws it right now, read from Blender's own panel code.

Blender's Properties tabs are Python panels (bl_ui/properties_*.py, cycles/ui.py). Each panel's
draw() runs here against a recording layout, with the real data of the lesson (the light, the
camera, the material, the scene) as its context, so the app gets exactly the rows Blender would
show at that moment: labels, order, which fields a light type shows, which subpanels start closed.
Values come from the same data. The one part drawn in C is a node's inputs inside a panel
(template_node_view: a material's or the world's Surface); it is rebuilt from the node's sockets.
"""
import colorsys
import importlib
import math
import re
from types import SimpleNamespace

import bpy
from mathutils import Color

# Property owners by RNA struct, as the app names their fields: light.energy, camera.lens, ...
OWNERS = {
    'PointLight': 'light', 'SunLight': 'light', 'SpotLight': 'light', 'AreaLight': 'light', 'Light': 'light',
    'Camera': 'camera', 'RenderSettings': 'render', 'SceneEEVEE': 'eevee', 'CyclesRenderSettings': 'cycles',
    'Scene': 'scene', 'Object': 'object', 'Material': 'material', 'World': 'world', 'MaterialSlot': 'slot',
    'ImageFormatSettings': 'image_settings', 'ColorManagedViewSettings': 'view_settings',
    'ColorManagedDisplaySettings': 'display_settings', 'View3DShading': 'shading',
}

# Panels per tab, in registration order, from the modules Blender registers them in.
TAB_MODULES = {
    'RENDER': ['bl_ui.properties_render', 'cycles.ui'],
    'OUTPUT': ['bl_ui.properties_output'],
    'WORLD': ['bl_ui.properties_world', 'cycles.ui'],
    'DATA': ['bl_ui.properties_data_light', 'bl_ui.properties_data_camera', 'cycles.ui'],
    'MATERIAL': ['bl_ui.properties_material', 'cycles.ui'],
    'SCENE': ['bl_ui.properties_scene', 'cycles.ui'],
    'OBJECT': ['bl_ui.properties_object', 'cycles.ui'],
}
TAB_CONTEXT = {'RENDER': 'render', 'OUTPUT': 'output', 'WORLD': 'world', 'MATERIAL': 'material', 'SCENE': 'scene',
               'OBJECT': 'object'}
DATA_CONTEXT = {'LIGHT': 'data', 'CAMERA': 'data'}

# Principled BSDF groups its inputs in panels (node_shader_bsdf_principled.cc). Python lists the
# sockets in order but not their panel, so a panel starts at the first socket named after it and
# runs until the next one; inside a panel Blender shows the short name (Subsurface Weight → Weight).
NODE_PANELS = {
    'BSDF_PRINCIPLED': ['Diffuse', 'Subsurface', 'Specular', 'Transmission', 'Coat', 'Sheen', 'Emission', 'Thin Film'],
}


def slug(text):
    return re.sub(r'[^a-z0-9]+', '_', text.lower()).strip('_')


def owner_of(data):
    return OWNERS.get(data.bl_rna.identifier, slug(data.bl_rna.identifier))


def color_value(rgb):
    """A scene-linear color as Blender's color picker shows it: HSV and hex in display (sRGB) space."""
    srgb = Color(rgb[:3]).from_scene_linear_to_srgb()
    srgb = [min(1.0, max(0.0, c)) for c in srgb]
    h, s, v = colorsys.rgb_to_hsv(*srgb)
    return {'rgb': [round(c, 6) for c in rgb[:3]], 'hsv': [round(h, 4), round(s, 4), round(v, 4)],
            'hex': '#' + ''.join(f'{round(c * 255):02X}' for c in srgb)}


def color_from_hsv(h, s, v):
    """The scene-linear RGB Blender stores when the picker is set to these display-space H, S, V."""
    srgb = colorsys.hsv_to_rgb(h, s, v)
    linear = Color(srgb).from_srgb_to_scene_linear()
    return [linear.r, linear.g, linear.b]


def engine_items():
    """The Render Engine list as Blender's dropdown shows it: the built-in engines, then add-on ones (Cycles).
    Its items are filled at run time, so RNA alone lists none (or only EEVEE) here."""
    items = [{'value': 'BLENDER_EEVEE', 'label': 'EEVEE'}, {'value': 'BLENDER_WORKBENCH', 'label': 'Workbench'}]
    for engine in bpy.types.RenderEngine.__subclasses__():
        if getattr(engine, 'bl_idname', None) and engine.bl_idname not in {item['value'] for item in items}:
            items.append({'value': engine.bl_idname, 'label': engine.bl_label})
    return items


def field_of(data, prop_name, text=None, index=None, expand=False, slider=False, toggle=None):
    """One row of a panel: a property of a real datablock, with Blender's label, limits and current value."""
    prop = data.bl_rna.properties[prop_name]
    owner = owner_of(data)
    value = getattr(data, prop_name)
    field = {'id': f'{owner}.{prop_name}', 'label': prop.name if text is None else text, 'description': prop.description}
    if index is not None:
        field['id'] += f'.{"xyzw"[index]}'
        value = value[index]
    if prop.type == 'ENUM' and owner == 'render' and prop_name == 'engine':
        field.update(kind='enum', display='dropdown', value=value, items=engine_items())
    elif prop.type == 'ENUM':
        items = [{'value': item.identifier, 'label': item.name} for item in prop.enum_items]
        if not items:
            # Dynamic enums (the render engine) list their items only for a live context.
            items = [{'value': item.identifier, 'label': item.name}
                     for item in prop.enum_items_static] if hasattr(prop, 'enum_items_static') else []
        field.update(kind='enum', display='expand' if expand else 'dropdown', value=value, items=items)
    elif prop.type == 'BOOLEAN':
        field.update(kind='bool', value=bool(value))
        if toggle:
            field['display'] = 'toggle'
    elif prop.type in ('FLOAT', 'INT') and prop.subtype in ('COLOR', 'COLOR_GAMMA') and index is None:
        field.update(kind='color', value=color_value(list(value)))
    elif prop.type in ('FLOAT', 'INT') and getattr(prop, 'array_length', 0) and index is None:
        # A whole vector drawn at once (Location, Rotation, Scale): one value per axis.
        unit = getattr(prop, 'unit', 'NONE')
        convert = math.degrees if unit == 'ROTATION' else (lambda v: v)
        field.update(kind='vector', value=[round(convert(v), 6) for v in value],
                     unit={'LENGTH': 'm', 'ROTATION': '°'}.get(unit, ''))
    elif prop.type in ('FLOAT', 'INT'):
        unit = getattr(prop, 'unit', 'NONE')
        convert = math.degrees if unit == 'ROTATION' else (lambda v: v)
        field.update(kind='float' if prop.type == 'FLOAT' else 'int',
                     unit={'LENGTH': 'm', 'ROTATION': '°', 'POWER': 'W', 'CAMERA': 'mm', 'TIME': 's'}.get(unit, ''),
                     softMin=round(convert(prop.soft_min), 4), softMax=round(convert(prop.soft_max), 4),
                     value=round(convert(value), 6) if prop.type == 'FLOAT' else value)
        if prop.type == 'INT' and unit == 'TIME':
            field['unit'] = ''  # frame numbers
        if prop.subtype == 'PERCENTAGE':
            field['unit'] = '%'
        if prop.type == 'FLOAT' and unit == 'NONE':
            field['precision'] = prop.precision
        if slider or prop.subtype == 'FACTOR':
            field['display'] = 'slider'
    elif prop.type == 'STRING':
        field.update(kind='text', value=value)
    elif prop.type == 'POINTER':
        field.update(kind='pointer', value=getattr(value, 'name', None))
    else:
        return None
    return field


class _Recorder:
    """Stands in for UILayout while a panel draws: rows and columns nest, everything else is recorded."""

    def __init__(self, items, kind='column', heading=None):
        object.__setattr__(self, 'items', items)
        object.__setattr__(self, 'kind', kind)
        object.__setattr__(self, 'heading', heading)

    def __setattr__(self, key, value):
        pass  # use_property_split, active, enabled, alignment…: the app's layout handles these.

    def _group(self, kind, heading=None):
        child = []
        entry = {'kind': kind, 'items': child}
        if heading:
            entry['heading'] = heading
        self.items.append(entry)
        return _Recorder(child, kind, heading)

    def row(self, *args, heading='', **kwargs):
        return self._group('row', heading or None)

    def column(self, *args, heading='', **kwargs):
        return self._group('column', heading or None)

    def split(self, *args, **kwargs):
        return self._group('row')

    def box(self, *args, **kwargs):
        return self._group('column')

    def grid_flow(self, *args, **kwargs):
        return self._group('column')

    def column_flow(self, *args, **kwargs):
        return self._group('column')

    def panel(self, idname, default_closed=False, **kwargs):
        """Layout panels (4.2+): a header and a body, or no body while closed."""
        header = []
        body = []
        self.items.append({'kind': 'subpanel', 'header': header, 'items': body, 'open': not default_closed})
        return _Recorder(header, 'row'), (_Recorder(body) if not default_closed else None)

    def panel_prop(self, data, prop, **kwargs):
        return self.panel(prop)

    def prop(self, data, prop_name, text=None, expand=False, slider=False, toggle=-1, index=-1, icon_only=False, **kwargs):
        if data is None or prop_name not in data.bl_rna.properties:
            return
        field = field_of(data, prop_name, text, index if index >= 0 else None, expand, slider, toggle == 1)
        if field:
            if icon_only:
                field['iconOnly'] = True
            if self.heading and field['kind'] == 'bool' and text == '':
                field['label'] = self.heading
            self.items.append({'kind': 'field', **field})

    def prop_enum(self, data, prop_name, value, text=None, **kwargs):
        prop = data.bl_rna.properties[prop_name]
        item = next(i for i in prop.enum_items if i.identifier == value)
        self.items.append({'kind': 'enum_button', 'id': f'{owner_of(data)}.{prop_name}.{value.lower()}',
                           'label': item.name if text is None else text, 'on': getattr(data, prop_name) == value})

    def operator(self, idname, text=None, icon='NONE', **kwargs):
        module, name = idname.split('.')
        try:
            label = getattr(getattr(bpy.ops, module), name).get_rna_type().name
        except (AttributeError, KeyError):
            label = idname
        record = SimpleNamespace()
        self.items.append({'kind': 'operator', 'id': f'op.{idname}', 'label': label if text is None else text,
                           'icon': icon, 'props': record})
        return record

    def operator_menu_enum(self, idname, prop, text=None, **kwargs):
        self.items.append({'kind': 'menu', 'id': f'op.{idname}.{prop}', 'label': text or prop})

    def menu(self, name, text=None, icon='NONE', **kwargs):
        cls = getattr(bpy.types, name, None)
        self.items.append({'kind': 'menu', 'id': f'menu.{name}', 'label': text if text is not None else getattr(cls, 'bl_label', name),
                           'icon': icon})

    def popover(self, panel, text=None, **kwargs):
        self.items.append({'kind': 'menu', 'id': f'popover.{panel}', 'label': text or ''})

    def label(self, text='', icon='NONE', **kwargs):
        if text:
            self.items.append({'kind': 'label', 'label': text})

    def separator(self, *args, **kwargs):
        self.items.append({'kind': 'separator'})

    def separator_spacer(self, *args, **kwargs):
        pass

    def prop_decorator(self, *args, **kwargs):
        pass

    def template_ID(self, data, prop_name, new='', **kwargs):
        value = getattr(data, prop_name)
        self.items.append({'kind': 'datablock', 'id': f'{owner_of(data)}.{prop_name}', 'value': getattr(value, 'name', None),
                           'new': f'op.{new}' if new else None,
                           'newLabel': 'New' if new else None})

    def template_list(self, list_type, list_id, data, prop_name, active_data, active_prop, **kwargs):
        collection = getattr(data, prop_name)
        rows = []
        for item in collection:
            name = getattr(getattr(item, 'material', None), 'name', None) if prop_name == 'material_slots' else getattr(item, 'name', '')
            rows.append({'name': name})
        self.items.append({'kind': 'list', 'id': f'{owner_of(data)}.{prop_name}', 'rows': rows,
                           'active': getattr(active_data, active_prop)})

    def template_node_view(self, ntree, node, socket):
        self.items.append(node_view(ntree, node, socket))

    def context_pointer_set(self, *args, **kwargs):
        pass

    def __getattr__(self, name):
        # Anything else Blender's panels call (template_preview, template_color_ramp…) is drawn by C
        # and never used by a lesson: the app shows nothing for it.
        def ignore(*args, **kwargs):
            return _Recorder([])
        return ignore


def socket_field(node, socket, label):
    """An input of a node, as the Properties editor's node view draws it (unlinked sockets only)."""
    base = {'id': f'{slug(node.bl_rna.identifier.replace("ShaderNode", ""))}.{slug(socket.identifier)}', 'label': label,
            'description': socket.description}
    if socket.is_linked:
        link = socket.links[0].from_node
        return {**base, 'kind': 'link', 'value': link.bl_rna.name, 'node': link.type}
    if socket.hide_value or not hasattr(socket, 'default_value'):
        return {**base, 'kind': 'link', 'value': None}
    prop = socket.bl_rna.properties['default_value']
    value = socket.default_value
    if socket.type == 'RGBA':
        return {**base, 'kind': 'color', 'value': color_value(list(value))}
    if socket.type == 'BOOLEAN':
        return {**base, 'kind': 'bool', 'value': bool(value)}
    if socket.type == 'VECTOR':
        return {**base, 'kind': 'vector', 'value': [round(v, 6) for v in value]}
    field = {**base, 'kind': 'float' if socket.type == 'VALUE' else 'int', 'value': round(value, 6),
             'softMin': round(prop.soft_min, 4), 'softMax': round(prop.soft_max, 4),
             'unit': {'DISTANCE': 'm', 'WAVELENGTH': 'nm'}.get(prop.subtype, '')}
    if prop.subtype == 'FACTOR':
        field['display'] = 'slider'
    field['precision'] = 3
    return field


def node_view(ntree, output, socket):
    """template_node_view: the output's input (Surface), the node linked to it and that node's inputs."""
    entry = {'kind': 'node', 'id': f'node.{slug(socket.identifier)}', 'label': socket.name, 'node': None, 'items': []}
    if not socket.is_linked:
        return entry
    node = socket.links[0].from_node
    entry['node'] = node.bl_rna.name
    entry['nodeType'] = node.type
    items = entry['items']
    # The node's own settings first (Principled: Distribution, Subsurface Method), as dropdowns.
    for prop in node.bl_rna.properties:
        if prop.type == 'ENUM' and not prop.is_readonly and prop.identifier not in bpy.types.ShaderNode.bl_rna.properties:
            items.append({'kind': 'field', **field_of(node, prop.identifier, text='')})
    panels = NODE_PANELS.get(node.type, [])
    current = items
    started = set()
    for input_socket in node.inputs:
        if not input_socket.enabled or input_socket.is_unavailable:
            continue
        name = input_socket.name
        panel = next((p for p in panels if p not in started and name.startswith(p)), None)
        if panel:
            started.add(panel)
            current = []
            items.append({'kind': 'subpanel', 'header': [{'kind': 'label', 'label': panel}], 'items': current, 'open': False})
        label = name[len(panel_of(current, items)) + 1:] if panel_of(current, items) and name.startswith(panel_of(current, items) + ' ') else name
        if input_socket.hide_value and not input_socket.is_linked:
            # Normal, Tangent: a vector input with no value of its own shows as a link button.
            current.append({'kind': 'field', **socket_field(node, input_socket, label)})
            continue
        current.append({'kind': 'field', **socket_field(node, input_socket, label)})
    return entry


def panel_of(current, items):
    for entry in items:
        if entry.get('kind') == 'subpanel' and entry['items'] is current:
            return entry['header'][0]['label']
    return None


def _proxy(cls, layout):
    namespace = {}
    for klass in reversed(cls.__mro__):
        if klass is object or klass.__module__.startswith('bpy'):
            continue
        namespace.update({key: value for key, value in klass.__dict__.items() if not key.startswith('__')})
    proxy = type('PanelProxy', (), namespace)()
    proxy.layout = layout
    proxy.bl_label = getattr(cls, 'bl_label', '')
    return proxy


def panel_classes(tab):
    classes = []
    for name in TAB_MODULES[tab]:
        module = importlib.import_module(name)
        for cls in getattr(module, 'classes', ()):
            if issubclass(cls, bpy.types.Panel) and getattr(cls, 'bl_space_type', None) == 'PROPERTIES':
                classes.append(cls)
    return classes


def context_for(obj, scene, space):
    data = obj.data if obj is not None else None
    slot = obj.material_slots[obj.active_material_index] if obj is not None and obj.material_slots else None
    return SimpleNamespace(
        object=obj, active_object=obj, scene=scene, world=scene.world, engine=scene.render.engine,
        light=data if obj is not None and obj.type == 'LIGHT' else None,
        camera=data if obj is not None and obj.type == 'CAMERA' else None,
        mesh=data if obj is not None and obj.type == 'MESH' else None,
        material=obj.active_material if obj is not None and obj.type == 'MESH' else None,
        material_slot=slot, space_data=space, preferences=bpy.context.preferences, blend_data=bpy.data,
        view_layer=bpy.context.view_layer, region=None, window_manager=bpy.context.window_manager, window=bpy.context.window,
        screen=bpy.context.screen, area=None,
        mode='EDIT_MESH' if obj is not None and obj.mode == 'EDIT' else 'OBJECT',
        workspace=bpy.context.workspace, collection=scene.collection, texture=None, texture_user=None, gpencil=None, grease_pencil=None,
    )


def tab_panels(tab, context):
    """Every panel Blender shows in `tab` for this context: open ones with their rows, closed ones by title."""
    wanted = TAB_CONTEXT.get(tab) or (DATA_CONTEXT.get(context.object.type) if context.object else None)
    # Blender orders a region's panels by bl_order, then by registration (bl_ui before Cycles).
    classes = sorted((cls for cls in panel_classes(tab) if getattr(cls, 'bl_context', None) == wanted),
                     key=lambda cls: getattr(cls, 'bl_order', 0))
    by_parent = {}
    for cls in classes:
        by_parent.setdefault(getattr(cls, 'bl_parent_id', None), []).append(cls)

    def visible(cls):
        if getattr(cls, 'bl_options', None) and 'INSTANCED' in cls.bl_options:
            return False
        engines = getattr(cls, 'COMPAT_ENGINES', None)
        try:
            if hasattr(cls, 'poll') and not cls.poll(context):
                return False
        except (AttributeError, TypeError, KeyError, ValueError):
            return False
        return engines is None or not engines or context.engine in engines

    def build(cls):
        closed = 'DEFAULT_CLOSED' in getattr(cls, 'bl_options', set())
        entry = {'kind': 'panel', 'id': f'panel.{cls.__name__}', 'label': cls.bl_label, 'open': not closed,
                 'hideHeader': 'HIDE_HEADER' in getattr(cls, 'bl_options', set()), 'header': [], 'items': []}
        if hasattr(cls, 'draw_header'):
            try:
                cls.draw_header(_proxy(cls, _Recorder(entry['header'], 'row')), context)
            except (AttributeError, TypeError, KeyError):
                entry['header'] = []
        if not closed:
            try:
                cls.draw(_proxy(cls, _Recorder(entry['items'])), context)
            except (AttributeError, TypeError, KeyError) as error:
                entry['items'] = [{'kind': 'label', 'label': f'(not drawn: {type(error).__name__}: {error})'}]
            for child in by_parent.get(cls.__name__, []):
                if visible(child):
                    entry['items'].append(build(child))
        return entry

    return _clean([build(cls) for cls in by_parent.get(None, []) if visible(cls) and hasattr(cls, 'draw')])


def _clean(items):
    """Operator buttons keep the properties a panel set on them (copy=True…) as plain values."""
    for item in items:
        if isinstance(item.get('props'), SimpleNamespace):
            props = {key: value for key, value in vars(item['props']).items() if isinstance(value, (bool, int, float, str))}
            if props:
                item['props'] = props
            else:
                del item['props']
        for key in ('items', 'header'):
            if isinstance(item.get(key), list):
                _clean(item[key])
    return items


# A row's kind is its field's kind (a dropdown, a checkbox, a colour…); everything else is layout or a button.
FIELD_KINDS = {'enum', 'bool', 'color', 'float', 'int', 'text', 'pointer', 'vector', 'link'}


def flat_fields(blocks):
    """Every field in a tab, by id: what a lesson step can point at and what the app compares."""
    found = {}

    def walk(items):
        for item in items:
            if item.get('kind') in FIELD_KINDS:
                found[item['id']] = item
            for key in ('items', 'header'):
                if isinstance(item.get(key), list):
                    walk(item[key])
    walk(blocks)
    return found
