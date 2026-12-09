// Sculpt Mode for the desktop Blender-like UI: toolbar, tool settings, brush strokes, gestures and keymap.
// Tools, brush presets and shortcuts follow what Blender 5.3 reports about itself
// (tests/fixtures/sculpt-inventory.json); the engine side is learn/src/forma/sculpt.js.
// Desktop only: the mobile UI doesn't load this module.
import * as THREE from 'three';
import { SCULPT_BRUSHES, SCULPT_BRUSH_NAMES, gestureView } from '../forma/index.js';
import { el, iconEl, button, openMenu } from './ui.js';
import { numField, dropdown, checkbox } from './widgets.js';

const NOT_IN_FORMA = 'Not available in Forma yet.';

// Toolbar: one entry per Blender tool button; `variants` is a flyout group (Box / Lasso / Line …).
const tool = (id, label, icon, extra = {}) => ({ id, label, icon, ...extra });
export const SCULPT_TOOLS = [
  tool('brush', 'Brush', 'toolSculptBrush', { description: 'Sculpt with the brush chosen in the tool settings.' }),
  tool('paint', 'Paint', 'toolColorFilter', { unsupported: true }),
  tool('mask', 'Mask', 'toolMask', { shortcut: 'M', description: 'Paint a mask that protects the surface from brushes, filters and gestures.' }),
  tool('draw_face_sets', 'Draw Face Sets', 'toolFaceSet', { unsupported: true }),
  '|',
  { variants: [
    tool('box_mask', 'Box Mask', 'toolBoxMask', { shortcut: 'B', description: 'Drag a box to mask. Ctrl: unmask.' }),
    tool('lasso_mask', 'Lasso Mask', 'toolLassoMask', { shortcut: 'Shift Ctrl LMB', description: 'Draw a lasso to mask. Ctrl: unmask.' }),
    tool('line_mask', 'Line Mask', 'toolLineMask', { description: 'Drag a line: the side to its right is masked. Ctrl: unmask.' }),
    tool('polyline_mask', 'Polyline Mask', 'toolPolylineMask', { unsupported: true }),
  ] },
  { variants: ['Box Hide', 'Lasso Hide', 'Line Hide', 'Polyline Hide'].map(label => tool(label.toLowerCase().replace(' ', '_'), label, 'toolBoxHide', { unsupported: true })) },
  { variants: ['Box Face Set', 'Lasso Face Set', 'Line Face Set', 'Polyline Face Set'].map(label => tool(label.toLowerCase().replaceAll(' ', '_'), label, 'toolFaceSet', { unsupported: true })) },
  { variants: [
    tool('box_trim', 'Box Trim', 'toolBoxTrim', { description: 'Drag a box to cut the mesh (or add a block with Union / Join).' }),
    tool('lasso_trim', 'Lasso Trim', 'toolLassoTrim', { description: 'Draw a shape to cut through the mesh (or add it with Union / Join).' }),
    tool('line_trim', 'Line Trim', 'toolLineTrim', { description: 'Drag a line: everything to its right is cut off with a flat face.' }),
    tool('polyline_trim', 'Polyline Trim', 'toolLassoTrim', { unsupported: true }),
  ] },
  tool('line_project', 'Line Project', 'toolLineProject', { description: 'Drag a line: the surface to its right is flattened onto the line’s plane.' }),
  '|',
  tool('mesh_filter', 'Mesh Filter', 'toolMeshFilter', { description: 'Drag left or right to apply the filter to the whole unmasked mesh.' }),
  tool('cloth_filter', 'Cloth Filter', 'toolClothFilter', { unsupported: true }),
  tool('color_filter', 'Color Filter', 'toolColorFilter', { unsupported: true }),
  '|',
  tool('edit_face_set', 'Edit Face Set', 'toolEditFaceSet', { unsupported: true }),
  tool('mask_by_color', 'Mask by Color', 'toolMaskByColor', { unsupported: true }),
  '|',
  tool('move', 'Move', 'toolMove', { unsupported: true }), tool('rotate', 'Rotate', 'toolRotate', { unsupported: true }),
  tool('scale', 'Scale', 'toolScale', { unsupported: true }), tool('transform', 'Transform', 'toolTransform', { unsupported: true }),
  '|',
  tool('annotate', 'Annotate', 'toolAnnotate', { unsupported: true }),
];
const ALL_TOOLS = SCULPT_TOOLS.flatMap(entry => (entry === '|' ? [] : entry.variants ?? [entry]));
const findTool = id => ALL_TOOLS.find(item => item.id === id);

