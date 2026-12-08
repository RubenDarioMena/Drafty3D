// Properties editor (right column) and the 3D Viewport sidebar (N panel), laid out like
// Blender 5.3. Editable fields go through engine commands; tabs whose data Forma does not
// have (render, output, world…) keep Blender's panels but show their fields disabled.
import { el, iconEl, button, openMenu, setTip } from './ui.js';
import { numField, vectorRows, propRow, checkbox, dropdown, textField, panel, note } from './widgets.js';
import { paramControls, modifierDescriptors } from '../forma-ui/params.js';
import { modifierStack } from '../forma-ui/engine-gaps.js';
import { objectTransform, meshData } from './engine-reads.js';
import { choiceDescriptors, isObjectChoice } from './modifier-choices.js';

const RAD = Math.PI / 180;
const OFF = { title: 'Not available in Forma', description: 'Kept to match Blender’s layout.' };

export const PROPERTY_TABS = [
  { id: 'tool', icon: 'tabTool', label: 'Tool', group: 0 },
  { id: 'render', icon: 'tabRender', label: 'Render', group: 1 },
  { id: 'output', icon: 'tabOutput', label: 'Output', group: 1 },
  { id: 'view_layer', icon: 'tabViewLayer', label: 'View Layer', group: 1 },
  { id: 'scene', icon: 'tabScene', label: 'Scene', group: 1 },
  { id: 'world', icon: 'tabWorld', label: 'World', group: 1 },
  { id: 'collection', icon: 'tabCollection', label: 'Collection', group: 2, needsObject: true },
  { id: 'object', icon: 'tabObject', label: 'Object', group: 3, needsObject: true },
  { id: 'modifiers', icon: 'tabModifiers', label: 'Modifiers', group: 3, needsObject: true },
  { id: 'particles', icon: 'tabParticles', label: 'Particles', group: 3, needsObject: true },
  { id: 'physics', icon: 'tabPhysics', label: 'Physics', group: 3, needsObject: true },
  { id: 'constraints', icon: 'tabConstraints', label: 'Object Constraint', group: 3, needsObject: true },
  { id: 'data', icon: 'tabData', label: 'Data', group: 3, needsObject: true },
  { id: 'material', icon: 'tabMaterial', label: 'Material', group: 3, needsObject: true },
  { id: 'texture', icon: 'tabTexture', label: 'Texture', group: 4 },
];

const MODIFIER_GROUPS = {
  Edit: ['DATA_TRANSFER', 'UV_PROJECT', 'UV_WARP', 'VERTEX_WEIGHT_EDIT', 'VERTEX_WEIGHT_MIX', 'VERTEX_WEIGHT_PROXIMITY'],
  Generate: ['ARRAY', 'BEVEL', 'BOOLEAN', 'BUILD', 'DECIMATE', 'EDGE_SPLIT', 'MASK', 'MIRROR', 'REMESH', 'SCREW', 'SKIN', 'SOLIDIFY', 'SUBSURF', 'TRIANGULATE', 'WELD', 'WIREFRAME'],
  Deform: ['CAST', 'CURVE', 'DISPLACE', 'HOOK', 'LAPLACIANDEFORM', 'LATTICE', 'MESH_DEFORM', 'SHRINKWRAP', 'SIMPLE_DEFORM', 'SMOOTH', 'CORRECTIVE_SMOOTH', 'LAPLACIANSMOOTH', 'SURFACE_DEFORM', 'WARP', 'WAVE'],
  Normals: ['NORMAL_EDIT', 'WEIGHTED_NORMAL', 'SMOOTH_BY_ANGLE'],
};

const disabledRow = (label, value) => propRow(label, el('div', { className: 'bl-num is-disabled' }, el('span', { className: 'bl-num-text', textContent: value })));
const disabledDrop = (label, value) => propRow(label, dropdown(value, [{ id: value, label: value }], null, { disabled: true }));
const placeholders = (prefix, titles) => titles.map(title => panel(`${prefix}:${title}`, title, () => note('Not available in Forma yet.'), { open: false }));

