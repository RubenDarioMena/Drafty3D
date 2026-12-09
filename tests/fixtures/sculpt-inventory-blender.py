"""Inventory of Blender 5.3's Sculpt Mode, read from the running app in background mode.

Lists what Sculpt Mode offers, without reading Blender's source: the toolbar tools, the
essential brush assets with the settings that differ between them, the sculpt and paint
operators with their parameters, and the Sculpt keymap. The output is the checklist Forma
implements against (docs/learn/forma-sculpt.md).

    learn/pipeline/.blender/blender-5.3.0-linux-x64/blender -b --factory-startup \
      --python tests/fixtures/sculpt-inventory-blender.py -- --output tests/fixtures/sculpt-inventory.json
"""

import argparse
import json
import os
import sys
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[2]
BRUSH_FILE = 'essentials_brushes-mesh_sculpt.blend'
# Brush settings that tell the essential brushes apart (the rest are shared defaults).
BRUSH_FIELDS = [
    'sculpt_brush_type', 'direction', 'strength', 'size', 'unprojected_size', 'use_locked_size',
    'curve_distance_falloff_preset', 'falloff_shape', 'normal_radius_factor', 'hardness', 'auto_smooth_factor',
    'topology_rake_factor', 'plane_offset', 'plane_trim', 'use_plane_trim', 'plane_height', 'plane_depth',
    'use_plane_height', 'use_plane_depth', 'stabilize_normal', 'stabilize_plane', 'plane_inversion_mode',
    'tip_roundness', 'tip_scale_x', 'crease_pinch_factor', 'pose_deform_type', 'elastic_deform_type',
    'deform_target', 'snake_hook_deform_type', 'smooth_deform_type', 'mask_tool', 'use_frontface',
    'use_original_normal', 'use_original_plane', 'sculpt_plane', 'stroke_method', 'spacing',
    'use_space_attenuation', 'use_pressure_strength', 'use_pressure_size', 'area_radius_factor',
    'cloth_deform_type', 'boundary_deform_type', 'use_automasking_topology', 'use_automasking_face_sets',
    'use_automasking_boundary_edges',
]


def read_property(prop):
    is_enum = prop.type == 'ENUM'
    is_flag = is_enum and prop.is_enum_flag
    if is_flag:
        default = sorted(prop.default_flag)
    elif getattr(prop, 'is_array', False):
        default = list(prop.default_array)
    else:
        default = getattr(prop, 'default', None)
    return dict(
        identifier=prop.identifier, name=prop.name, description=prop.description, type=prop.type,
        subtype=prop.subtype, unit=prop.unit, default=default,
        hard_min=getattr(prop, 'hard_min', None), hard_max=getattr(prop, 'hard_max', None),
        soft_min=getattr(prop, 'soft_min', None), soft_max=getattr(prop, 'soft_max', None),
        array_length=getattr(prop, 'array_length', 0),
        enum_items=[dict(identifier=item.identifier, name=item.name, description=item.description)
                    for item in prop.enum_items_static if item.identifier] if is_enum else [],
        is_enum_flag=is_flag, is_hidden=prop.is_hidden,
    )


def operators(prefixes):
    found = {}
    for prefix in prefixes:
        module = getattr(bpy.ops, prefix)
        for name in dir(module):
            if name.startswith('_'):
                continue
            rna = getattr(module, name).get_rna_type()
            found[f'{prefix}.{name}'] = dict(
                name=rna.name, description=rna.description,
                properties=[read_property(prop) for prop in rna.properties if prop.identifier != 'rna_type'])
    return found


def toolbar():
    from bl_ui.space_toolsystem_toolbar import VIEW3D_PT_tools_active as tools
    groups = []
    for item in tools._tools['SCULPT']:
        if item is None:
            groups.append(None)
            continue
        # A group is a plain tuple; a ToolDef is a namedtuple and stands alone.
        entries = item if type(item) is tuple else (item,)
        group = []
        for entry in entries:
            if callable(entry):
                # Generated entries (the brush tool) depend on context; record them by name.
                group.append(dict(idname=getattr(entry, '__name__', 'generated'), label='', operator=None))
                continue
            keymap = entry.keymap[0] if entry.keymap else None
            group.append(dict(idname=entry.idname, label=entry.label, description=str(entry.description or ''),
                              operator=getattr(entry, 'operator', None), keymap=keymap))
        groups.append(group)
    return groups


def brushes():
    path = os.path.join(bpy.utils.system_resource('DATAFILES'), 'assets', 'brushes', BRUSH_FILE)
    with bpy.data.libraries.load(path, assets_only=True, link=False) as (source, loaded):
        loaded.brushes = list(source.brushes)
    result = []
    for brush in loaded.brushes:
        if not brush or not brush.use_paint_sculpt:
            continue
        settings = {}
        for field in BRUSH_FIELDS:
            if hasattr(brush, field):
                value = getattr(brush, field)
                settings[field] = list(value) if hasattr(value, '__len__') and not isinstance(value, str) else value
        tags = list(brush.asset_data.tags.keys()) if brush.asset_data else []
        catalog = brush.asset_data.catalog_simple_name if brush.asset_data else ''
        result.append(dict(name=brush.name, catalog=catalog, tags=tags, settings=settings))
    return sorted(result, key=lambda item: item['name'])


def default_keymap_data():
    # Background mode loads no key configuration; ask Blender's default keymap generator instead.
    import importlib.util
    path = os.path.join(bpy.utils.system_resource('SCRIPTS'), 'presets', 'keyconfig', 'keymap_data',
                        'blender_default.py')
    spec = importlib.util.spec_from_file_location('blender_default', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.generate_keymaps(module.Params())


def keymap():
    """Sculpt Mode's keys and each sculpt tool's own keys, from Blender's default keymap."""
    entries = []
    for name, _space, data in default_keymap_data():
        if name not in ('Sculpt', 'Paint Stroke Modal') and not name.startswith('3D View Tool: Sculpt'):
            continue
        for operator, event, settings in data['items']:
            props = dict(settings.get('properties', [])) if settings else {}
            entries.append(dict(keymap=name, operator=operator, type=event.get('type'), value=event.get('value'),
                                ctrl=bool(event.get('ctrl')), shift=bool(event.get('shift')), alt=bool(event.get('alt')),
                                properties={key: value if isinstance(value, (int, float, str, bool)) else str(value)
                                            for key, value in props.items()}))
    return entries


def main():
    assert bpy.app.version[:2] == (5, 3), bpy.app.version_string
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'tests/fixtures/sculpt-inventory.json')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    inventory = dict(
        blender=bpy.app.version_string,
        toolbar=toolbar(), brushes=brushes(),
        operators=operators(['sculpt', 'paint']),
        remesh={key: read_property(bpy.types.Mesh.bl_rna.properties[key]) for key in
                ['remesh_voxel_size', 'remesh_voxel_adaptivity', 'use_remesh_fix_poles',
                 'use_remesh_preserve_volume', 'use_remesh_preserve_attributes']},
        keymap=keymap(),
    )
    args.output.write_text(json.dumps(inventory, ensure_ascii=False, indent=1, default=str) + '\n')
    print(f'sculpt inventory: {len(inventory["brushes"])} brushes, '
          f'{sum(len(g) for g in inventory["toolbar"] if g)} tools, {len(inventory["operators"])} operators, '
          f'{len(inventory["keymap"])} keys')


main()