const GESTURES = {
  box_mask: { shape: 'BOX', command: 'paint.mask_box_gesture' },
  lasso_mask: { shape: 'LASSO', command: 'paint.mask_lasso_gesture' },
  line_mask: { shape: 'LINE', command: 'paint.mask_line_gesture' },
  box_trim: { shape: 'BOX', command: 'sculpt.trim_box_gesture' },
  lasso_trim: { shape: 'LASSO', command: 'sculpt.trim_lasso_gesture' },
  line_trim: { shape: 'LINE', command: 'sculpt.trim_line_gesture' },
  line_project: { shape: 'LINE', command: 'sculpt.project_line_gesture' },
};

// Blender's brush shortcuts (keymap "Sculpt", brush.asset_activate). K (Snake Hook) has no Forma brush.
const BRUSH_KEYS = { v: 'Draw', s: 'Smooth', p: 'Pinch/Magnify', i: 'Inflate/Deflate', g: 'Grab', c: 'Clay Strips', m: 'Mask' };
const BRUSH_SHIFT_KEYS = { t: 'Scrape/Fill', c: 'Crease Polish' };
// Brushes whose stroke direction can be flipped (Blender shows "Direction" for them).
const HAS_DIRECTION = new Set(['DRAW', 'DRAW_SHARP', 'CLAY_STRIPS', 'INFLATE', 'CREASE', 'PINCH', 'PLANE', 'MASK']);
const FILTER_TYPES = [['SMOOTH', 'Smooth'], ['SCALE', 'Scale'], ['INFLATE', 'Inflate'], ['SPHERE', 'Sphere'], ['RANDOM', 'Random']];

/**
 * host: { engine, view, viewport, region, run, report, snap, safely, renderChrome, hideAdjust }
 * Returns the hooks main.js calls while the active object is in Sculpt Mode.
 */