/** Transform panel content shared by the Object tab and the sidebar's Item tab. */
function transformPanelContent(ctx, { dimensions = false } = {}) {
  const t = objectTransform(ctx.engine);
  if (!t) return [note('No active object.')];
  const loc = vectorRows('Location', t.location, { unit: 'LENGTH', precision: 4, onChange: (axis, v, phase) => ctx.editTransform('location', axis, v, phase) });
  const rot = vectorRows('Rotation', t.rotation, { unit: 'ROTATION', precision: 3, onChange: (axis, v, phase) => ctx.editTransform('rotation', axis, v, phase) });
  const scale = vectorRows('Scale', t.scale, { precision: 3, step: 0.01, onChange: (axis, v, phase) => ctx.editTransform('scale', axis, v, phase) });
  const mode = el('div', { className: 'bl-row-gap' }, propRow('Mode', dropdown('XYZ', [{ id: 'XYZ', label: 'XYZ Euler' }], null, { disabled: true, tip: OFF }), { decorators: true }));
  const nodes = [loc, el('div', { className: 'bl-vector-gap' }), rot, mode, scale];
  let dims = null;
  if (dimensions) {
    const d = ctx.dimensions();
    if (d) {
      dims = vectorRows('Dimensions', d, { unit: 'LENGTH', precision: 3, decorators: false, onChange: (axis, v, phase) => ctx.editDimension(axis, v, phase) });
      nodes.push(el('div', { className: 'bl-vector-gap' }), dims);
    }
  }
  const refresh = () => {
    const next = objectTransform(ctx.engine);
    if (!next) return;
    loc.update(next.location); rot.update(next.rotation); scale.update(next.scale);
    if (dims) { const d = ctx.dimensions(); if (d) dims.update(d); }
  };
  return Object.assign(nodes, { refresh });
}

function medianContent(ctx) {
  const median = ctx.editMedian();
  if (!median) return Object.assign([note('Nothing selected.')], { refresh() {} });
  const label = median.count === 1 ? 'Vertex' : 'Median';
  const rows = vectorRows(label, median.point, { unit: 'LENGTH', precision: 4, decorators: false,
    onChange: (axis, v, phase) => ctx.editMedianAxis(axis, v, phase) });
  const space = el('div', { className: 'bl-seg bl-seg-wide' }, [
    el('button', { type: 'button', className: 'bl-seg-btn', textContent: 'Global', attrs: { 'aria-pressed': 'true' } }),
    el('button', { type: 'button', className: 'bl-seg-btn', textContent: 'Local', disabled: true }),
  ]);
  return Object.assign([rows, el('div', { className: 'bl-vector-gap' }), space], { refresh: () => { const m = ctx.editMedian(); if (m) rows.update(m.point); } });
}

