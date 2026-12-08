// Outliner: Scene Collection tree with selection, rename (double click), visibility toggles
// and modifier/data children, laid out like Blender's.
import { el, iconEl, button, setTip, openMenu } from './ui.js';

const expanded = new Set(['__scene__']);

export function renderOutliner(ctx, tree, query) {
  const s = ctx.snap();
  const filter = query.trim().toLowerCase();
  const rows = [];
  const row = ({ depth, icon, label, expandKey, active, selected, hidden, extras = [], right = [], onClick, onDblClick, nameClass = '' }) => {
    const hasChildren = Boolean(expandKey);
    const open = hasChildren && expanded.has(expandKey);
    const disclosure = el('button', { type: 'button', className: `bl-ol-disclose${hasChildren ? '' : ' is-empty'}`, tabIndex: -1, attrs: { 'aria-label': open ? 'Collapse' : 'Expand' } },
      hasChildren ? iconEl(open ? 'chevronDown' : 'chevronRight') : null);
    if (hasChildren) disclosure.addEventListener('click', event => {
      event.stopPropagation();
      if (expanded.has(expandKey)) expanded.delete(expandKey); else expanded.add(expandKey);
      ctx.rerenderOutliner();
    });
    const name = el('span', { className: `bl-ol-name ${nameClass}`.trim(), textContent: label });
    const node = el('div', { className: `bl-ol-row${active ? ' is-active' : ''}${selected ? ' is-selected' : ''}${hidden ? ' is-hidden' : ''}`,
      attrs: { role: 'treeitem', 'aria-selected': String(Boolean(selected)), 'aria-expanded': hasChildren ? String(open) : null } }, [
      el('span', { className: 'bl-ol-indent', style: `width:${depth * 18}px` }),
      disclosure, iconEl(icon, 'bl-icon bl-ol-icon'), name, ...extras,
      el('span', { className: 'bl-ol-spacer' }), ...right,
    ]);
    if (onClick) node.addEventListener('click', onClick);
    if (onDblClick) name.addEventListener('dblclick', event => { event.stopPropagation(); onDblClick(name); });
    rows.push(node);
    return open;
  };

  const restrict = (visible, onToggle, label) => {
    const eye = button({ icon: visible ? 'eye' : 'eyeClosed', title: label, className: 'bl-ol-toggle', onClick: event => { event.stopPropagation(); onToggle?.(); } });
    const cam = button({ icon: 'camera', title: 'Disable in Renders (not in Forma)', className: 'bl-ol-toggle is-muted', disabled: true });
    return [eye, cam];
  };

  if (row({ depth: 0, icon: 'sceneCollection', label: 'Scene Collection', expandKey: '__scene__', onClick: () => {} })) {
    const groups = new Map();
    for (const object of s.objects) {
      const key = object.collections?.find(name => name) ?? null;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(object);
    }
    const objectRows = (objects, depth) => {
      for (const object of objects) {
        if (filter && !object.name.toLowerCase().includes(filter)) continue;
        const selected = s.selected.includes(object.name);
        const active = s.active === object.name;
        const key = `obj:${object.name}`;
        const extras = [el('span', { className: 'bl-ol-data' }, [iconEl('meshData'), object.modifierCount ? iconEl('wrench') : null])];
        const open = row({
          depth, icon: 'objectMesh', label: object.name, expandKey: key, active, selected, hidden: !object.visible,
          nameClass: active ? 'is-active-name' : selected ? 'is-selected-name' : '',
          extras,
          right: restrict(object.visible, () => ctx.toggleHidden(object.name, object.visible), object.visible ? 'Hide in viewport (H)' : 'Show hidden objects (Alt H)'),
          onClick: event => ctx.outlinerSelect(object.name, event),
          onDblClick: name => ctx.inlineRename(name, object.name),
        });
        if (open) {
          row({ depth: depth + 1, icon: 'meshData', label: object.name, nameClass: 'is-data' });
          if (object.modifierCount) row({ depth: depth + 1, icon: 'wrench', label: `Modifiers (${object.modifierCount})`, onClick: () => ctx.showPropertiesTab('modifiers') });
        }
      }
    };
    for (const [collection, objects] of groups) {
      if (collection == null) continue;
      const key = `coll:${collection}`;
      if (!expanded.has(`seen:${key}`)) { expanded.add(`seen:${key}`); expanded.add(key); }
      const box = el('span', { className: 'bl-ol-check' }, iconEl('checkbox'));
      setTip(box, 'Exclude from View Layer (not in Forma)');
      // Hiding a collection hides everything in it (outliner.collection_hide), like Blender's eye.
      const hidden = Boolean(ctx.engine.document?.collections?.find(c => c.name === collection)?.hidden);
      const toggle = () => ctx.run('outliner.collection_hide', { name: collection, hide: !hidden }, { open: false });
      if (row({ depth: 1, icon: 'collection', label: collection, expandKey: key, extras: [], hidden, right: [box, ...restrict(!hidden, ctx.has('outliner.collection_hide') ? toggle : null, hidden ? 'Show collection' : 'Hide in viewport')] })) objectRows(objects, 2);
    }
    objectRows(groups.get(null) ?? [], 1);
  }
  tree.replaceChildren(...rows);
  tree.oncontextmenu = event => {
    event.preventDefault();
    openMenu(ctx.outlinerContext(), { x: event.clientX, y: event.clientY });
  };
}
