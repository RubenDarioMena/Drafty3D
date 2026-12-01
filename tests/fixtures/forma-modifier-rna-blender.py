"""Regenerate Forma modifier metadata with Blender 5.3 in background mode."""

import argparse
import json
import runpy
import subprocess
import sys
from pathlib import Path

import bpy

shared = runpy.run_path(str(Path(__file__).with_name('forma-command-rna-blender.py')))
ROOT, dump, read_property = (shared[key] for key in ('ROOT', 'dump', 'read_property'))


def main():
    assert bpy.app.version[:2] == (5, 3), bpy.app.version_string
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'learn/src/forma/modifier-rna-data.js')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    source = """import { modifierTypes } from './learn/src/modifiers/stack.js';
                console.log(JSON.stringify(modifierTypes));"""
    types = json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', source], cwd=ROOT, text=True))
    base = bpy.types.Modifier.bl_rna
    native = base.properties['type'].enum_items.keys()
    obj = bpy.context.active_object
    lines = ['// Generated from Blender 5.3 RNA by tests/fixtures/forma-modifier-rna-blender.py.',
             'export default {']
    for kind in sorted(types):
        modifier = obj.modifiers.new(kind, kind) if kind in native else None
        properties = modifier.bl_rna.properties if modifier else base.properties
        lines.append(f'  {dump(kind)}: [')
        for prop in properties:
            if prop.identifier in base.properties and prop.identifier not in ('name', 'show_render', 'show_viewport'):
                continue
            if prop.is_readonly or prop.type not in ('BOOLEAN', 'ENUM', 'INT', 'FLOAT', 'STRING', 'POINTER'):
                continue
            lines.append(f'    {dump(read_property(prop))},')
        lines.append('  ],')
        if modifier:
            obj.modifiers.remove(modifier)
    lines.append('};')
    args.output.write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