// ── Properties editor tabs ──────────────────────────────────────────────────
const TABS = {
  tool(ctx) {
    const tool = ctx.activeTool();
    return [
      el('div', { className: 'bl-props-title' }, [iconEl(tool.icon), el('span', { textContent: tool.label })]),
      panel('tool:options', 'Options', () => [
        el('div', { className: 'bl-prop-sub', textContent: 'Transform' }),
        propRow('Affect Only', el('div', { className: 'bl-checks' }, [
          checkbox('Origins', false, null, { disabled: true, tip: OFF }),
          checkbox('Locations', false, null, { disabled: true, tip: OFF }),
          checkbox('Parents', false, null, { disabled: true, tip: OFF }),
        ])),
      ]),
      panel('tool:workspace', 'Workspace', () => [
        disabledDrop('Mode', ctx.snap().mode === 'EDIT' ? 'Edit Mode' : 'Object Mode'),
        propRow('', checkbox('Filter Add-ons', false, null, { disabled: true, tip: OFF })),
      ], { open: false }),
    ];
  },
  render: () => [
    disabledDrop('Render Engine', 'Forma Viewport'),
    note('Forma draws the viewport only; it does not render images. These panels mirror Blender’s Render tab.'),
    ...placeholders('render', ['Sampling', 'Lighting', 'Color', 'Options', 'Film', 'Performance', 'Grease Pencil', 'Freestyle', 'Color Management']),
  ],
  output: () => [
    panel('output:format', 'Format', () => [disabledRow('Resolution X', '1920 px'), disabledRow('Y', '1080 px'), disabledRow('%', '100%'), el('div', { className: 'bl-vector-gap' }), disabledDrop('Frame Rate', '24 fps')]),
    panel('output:range', 'Frame Range', () => [disabledRow('Frame Start', '1'), disabledRow('End', '250'), disabledRow('Step', '1')]),
    ...placeholders('output', ['Stereoscopy', 'Output', 'Metadata', 'Post Processing']),
  ],
  view_layer: () => [
    panel('vl:layer', 'View Layer', () => [propRow('Use for Rendering', checkbox('', true, null, { disabled: true })), propRow('Render Single Layer', checkbox('', false, null, { disabled: true }))]),
    ...placeholders('vl', ['Passes', 'Filter', 'Light Groups', 'Shader AOV']),
  ],
  scene: () => [
    panel('scene:scene', 'Scene', () => [disabledDrop('Camera', '—'), disabledDrop('Background Scene', '—'), disabledDrop('Active Clip', '—')]),
    panel('scene:units', 'Units', () => [disabledDrop('Unit System', 'Metric'), disabledRow('Unit Scale', '1.000000'), checkbox('Separate Units', false, null, { disabled: true }), disabledDrop('Rotation', 'Degrees'), disabledDrop('Length', 'Meters')]),
    ...placeholders('scene', ['Gravity', 'Simulation', 'Keying Sets', 'Audio', 'Rigid Body World', 'Animation', 'Custom Properties']),
  ],
  world: () => [
    el('div', { className: 'bl-props-title' }, [iconEl('tabWorld'), el('span', { textContent: 'World' })]),
    panel('world:surface', 'Surface', () => [propRow('Color', el('div', { className: 'bl-swatch', style: 'background:#3d3d3d' })), disabledRow('Strength', '1.000')]),
    ...placeholders('world', ['Volume', 'Mist Pass', 'Viewport Display', 'Custom Properties']),
  ],
  collection(ctx) {
    const s = ctx.snap();
    const object = s.objects.find(o => o.name === s.active);
    const name = object?.collections?.[0] ?? 'Scene Collection';
    return [
      el('div', { className: 'bl-props-title' }, [iconEl('tabCollection'), el('span', { textContent: name })]),
      panel('coll:restrictions', 'Restrictions', () => [checkbox('Selectable', true, null, { disabled: true }), checkbox('Disable in Renders', false, null, { disabled: true }), checkbox('Holdout', false, null, { disabled: true }), checkbox('Indirect Only', false, null, { disabled: true })]),
      ...placeholders('coll', ['Instancing', 'Exporters', 'Line Art', 'Custom Properties']),
    ];
  },

  object(ctx) {
    const s = ctx.snap();
    const transform = transformPanelContent(ctx);
    const t = objectTransform(ctx.engine);
    const nodes = [
      el('div', { className: 'bl-props-crumb' }, [iconEl('tabObject'), textField(s.active, value => ctx.renameActive(value))]),
      panel('object:transform', 'Transform', () => [...transform, el('div', { className: 'bl-subpanel' }, panel('object:delta', 'Delta Transform', () => note('Not available in Forma.'), { open: false }))]),
      ...placeholders('object', ['Relations']),
      panel('object:collections', 'Collections', () => {
        const object = s.objects.find(o => o.name === s.active);
        return (object?.collections ?? []).map(name => el('div', { className: 'bl-list-row' }, [iconEl('collection'), el('span', { textContent: name ?? 'Scene Collection' })]));
      }, { open: false }),
      ...placeholders('object', ['Instancing', 'Motion Paths']),
      panel('object:shading', 'Shading', () => [
        button({ label: 'Shade Smooth', className: 'bl-wide', onClick: () => ctx.run('object.shade_smooth') }),
        button({ label: 'Shade Auto Smooth', className: 'bl-wide', onClick: () => ctx.run('object.shade_auto_smooth') }),
        button({ label: 'Shade Flat', className: 'bl-wide', onClick: () => ctx.run('object.shade_flat') }),
      ], { open: false }),
      panel('object:visibility', 'Visibility', () => [
        checkbox('Selectable', true, null, { disabled: true, tip: OFF }),
        el('div', { className: 'bl-prop-sub', textContent: 'Show In' }),
        checkbox('Viewports', !t?.hidden, value => ctx.setHidden(s.active, !value)),
        checkbox('Renders', true, null, { disabled: true, tip: OFF }),
      ], { open: false }),
      ...placeholders('object', ['Viewport Display', 'Line Art', 'Animation', 'Custom Properties']),
    ];
    return Object.assign(nodes, { refresh: transform.refresh });
  },

  modifiers(ctx) {
    const typeParam = ctx.engine.describeCommand('object.modifier_add').params.find(p => p.id === 'type');
    const labels = new Map(typeParam.enumItems.map(item => [item.id, item.label || item.id]));
    const addButton = el('button', { type: 'button', className: 'bl-dropdown bl-add-modifier' }, [
      el('span', { className: 'bl-dropdown-label', textContent: 'Add Modifier' }), iconEl('dropdown', 'bl-icon bl-caret')]);
    addButton.addEventListener('click', () => openMenu(Object.entries(MODIFIER_GROUPS).map(([group, types]) => ({
      label: group, submenu: () => types.map(type => labels.has(type)
        ? { label: labels.get(type), icon: 'wrench', action: () => ctx.run('object.modifier_add', { type }, { open: false }) }
        : { label: type.split('_').map(w => w[0] + w.slice(1).toLowerCase()).join(' '), disabled: true, tip: OFF }),
    })).concat([{ label: 'Physics', disabled: true, tip: OFF }]), addButton));
    const stack = modifierStack(ctx.engine);
    const header = el('div', { className: 'bl-props-crumb' }, [iconEl('tabObject'), el('span', { className: 'bl-crumb-text', textContent: ctx.snap().active })]);
    const nodes = [header, el('div', { className: 'bl-row-pad' }, addButton)];
    if (ctx.snap().mode === 'EDIT') nodes.push(note('Modifier commands run in Object Mode in Forma (Blender also allows Edit Mode). Press Tab to leave Edit Mode.'));
    for (const m of stack) {
      // By name: Forma finds modifiers by type for some commands but only by name for others (move, copy).
      const ref = { modifier: m.name ?? m.type };
      const extra = el('span', { className: 'bl-panel-extra' }, [
        button({ icon: 'view3d', title: 'Display modifier in viewport', pressed: m.visible, className: 'bl-toggle', onClick: () => ctx.run('object.modifier_toggle', ref, { open: false }) }),
        button({ icon: 'tabRender', title: 'Use modifier during render', pressed: true, className: 'bl-toggle', disabled: true }),
        button({ icon: 'dropdown', title: 'Extra operations', className: 'bl-toggle', onClick: event => openMenu([
          { label: 'Apply', shortcut: 'Ctrl A', action: () => ctx.run('object.modifier_apply', ref, { open: false }) },
          { label: 'Duplicate', shortcut: 'Shift D', disabled: !ctx.has('object.modifier_copy'), action: () => ctx.run('object.modifier_copy', ref, { open: false }) },
          { label: 'Copy to Selected', disabled: !ctx.has('object.modifier_copy_to_selected'), action: () => ctx.run('object.modifier_copy_to_selected', ref, { open: false }) },
          { separator: true },
          { label: 'Move to First', action: () => ctx.run('object.modifier_move_to_index', { ...ref, index: 0 }, { open: false }) },
          { label: 'Move to Last', action: () => ctx.run('object.modifier_move_to_index', { ...ref, index: stack.length - 1 }, { open: false }) },
          { label: 'Move Up', action: () => ctx.run('object.modifier_move_up', ref, { open: false }) },
          { label: 'Move Down', action: () => ctx.run('object.modifier_move_down', ref, { open: false }) },
        ], event.currentTarget) }),
        button({ icon: 'close', title: 'Delete modifier', className: 'bl-toggle', onClick: () => ctx.run('object.modifier_remove', ref, { open: false }) }),
      ]);
      const title = labels.get(m.type) ?? m.type;
      const body = () => {
        // Menus and object fields (Boolean's Object, Simple Deform's Axis…) come from Blender's UI.
        const others = ctx.snap().objects.map(o => o.name).filter(name => name !== ctx.snap().active);
        const descriptors = [...modifierDescriptors(m.properties), ...choiceDescriptors(m, others)];
        const controls = paramControls(descriptors, m.properties, (property, value) =>
          ctx.setModifierProperty(ref, property, value === '' && isObjectChoice(m.type, property) ? null : value));
        return [el('div', { className: 'bl-params' }, controls)];
      };
      const card = panel(`mod:${m.index}:${m.type}`, title, body, { headerExtra: el('span', { className: 'bl-mod-head' }, [iconEl('wrench'), extra]), className: `bl-modifier${m.visible ? '' : ' is-off'}` });
      nodes.push(card);
    }
    if (stack.some((m, i) => stack.findIndex(n => n.type === m.type) !== i)) nodes.push(note('Two modifiers share a type: edits go to the first one until the engine names modifiers (gap C2).'));
    return nodes;
  },

  particles: () => [el('div', { className: 'bl-list-empty' }), el('div', { className: 'bl-row-pad' }, button({ label: 'New', icon: 'add', disabled: true, tip: OFF }))],
  physics: () => [el('div', { className: 'bl-grid-buttons' }, ['Force Field', 'Collision', 'Cloth', 'Dynamic Paint', 'Soft Body', 'Fluid', 'Rigid Body', 'Rigid Body Constraint']
    .map(label => button({ label, icon: 'add', disabled: true, tip: OFF })))],
  constraints: () => [el('div', { className: 'bl-row-pad' }, dropdown('add', [{ id: 'add', label: 'Add Object Constraint' }], null, { disabled: true, tip: OFF }))],

  data(ctx) {
    const data = meshData(ctx.engine);
    const s = ctx.snap();
    if (!data) return [note('The active object has no mesh data.')];
    const list = (items, active, iconName, empty) => el('div', { className: 'bl-uilist' }, items.length
      ? items.map((name, index) => el('div', { className: `bl-list-row${index === active ? ' is-active' : ''}` }, [iconEl(iconName), el('span', { textContent: name })]))
      : [el('div', { className: 'bl-list-row is-empty', textContent: empty })]);
    const side = (add, remove) => el('div', { className: 'bl-uilist-side' }, [
      button({ icon: 'add', title: 'Add', className: 'bl-tool-sm', onClick: add, disabled: !add }),
      button({ label: '−', title: 'Remove', className: 'bl-tool-sm', onClick: remove, disabled: !remove }),
    ]);
    return [
      el('div', { className: 'bl-props-crumb' }, [iconEl('tabData'), textField(s.active, null, { disabled: true })]),
      panel('data:vgroups', 'Vertex Groups', () => [el('div', { className: 'bl-uilist-wrap' }, [list(data.vertexGroups, data.activeVertexGroup, 'meshData', ''),
        side(() => ctx.run('object.vertex_group_add', {}, { open: false }), data.vertexGroups.length ? () => ctx.run('object.vertex_group_remove', {}, { open: false }) : null)]),
        s.mode === 'EDIT' && data.vertexGroups.length ? el('div', { className: 'bl-inline' }, [
          button({ label: 'Assign', onClick: () => ctx.run('object.vertex_group_assign', {}, { open: false }) }),
          button({ label: 'Remove', onClick: () => ctx.run('object.vertex_group_remove_from', {}, { open: false }) }),
          button({ label: 'Select', onClick: () => ctx.run('object.vertex_group_select', {}, { open: false }) }),
          button({ label: 'Deselect', onClick: () => ctx.run('object.vertex_group_deselect', {}, { open: false }) }),
        ]) : null]),
      panel('data:shapekeys', 'Shape Keys', () => [el('div', { className: 'bl-uilist-wrap' }, [
        list(data.shapeKeys.map(key => key.name), data.activeShapeKey, 'tabData', ''),
        side(() => ctx.run('object.shape_key_add', {}, { open: false }), data.shapeKeys.length ? () => ctx.run('object.shape_key_remove', {}, { open: false }) : null)])]),
      panel('data:uvmaps', 'UV Maps', () => [el('div', { className: 'bl-uilist-wrap' }, [
        list(data.uvMaps, data.uvMaps.indexOf(data.activeUV), 'tabTexture', ''),
        side(() => ctx.run('mesh.uv_texture_add', {}, { open: false }), data.uvMaps.length ? () => ctx.run('mesh.uv_texture_remove', {}, { open: false }) : null)])]),
      ...placeholders('data', ['Color Attributes', 'Attributes', 'Normals', 'Texture Space', 'Remesh', 'Geometry Data', 'Custom Properties']),
    ];
  },

  material(ctx) {
    const data = meshData(ctx.engine);
    const slots = data?.materials ?? [];
    const active = slots[data?.activeMaterial ?? 0];
    const rows = el('div', { className: 'bl-uilist' }, slots.length ? slots.map((slot, index) => el('div', { className: `bl-list-row${index === data.activeMaterial ? ' is-active' : ''}` }, [
      iconEl('material'), el('span', { textContent: slot?.name ?? '' })])) : [el('div', { className: 'bl-list-row is-empty' })]);
    const side = el('div', { className: 'bl-uilist-side' }, [
      button({ icon: 'add', title: 'Add Material Slot', className: 'bl-tool-sm', onClick: () => ctx.run('object.material_slot_add', {}, { open: false }) }),
      button({ label: '−', title: 'Remove Material Slot', className: 'bl-tool-sm', disabled: !slots.length, onClick: () => ctx.run('object.material_slot_remove', {}, { open: false }) }),
    ]);
    const nodes = [el('div', { className: 'bl-uilist-wrap' }, [rows, side])];
    if (ctx.snap().mode === 'EDIT' && slots.length) nodes.push(el('div', { className: 'bl-inline' }, [
      button({ label: 'Assign', onClick: () => ctx.run('object.material_slot_assign', {}, { open: false }) }),
      button({ label: 'Select', onClick: () => ctx.run('object.material_slot_select', {}, { open: false }) }),
      button({ label: 'Deselect', onClick: () => ctx.run('object.material_slot_deselect', {}, { open: false }) }),
    ]));
    nodes.push(el('div', { className: 'bl-row-pad' }, active
      ? textField(active.name, null, { disabled: true, icon: 'material' })
      : button({ label: 'New', icon: 'add', className: 'bl-wide is-primary', onClick: () => ctx.run('material.new', {}, { open: false }) })));
    if (active) {
      const color = (active.baseColor ?? [0.8, 0.8, 0.8, 1]).slice(0, 3).map(v => Math.round(Math.min(1, Math.max(0, v)) ** (1 / 2.2) * 255));
      nodes.push(
        panel('mat:preview', 'Preview', () => [el('div', { className: 'bl-mat-preview', style: `--mat:rgb(${color.join(',')})` })], { open: false }),
        panel('mat:surface', 'Surface', () => [
          disabledDrop('Surface', 'Principled BSDF'),
          propRow('Base Color', el('div', { className: 'bl-swatch', style: `background:rgb(${color.join(',')})` })),
          disabledRow('Metallic', (active.metallic ?? 0).toFixed(3)),
          disabledRow('Roughness', (active.roughness ?? 0.5).toFixed(3)),
          disabledRow('Alpha', (active.alpha ?? 1).toFixed(3)),
          note('Material values are read-only: the engine has no command to edit them yet (gap C3).'),
        ]),
        ...placeholders('mat', ['Volume', 'Displacement', 'Settings', 'Line Art', 'Viewport Display', 'Custom Properties']),
      );
    }
    return nodes;
  },
  texture: () => [el('div', { className: 'bl-row-pad' }, button({ label: 'New', icon: 'add', className: 'bl-wide', disabled: true, tip: OFF }))],
};

