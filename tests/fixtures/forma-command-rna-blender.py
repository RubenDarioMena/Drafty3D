"""Regenerate Forma operator metadata with Blender 5.3 in background mode."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

import bpy


ROOT = Path(__file__).resolve().parents[2]


def command_ids():
    source = """
        import { formaCommands } from './learn/src/forma/commands.js';
        console.log(JSON.stringify(formaCommands.map(command => command.id)));
    """
    return sorted(json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', source], cwd=ROOT, text=True)))


def read_property(prop):
    is_enum = prop.type == 'ENUM'
    is_flag = is_enum and prop.is_enum_flag
    if is_flag:
        default = sorted(prop.default_flag)
    elif getattr(prop, 'is_array', False):
        default = list(prop.default_array)
    else:
        default = getattr(prop, 'default', None)
    result = dict(
        identifier=prop.identifier, name=prop.name, description=prop.description,
        type=prop.type, subtype=prop.subtype, unit=prop.unit, default=default,
        hard_min=getattr(prop, 'hard_min', None), hard_max=getattr(prop, 'hard_max', None),
        soft_min=getattr(prop, 'soft_min', None), soft_max=getattr(prop, 'soft_max', None),
        step=getattr(prop, 'step', None), precision=getattr(prop, 'precision', None),
        array_length=getattr(prop, 'array_length', 0),
        enum_items=[dict(identifier=item.identifier, name=item.name, description=item.description)
                    for item in prop.enum_items_static if item.identifier] if is_enum else [],
        is_enum_flag=is_flag, is_hidden=prop.is_hidden, is_skip_save=prop.is_skip_save,
    )
    if prop.type == 'POINTER' and '_OT_' in prop.fixed_type.identifier:
        result['properties'] = read_properties(prop.fixed_type)
    return result


def read_properties(rna):
    return [read_property(prop) for prop in rna.properties if prop.identifier != 'rna_type']


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def main():
    assert bpy.app.version[:2] == (5, 3), bpy.app.version_string
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'learn/src/forma/command-rna-data.js')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    lines = [
        '// Generated from Blender 5.3 RNA by tests/fixtures/forma-command-rna-blender.py.',
        'export default {',
    ]
    for command_id in command_ids():
        group, name = command_id.split('.')
        operators = getattr(bpy.ops, group)
        if name not in dir(operators):
            continue
        rna = getattr(operators, name).get_rna_type()
        lines.append(f'  {dump(command_id)}: {{ name: {dump(rna.name)}, '
                     f'description: {dump(rna.description)}, properties: [')
        lines.extend(f'    {dump(prop)},' for prop in read_properties(rna))
        lines.append('  ] },')
    lines.append('};')
    args.output.write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