export function createSculptUI(host) {
  const { engine, view, viewport, region, snap } = host;
  const state = {
    tool: 'brush', brush: 'Draw', radius: 50, strengths: Object.fromEntries(SCULPT_BRUSH_NAMES.map(name => [name, SCULPT_BRUSHES[name].strength])),
    invert: Object.fromEntries(SCULPT_BRUSH_NAMES.map(name => [name, false])),
    mirror: [false, false, false], voxelSize: 0.1, maskValue: 1, frontFacesOnly: false, limitToSegment: false,
    trimMode: 'DIFFERENCE', extrudeMode: 'FIXED', cursorDepth: false, filterType: 'INFLATE', filterStrength: 1, filterIterations: 1,
  };
  let stroke = null;   // { session, brush, last }
  let gesture = null;  // { shape, points, ctrl, tool }
  let filter = null;   // { start, applied }
  let hover = null;

  // An SVG layer over the viewport for the brush circle and the gesture shapes.
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'bl-sculpt-overlay');
  svg.setAttribute('aria-hidden', 'true');
  region.append(svg);

  const isSculpt = () => snap().mode === 'SCULPT';
  const currentTool = () => findTool(state.tool) ?? ALL_TOOLS[0];
  const brushName = () => (state.tool === 'mask' ? 'Mask' : state.brush);

  // ── Ray casts against what the viewport draws (the evaluated mesh, as Blender sculpts on) ──────
  const raycaster = new THREE.Raycaster();
  const ndc = ([x, y]) => [(x / Math.max(1, region.clientWidth)) * 2 - 1, -((y / Math.max(1, region.clientHeight)) * 2 - 1)];
  function surfaceHit(point) {
    const entry = viewport.objects.get(snap().active);
    if (!entry) return null;
    viewport.syncCamera();
    const camera = viewport.camera;
    const [x, y] = ndc(point);
    const near = new THREE.Vector3(x, y, -1).unproject(camera);
    const far = new THREE.Vector3(x, y, 1).unproject(camera);
    raycaster.set(near, far.sub(near).normalize());
    entry.mesh.updateMatrixWorld();
    const hit = raycaster.intersectObject(entry.mesh, false)[0];
    if (!hit) return null;
    const normal = hit.face.normal.clone().transformDirection(entry.mesh.matrixWorld);
    // Brush radius: Blender's is in screen pixels; it becomes a world length at the hit's depth.
    const projected = hit.point.clone().project(camera);
    const side = new THREE.Vector3(projected.x + (2 * state.radius) / Math.max(1, region.clientWidth), projected.y, projected.z).unproject(camera);
    return { point: hit.point, normal, radius: side.distanceTo(hit.point) };
  }

  // ── Drawing the brush cursor and gestures ─────────────────────────────────
  function draw() {
    const parts = [];
    if (gesture) {
      const pts = gesture.points;
      if (gesture.shape === 'BOX' && pts.length > 1) {
        const [a, b] = [pts[0], pts.at(-1)];
        parts.push(`<rect x="${Math.min(a[0], b[0])}" y="${Math.min(a[1], b[1])}" width="${Math.abs(b[0] - a[0])}" height="${Math.abs(b[1] - a[1])}" class="is-shape"/>`);
      } else if (gesture.shape === 'LASSO' && pts.length > 1) {
        parts.push(`<polygon points="${pts.map(p => p.join(',')).join(' ')}" class="is-shape"/>`);
      } else if (gesture.shape === 'LINE' && pts.length > 1) {
        const [a, b] = [pts[0], pts.at(-1)];
        const side = lineSide(a, b, region.clientWidth, region.clientHeight);
        if (side) parts.push(`<polygon points="${side.map(p => p.join(',')).join(' ')}" class="is-side"/>`);
        parts.push(`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="is-line"/>`);
      }
    } else if (hover && isSculpt() && (state.tool === 'brush' || state.tool === 'mask')) {
      const invert = state.invert[brushName()];
      parts.push(`<circle cx="${hover[0]}" cy="${hover[1]}" r="${state.radius}" class="is-brush${invert ? ' is-invert' : ''}"/>`);
    }
    svg.innerHTML = parts.join('');
  }

  // ── Strokes ───────────────────────────────────────────────────────────────
  function strokeParams(event) {
    const brush = event.shiftKey ? 'Smooth' : brushName();
    const invert = state.invert[brush] !== Boolean(event.ctrlKey || event.metaKey);
    return {
      brush, mode: invert && brush !== 'Smooth' ? 'INVERT' : 'NORMAL', strength: state.strengths[brush],
      use_mirror_x: state.mirror[0], use_mirror_y: state.mirror[1], use_mirror_z: state.mirror[2],
    };
  }
  function addSample(point, event) {
    const hit = surfaceHit(point);
    if (!hit) return;
    const pressure = event.pointerType === 'pen' ? (event.pressure || 0.5) : 1;
    host.safely(() => stroke.session.add([...hit.point.toArray(), ...hit.normal.toArray(), hit.radius, pressure]));
  }

  // ── Gestures ──────────────────────────────────────────────────────────────
  function runGesture() {
    const { shape, points, ctrl, tool: id } = gesture;
    const { command } = GESTURES[id];
    const round = p => p.map(Math.round);
    const [a, b] = [round(points[0]), round(points.at(-1))];
    const params = { view: gestureView(view.projectView), use_front_faces_only: state.frontFacesOnly };
    if (shape === 'BOX') {
      if (Math.abs(a[0] - b[0]) < 2 || Math.abs(a[1] - b[1]) < 2) return;
      Object.assign(params, { xmin: Math.min(a[0], b[0]), xmax: Math.max(a[0], b[0]), ymin: Math.min(a[1], b[1]), ymax: Math.max(a[1], b[1]) });
    } else if (shape === 'LASSO') {
      if (points.length < 3) return;
      params.path = points.map(round);
    } else {
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 3) return;
      Object.assign(params, { xstart: a[0], ystart: a[1], xend: b[0], yend: b[1], use_limit_to_segment: state.limitToSegment });
    }
    if (command.startsWith('paint.mask_')) Object.assign(params, { mode: 'VALUE', value: ctrl ? 0 : state.maskValue });
    if (command.startsWith('sculpt.trim_')) Object.assign(params, { trim_mode: state.trimMode, trim_extrude_mode: state.extrudeMode, use_cursor_depth: state.cursorDepth, cursor_location: snap().cursor ?? [0, 0, 0] });
    if (!describes(command, 'use_front_faces_only')) delete params.use_front_faces_only;
    host.run(command, params);
  }
  const describes = (id, param) => { try { return engine.describeCommand(id).params.some(p => p.id === param); } catch { return false; } };

  // ── Mesh filter: drag sideways, one undo step per drag ────────────────────
  function filterAmount(dx) { return state.filterStrength * Math.max(-1, Math.min(1, dx / 300)); }
  function updateFilter(point) {
    const strength = filterAmount(point[0] - filter.start[0]);
    host.safely(() => {
      const params = { type: state.filterType, strength, iteration_count: state.filterIterations };
      if (!filter.applied) { if (Math.abs(strength) < 1e-3) return; engine.execute('sculpt.mesh_filter', params); filter.applied = true; }
      else engine.redoLast(params);
    });
  }

  // ── Pointer hooks (main.js calls these in Sculpt Mode) ────────────────────
  function pointerDown(event, point) {
    if (!isSculpt() || event.button !== 0 || event.altKey) return false;
    const ctrl = event.ctrlKey || event.metaKey;
    // Shift Ctrl drag: Lasso Mask with any tool (Blender's keymap).
    const id = ctrl && event.shiftKey ? 'lasso_mask' : state.tool;
    if (GESTURES[id]) { gesture = { shape: GESTURES[id].shape, points: [point], ctrl: ctrl && !event.shiftKey, tool: id }; draw(); return true; }
    if (id === 'mesh_filter') { filter = { start: point, applied: false }; return true; }
    if (id === 'brush' || id === 'mask') {
      try { stroke = { session: engine.beginSculptStroke(strokeParams(event)) }; } catch (error) { host.report(error.message, 'error'); return true; }
      addSample(point, event);
      return true;
    }
    host.report(`${currentTool().label}: ${NOT_IN_FORMA}`, 'error');
    return true;
  }
  function pointerMove(event, point) {
    hover = point;
    if (gesture) {
      if (gesture.shape === 'LASSO') { const last = gesture.points.at(-1); if (Math.hypot(point[0] - last[0], point[1] - last[1]) >= 3) gesture.points.push(point); }
      else gesture.points[1] = point;
    } else if (filter) updateFilter(point);
    else if (stroke) addSample(point, event);
    draw();
  }
  function pointerUp(event, point, cancelled) {
    if (gesture) {
      if (!cancelled) { if (gesture.shape !== 'LASSO') gesture.points[1] = point; runGesture(); }
      gesture = null;
    } else if (filter) {
      if (cancelled && filter.applied) host.safely(() => engine.undo());
      filter = null;
    } else if (stroke) {
      const { session } = stroke;
      stroke = null;
      host.safely(() => (cancelled ? session.cancel() : session.confirm()));
      host.hideAdjust();
    }
    draw();
  }
  function cancel() {
    if (stroke) { stroke.session.cancel(); stroke = null; }
    if (filter?.applied) host.safely(() => engine.undo());
    gesture = null; filter = null;
    draw();
  }
  function setHover(point) { hover = point; if (!stroke && !gesture) draw(); }
  const busy = () => Boolean(stroke || gesture || filter);

  // ── Keymap (Blender's "Sculpt" keymap, the parts Forma can do) ────────────
  function setTool(id) { state.tool = id; host.renderChrome(); draw(); }
  function setBrush(name) { state.brush = name; if (state.tool !== 'brush') state.tool = 'brush'; if (name === 'Mask') state.tool = 'mask'; host.renderChrome(); draw(); }
  function keydown(event) {
    if (!isSculpt()) return false;
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey || event.metaKey;
    if (key === 'escape' && busy()) { cancel(); return true; }
    if (event.altKey && key === 'm') { host.run('paint.mask_flood_fill', { mode: 'VALUE', value: 0 }, { open: false }); return true; }
    if (ctrl && key === 'i') { host.run('paint.mask_flood_fill', { mode: 'INVERT' }, { open: false }); return true; }
    if (ctrl && key === 'r') { remesh(); return true; }
    if (ctrl || event.altKey) return false;
    if (key === 'b') { setTool('box_mask'); return true; }
    if (key === '[' || key === ']') { state.radius = Math.max(1, Math.min(500, Math.round(state.radius * (key === '[' ? 0.9 : 1 / 0.9)))); host.renderChrome(); draw(); return true; }
    if (key === 'f') { adjustWithPointer(event.shiftKey ? 'strength' : 'radius'); return true; }
    const name = event.shiftKey ? BRUSH_SHIFT_KEYS[key] : BRUSH_KEYS[key];
    if (name) { setBrush(name); return true; }
    if (key === 'k' && !event.shiftKey) { host.report(`Snake Hook: ${NOT_IN_FORMA}`, 'error'); return true; }
    return false;
  }
  // F / Shift F: move the pointer to resize the brush or change its strength, click to confirm, Esc to cancel.
  function adjustWithPointer(kind) {
    if (!hover) return;
    const start = hover, before = kind === 'radius' ? state.radius : state.strengths[brushName()];
    const move = event => {
      const rect = region.getBoundingClientRect();
      const dx = event.clientX - rect.left - start[0];
      if (kind === 'radius') state.radius = Math.max(1, Math.min(500, Math.round(before + dx)));
      else state.strengths[brushName()] = Math.max(0, Math.min(1, before + dx / 200));
      draw(); host.renderToolSettings();
    };
    const finish = (keep, event) => {
      event?.preventDefault(); event?.stopPropagation();
      if (!keep) { if (kind === 'radius') state.radius = before; else state.strengths[brushName()] = before; }
      removeEventListener('pointermove', move, true); removeEventListener('pointerdown', down, true); removeEventListener('keydown', key, true);
      host.renderChrome(); draw();
    };
    const down = event => finish(event.button === 0, event);
    const key = event => { if (event.key === 'Escape') finish(false, event); else if (event.key === 'Enter') finish(true, event); };
    addEventListener('pointermove', move, true); addEventListener('pointerdown', down, true); addEventListener('keydown', key, true);
  }
  function remesh() { host.run('object.voxel_remesh', { voxel_size: state.voxelSize, adaptivity: 0 }); }

  // ── Toolbar ───────────────────────────────────────────────────────────────
  function renderToolbar(node) {
    const groups = [[]];
    for (const entry of SCULPT_TOOLS) {
      if (entry === '|') { groups.push([]); continue; }
      const variants = entry.variants ?? [entry];
      const shown = variants.find(item => item.id === state.tool) ?? variants.find(item => item.id === entry.last) ?? variants[0];
      const supported = variants.filter(item => !item.unsupported);
      const b = button({ icon: shown.icon, title: shown.label, className: 'bl-tool', pressed: variants.some(item => item.id === state.tool), disabled: !supported.length,
        tip: { title: shown.label, shortcut: shown.shortcut, description: shown.unsupported ? NOT_IN_FORMA
          : `${shown.description ?? ''}${variants.length > 1 ? ' Click again for the other shapes.' : ''}`.trim() },
        onClick: event => {
          if (variants.length > 1 && variants.includes(findTool(state.tool))) {
            openMenu(variants.map(item => ({ label: item.label, icon: item.icon, disabled: item.unsupported, checked: item.id === state.tool,
              tip: item.unsupported ? { title: item.label, description: NOT_IN_FORMA } : undefined,
              action: () => { entry.last = item.id; setTool(item.id); } })), event.currentTarget);
            return;
          }
          const pick = shown.unsupported ? supported[0] : shown;
          entry.last = pick.id; setTool(pick.id);
        } });
      b.dataset.tool = shown.id;
      b.classList.add('has-corner');
      groups.at(-1).push(b);
    }
    node.replaceChildren(...groups.filter(g => g.length).map(g => el('div', { className: 'bl-tool-group' }, g)));
  }

  // ── Tool settings row ─────────────────────────────────────────────────────
  const labeled = (label, control) => el('div', { className: 'bl-labeled' }, [el('span', { className: 'bl-labeled-text', textContent: label }), control]);
  const toggleRow = (items, isOn, onToggle, tip) => el('div', { className: 'bl-seg' }, items.map((label, index) =>
    button({ label, title: label, tip: tip?.(label), className: 'bl-seg-btn bl-seg-text', pressed: isOn(index), onClick: () => onToggle(index) })));
  function toolSettings() {
    const current = currentTool();
    const nodes = [el('span', { className: 'bl-ts-label' }, [iconEl(current.icon), el('span', { textContent: current.label })])];
    if (state.tool === 'brush' || state.tool === 'mask') {
      const name = brushName();
      const brush = SCULPT_BRUSHES[name];
      if (state.tool === 'brush') {
        const groups = [...new Set(SCULPT_BRUSH_NAMES.map(item => SCULPT_BRUSHES[item].group))];
        const pick = button({ label: name, title: 'Brush', className: 'bl-brush-pick', caret: true, tip: { title: 'Brush', description: 'Brush asset (Blender’s Essentials presets)' },
          onClick: event => openMenu(groups.flatMap(group => [{ header: group }, ...SCULPT_BRUSH_NAMES.filter(item => SCULPT_BRUSHES[item].group === group && item !== 'Mask')
            .map(item => ({ label: item, checked: item === name, shortcut: shortcutFor(item), action: () => setBrush(item) }))]), event.currentTarget) });
        pick.dataset.brush = name;
        nodes.push(pick);
      }
      nodes.push(labeled('Radius', numField({ value: state.radius, unit: 'INT', min: 1, max: 500, label: 'Radius', onChange: value => { state.radius = value; draw(); } })));
      nodes.push(labeled('Strength', numField({ value: state.strengths[name], min: 0, max: 1, step: 0.05, slider: true, label: 'Strength', onChange: value => { state.strengths[name] = value; } })));
      if (HAS_DIRECTION.has(brush.type)) {
        nodes.push(el('div', { className: 'bl-seg' }, [['+', false, 'Add'], ['−', true, 'Subtract']].map(([label, invert, title]) =>
          button({ label, title: `Direction: ${title}`, tip: { title: `Direction: ${title}`, shortcut: 'Ctrl (hold while stroking to flip)' }, className: 'bl-seg-btn bl-seg-text',
            pressed: state.invert[name] === invert, onClick: () => { state.invert[name] = invert; host.renderToolSettings(); draw(); } }))));
      }
    } else if (GESTURES[state.tool]) {
      const kind = state.tool;
      if (kind.endsWith('_mask')) {
        nodes.push(labeled('Value', numField({ value: state.maskValue, min: 0, max: 1, step: 0.05, slider: true, label: 'Mask value', onChange: value => { state.maskValue = value; } })));
      }
      if (kind.endsWith('_trim')) {
        nodes.push(labeled('Trim Mode', dropdown(state.trimMode, [['DIFFERENCE', 'Difference'], ['UNION', 'Union'], ['JOIN', 'Join']].map(([id, label]) => ({ id, label })),
          value => { state.trimMode = value; host.renderToolSettings(); })));
        nodes.push(labeled('Extrude Mode', dropdown(state.extrudeMode, [['FIXED', 'Fixed'], ['PROJECT', 'Project']].map(([id, label]) => ({ id, label })),
          value => { state.extrudeMode = value; host.renderToolSettings(); })));
        nodes.push(checkbox('Use Cursor for Depth', state.cursorDepth, value => { state.cursorDepth = value; }));
      }
      if (kind.startsWith('line_')) nodes.push(checkbox('Limit to Segment', state.limitToSegment, value => { state.limitToSegment = value; }));
      if (!kind.endsWith('_trim')) nodes.push(checkbox('Front Faces Only', state.frontFacesOnly, value => { state.frontFacesOnly = value; }));
    } else if (state.tool === 'mesh_filter') {
      nodes.push(labeled('Filter Type', dropdown(state.filterType, FILTER_TYPES.map(([id, label]) => ({ id, label })), value => { state.filterType = value; host.renderToolSettings(); })));
      nodes.push(labeled('Strength', numField({ value: state.filterStrength, min: -10, max: 10, step: 0.1, label: 'Filter strength', onChange: value => { state.filterStrength = value; } })));
      nodes.push(labeled('Iterations', numField({ value: state.filterIterations, unit: 'INT', min: 1, max: 20, label: 'Iterations', onChange: value => { state.filterIterations = value; } })));
    }
    return nodes;
  }
  // Header items Blender shows to the right in Sculpt Mode: symmetry and the Remesh popover.
  function headerRight() {
    const symmetry = toggleRow(['X', 'Y', 'Z'], index => state.mirror[index], index => { state.mirror[index] = !state.mirror[index]; host.renderHeader(); },
      label => ({ title: `Mirror ${label}`, description: `Mirror brush strokes across the object’s ${label} axis` }));
    symmetry.classList.add('bl-sculpt-symmetry');
    const remeshButton = button({ label: 'Remesh', title: 'Remesh', className: 'bl-hbtn bl-remesh', caret: true, tip: { title: 'Remesh', description: 'Voxel remesh: rebuilds the mesh with an even, dense surface for sculpting', shortcut: 'Ctrl R' },
      onClick: event => {
        const size = numField({ value: state.voxelSize, unit: 'LENGTH', min: 0.0001, max: 10, step: 0.01, precision: 4, label: 'Voxel Size', onChange: value => { state.voxelSize = value; } });
        const menu = openMenu([], event.currentTarget, { title: 'Remesh' });
        menu.append(el('div', { className: 'bl-remesh-pop' }, [labeled('Voxel Size', size),
          button({ label: 'Voxel Remesh', title: 'Voxel Remesh', className: 'bl-action', onClick: () => { remesh(); } })]));
      } });
    return [el('span', { className: 'bl-hint-icon', title: 'Symmetry' }, [iconEl('sculptMode')]), symmetry, remeshButton];
  }
  const shortcutFor = name => {
    const plain = Object.entries(BRUSH_KEYS).find(([, value]) => value === name)?.[0];
    const shifted = Object.entries(BRUSH_SHIFT_KEYS).find(([, value]) => value === name)?.[0];
    return plain ? plain.toUpperCase() : shifted ? `Shift ${shifted.toUpperCase()}` : undefined;
  };

  // ── Menus of the Sculpt Mode header ───────────────────────────────────────
  const menus = {
    sculpt: () => [
      { label: 'Voxel Remesh', shortcut: 'Ctrl R', action: remesh },
      { separator: true },
      ...['box_trim', 'lasso_trim', 'line_trim', 'line_project'].map(id => ({ label: findTool(id).label, action: () => setTool(id) })),
      { separator: true },
      { header: 'Filter Mesh' },
      ...FILTER_TYPES.map(([type, label]) => ({ label, action: () => host.run('sculpt.mesh_filter', { type, strength: state.filterStrength, iteration_count: state.filterIterations }) })),
    ],
    mask: () => [
      { label: 'Invert Mask', shortcut: 'Ctrl I', action: () => host.run('paint.mask_flood_fill', { mode: 'INVERT' }, { open: false }) },
      { label: 'Fill Mask', action: () => host.run('paint.mask_flood_fill', { mode: 'VALUE', value: 1 }, { open: false }) },
      { label: 'Clear Mask', shortcut: 'Alt M', action: () => host.run('paint.mask_flood_fill', { mode: 'VALUE', value: 0 }, { open: false }) },
      { separator: true },
      ...['box_mask', 'lasso_mask', 'line_mask'].map(id => ({ label: findTool(id).label, action: () => setTool(id) })),
    ],
    faceSets: () => [{ label: 'Face Sets', disabled: true, tip: { title: 'Face Sets', description: NOT_IN_FORMA } }],
    context: () => [
      { header: 'Brush' },
      ...SCULPT_BRUSH_NAMES.map(item => ({ label: item, checked: brushName() === item, action: () => setBrush(item) })),
    ],
  };

  function statusHints() {
    if (GESTURES[state.tool]) return [['mouseLeft', currentTool().label], ['mouseMiddle', 'Rotate View']];
    if (state.tool === 'mesh_filter') return [['mouseLeft', 'Filter (drag sideways)'], ['mouseMiddle', 'Rotate View']];
    return [['mouseLeft', 'Sculpt (Ctrl: invert, Shift: smooth)'], ['mouseMiddle', 'Rotate View'], ['mouseRight', 'Brush menu']];
  }

  return {
    state, svg, isSculpt, pointerDown, pointerMove, pointerUp, cancel, setHover, busy, keydown, renderToolbar, toolSettings,
    headerRight, menus, statusHints, setTool, setBrush, draw,
    activeTool: () => { const current = currentTool(); return { id: current.id, label: current.label, icon: current.icon }; },
  };
}

/** The half-plane to the right of a line dragged from a to b, clipped to the viewport (y down). */
function lineSide(a, b, width, height) {
  const d = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(...d);
  if (length < 1) return null;
  const n = [-d[1] / length, d[0] / length];
  const far = 4 * Math.hypot(width, height);
  const u = [d[0] / length * far, d[1] / length * far];
  return [[a[0] - u[0], a[1] - u[1]], [a[0] + u[0], a[1] + u[1]], [a[0] + u[0] + n[0] * far, a[1] + u[1] + n[1] * far], [a[0] - u[0] + n[0] * far, a[1] - u[1] + n[1] * far]];
}