export function renderPropertiesTab(ctx, tab) {
  return (TABS[tab] ?? TABS.object)(ctx);
}

// ── Sidebar (N panel) ───────────────────────────────────────────────────────
export const SIDEBAR_TABS = ['Item', 'Tool', 'View'];

export function renderSidebarTab(ctx, tab) {
  const s = ctx.snap();
  if (tab === 'Item') {
    if (!s.active) return [note('No active object.')];
    if (s.mode === 'EDIT') {
      const median = medianContent(ctx);
      return Object.assign([panel('side:transform-edit', 'Transform', () => median)], { refresh: median.refresh });
    }
    const transform = transformPanelContent(ctx, { dimensions: true });
    return Object.assign([panel('side:transform', 'Transform', () => transform)], { refresh: transform.refresh });
  }
  if (tab === 'Tool') {
    const tool = ctx.activeTool();
    return [panel('side:tool', 'Active Tool', () => [el('div', { className: 'bl-props-title' }, [iconEl(tool.icon), el('span', { textContent: tool.label })])]),
      panel('side:options', 'Options', () => [checkbox('Auto Merge Vertices', false, null, { disabled: true, tip: OFF }), checkbox('Mirror X', false, null, { disabled: true, tip: OFF })], { open: false }),
      panel('side:workspace', 'Workspace', () => [disabledDrop('Mode', s.mode === 'EDIT' ? 'Edit Mode' : 'Object Mode')], { open: false })];
  }
  const view = ctx.view;
  const focal = numField({ value: ctx.focalLength(), unit: 'NONE', precision: 0, step: 1, min: 1, max: 5000, label: 'Focal Length',
    onChange: v => ctx.setFocalLength(v) });
  const clipStart = numField({ value: view.state.near, unit: 'LENGTH', precision: 3, step: 0.01, min: 1e-6, label: 'Clip Start', onChange: v => ctx.setClip(v, null) });
  const clipEnd = numField({ value: view.state.far, unit: 'LENGTH', precision: 0, step: 1, min: 1, label: 'End', onChange: v => ctx.setClip(null, v) });
  const cursor = vectorRows('Location', s.cursor, { unit: 'LENGTH', precision: 4, decorators: false, disabled: true, onChange: () => {} });
  return [
    panel('side:view', 'View', () => [
      propRow('Focal Length', focal), propRow('Clip Start', clipStart), propRow('End', clipEnd),
      el('div', { className: 'bl-vector-gap' }),
      propRow('Local Camera', checkbox('', false, null, { disabled: true, tip: OFF })),
      propRow('', checkbox('Render Region', false, null, { disabled: true, tip: OFF })),
      panel('side:viewlock', 'View Lock', () => note('Not available in Forma.'), { open: false, className: 'bl-subpanel' }),
    ]),
    panel('side:cursor', '3D Cursor', () => [cursor, note('The engine has no command to move the 3D Cursor yet.')], { open: false }),
    panel('side:collections', 'Collections', () => [checkbox('Local Collections', false, null, { disabled: true, tip: OFF })], { open: false }),
    panel('side:annotations', 'Annotations', () => note('Not available in Forma.'), { open: false }),
  ];
}

export { setTip };
