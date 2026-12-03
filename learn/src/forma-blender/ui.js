// Small DOM toolkit for the Blender-style shell: element helper, popup menus with submenus,
// a menu bar that switches menus on hover, and Blender-like tooltips.
import { icon } from './icons.js';

export const el = (tag, props = {}, children = []) => {
  const { dataset, attrs, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(node.dataset, dataset);
  if (attrs) for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, value);
  for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
  return node;
};

export const iconEl = (name, className) => {
  const span = document.createElement('span');
  span.className = 'bl-icon-wrap';
  span.innerHTML = icon(name, className);
  return span;
};

/** A header/tool button with an icon, optional label, tooltip and pressed state. */
export function button({ icon: iconName, label, title, tip, pressed, className = '', onClick, disabled, caret }) {
  const node = el('button', { type: 'button', className: `bl-btn ${className}`.trim(), disabled: Boolean(disabled) });
  if (iconName) node.append(iconEl(iconName));
  if (label) node.append(el('span', { className: 'bl-btn-label', textContent: label }));
  if (caret) node.append(iconEl('dropdown', 'bl-icon bl-caret'));
  if (title) node.setAttribute('aria-label', title);
  if (tip || title) setTip(node, tip ?? { title });
  if (pressed !== undefined) node.setAttribute('aria-pressed', String(Boolean(pressed)));
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

// ── Tooltips ────────────────────────────────────────────────────────────────
const tips = new WeakMap();
let tipNode = null, tipTimer = 0, tipTarget = null;

/** tip: { title, description?, python?, shortcut?, disabled? } */
export function setTip(node, tip) {
  tips.set(node, typeof tip === 'string' ? { title: tip } : tip);
}

function showTip(target) {
  const tip = tips.get(target);
  if (!tip) return;
  tipNode ??= document.body.appendChild(el('div', { className: 'bl-tooltip', attrs: { role: 'tooltip' } }));
  const lines = [el('div', { className: 'bl-tip-title' }, [tip.title ?? '', tip.shortcut ? el('span', { className: 'bl-tip-key', textContent: tip.shortcut }) : null])];
  if (tip.description) lines.push(el('div', { className: 'bl-tip-desc', textContent: tip.description }));
  if (tip.disabled) lines.push(el('div', { className: 'bl-tip-disabled', textContent: tip.disabled }));
  if (tip.python) lines.push(el('div', { className: 'bl-tip-python', textContent: `Python: ${tip.python}` }));
  tipNode.replaceChildren(...lines);
  tipNode.hidden = false;
  const rect = target.getBoundingClientRect();
  const box = tipNode.getBoundingClientRect();
  let x = rect.left, y = rect.bottom + 6;
  if (x + box.width > innerWidth - 4) x = innerWidth - box.width - 4;
  if (y + box.height > innerHeight - 4) y = rect.top - box.height - 6;
  tipNode.style.left = `${Math.max(4, x)}px`;
  tipNode.style.top = `${Math.max(4, y)}px`;
}

export function hideTip() {
  clearTimeout(tipTimer);
  tipTarget = null;
  if (tipNode) tipNode.hidden = true;
}

addEventListener('pointerover', event => {
  if (event.pointerType === 'touch') return;
  let target = event.target;
  while (target && target !== document.body && !tips.has(target)) target = target.parentElement;
  if (target === tipTarget) return;
  hideTip();
  if (!target || !tips.has(target)) return;
  tipTarget = target;
  tipTimer = setTimeout(() => { if (tipTarget === target && target.isConnected) showTip(target); }, 550);
});
addEventListener('pointerdown', hideTip, true);
addEventListener('keydown', hideTip, true);

// ── Popup menus ─────────────────────────────────────────────────────────────
/*
 * Menu item shapes:
 *   { label, icon?, shortcut?, action?, disabled?, checked?, submenu?: () => items, tip? }
 *   { separator: true }   { header: 'Text' }
 */
const stack = [];          // open menus, root first
let menuRoot = null;       // { onClose, owner }

function closeFrom(level) {
  while (stack.length > level) stack.pop().remove();
  if (!stack.length && menuRoot) {
    const { onClose } = menuRoot;
    menuRoot = null;
    onClose?.();
  }
}
export const closeMenus = () => closeFrom(0);
export const menuOpen = () => stack.length > 0;

function place(node, anchor) {
  document.body.append(node);
  const box = node.getBoundingClientRect();
  let { x, y } = anchor;
  if (anchor.side === 'right') {
    if (x + box.width > innerWidth - 2) x = anchor.left - box.width;
  } else if (x + box.width > innerWidth - 2) x = innerWidth - box.width - 2;
  if (y + box.height > innerHeight - 2) y = anchor.flipY != null ? anchor.flipY - box.height : innerHeight - box.height - 2;
  node.style.left = `${Math.max(2, x)}px`;
  node.style.top = `${Math.max(2, y)}px`;
}

function renderMenu(items, level, anchor, title) {
  closeFrom(level);
  const node = el('div', { className: 'bl-menu', attrs: { role: 'menu' } });
  if (title) node.append(el('div', { className: 'bl-menu-title', textContent: title }));
  let hoverTimer = 0;
  for (const item of items) {
    if (!item) continue;
    if (item.separator) { node.append(el('div', { className: 'bl-menu-sep', attrs: { role: 'separator' } })); continue; }
    if (item.header) { node.append(el('div', { className: 'bl-menu-header', textContent: item.header })); continue; }
    const row = el('button', { type: 'button', className: 'bl-menu-item', disabled: Boolean(item.disabled), attrs: { role: 'menuitem' } });
    const lead = item.checked !== undefined
      ? el('span', { className: `bl-menu-check${item.checked ? ' is-on' : ''}` })
      : item.icon ? iconEl(item.icon) : el('span', { className: 'bl-menu-noicon' });
    row.append(lead, el('span', { className: 'bl-menu-label', textContent: item.label }));
    if (item.shortcut) row.append(el('span', { className: 'bl-menu-key', textContent: item.shortcut }));
    if (item.submenu) { row.append(iconEl('chevronRight', 'bl-icon bl-menu-arrow')); row.setAttribute('aria-haspopup', 'menu'); }
    if (item.tip) setTip(row, item.tip);
    const openSub = () => {
      const rect = row.getBoundingClientRect();
      renderMenu(item.submenu(), level + 1, { x: rect.right - 2, y: rect.top - 4, left: rect.left + 2, side: 'right' });
      row.classList.add('is-open');
    };
    row.addEventListener('pointerenter', () => {
      clearTimeout(hoverTimer);
      for (const sibling of node.querySelectorAll('.is-open')) if (sibling !== row) sibling.classList.remove('is-open');
      if (item.submenu && !item.disabled) hoverTimer = setTimeout(openSub, 120);
      else hoverTimer = setTimeout(() => closeFrom(level + 1), 160);
    });
    row.addEventListener('click', event => {
      event.stopPropagation();
      if (item.disabled) return;
      if (item.submenu) { openSub(); return; }
      closeMenus();
      item.action?.();
    });
    node.append(row);
  }
  stack.push(node);
  place(node, anchor);
  return node;
}

/** Open a popup menu at `{x, y}` (viewport pixels), or below an element. */
export function openMenu(items, at, { title, onClose, owner } = {}) {
  closeMenus();
  let anchor = at;
  if (at instanceof Element) {
    const rect = at.getBoundingClientRect();
    anchor = { x: rect.left, y: rect.bottom + 1, flipY: rect.top - 1 };
  }
  menuRoot = { onClose, owner };
  return renderMenu(items, 0, anchor, title);
}

export const menuOwner = () => menuRoot?.owner ?? null;

addEventListener('pointerdown', event => {
  if (!stack.length) return;
  if (stack.some(node => node.contains(event.target))) return;
  const owner = menuRoot?.owner;
  if (owner && owner.contains(event.target)) return; // the owner's click handler toggles
  closeMenus();
}, true);
addEventListener('keydown', event => {
  if (stack.length && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenus(); }
}, true);

/** Menu bar: click opens, hovering a sibling while a menu is open switches (like Blender). */
export function menuBar(container, entries) {
  const buttons = entries.map(({ label, items }) => {
    const node = el('button', { type: 'button', className: 'bl-menubar-item', textContent: label });
    const open = () => {
      for (const other of buttons) other.classList.toggle('is-open', other === node);
      openMenu(items(), node, { owner: container, onClose: () => node.classList.remove('is-open') });
    };
    node.addEventListener('click', () => {
      if (menuOwner() === container && node.classList.contains('is-open')) closeMenus();
      else open();
    });
    node.addEventListener('pointerenter', () => {
      if (menuOwner() === container && !node.classList.contains('is-open')) open();
    });
    return node;
  });
  container.replaceChildren(...buttons);
}

/** Searchable popup (F3 menu search). `items` are { label, path, action, disabled }. */
export function openSearch(items, { placeholder = 'Search…', at } = {}) {
  closeMenus();
  const input = el('input', { type: 'search', className: 'bl-search-input', placeholder, attrs: { 'aria-label': placeholder } });
  const list = el('div', { className: 'bl-search-list' });
  const node = el('div', { className: 'bl-menu bl-search' }, [el('div', { className: 'bl-search-field' }, [iconEl('search'), input]), list]);
  let active = 0, shown = [];
  const render = () => {
    const query = input.value.trim().toLowerCase();
    const words = query.split(/\s+/).filter(Boolean);
    shown = items.filter(item => words.every(word => `${item.path ?? ''} ${item.label} ${item.id ?? ''}`.toLowerCase().includes(word))).slice(0, 60);
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren(...shown.map((item, index) => {
      const row = el('button', { type: 'button', className: `bl-menu-item${index === active ? ' is-active' : ''}`, disabled: Boolean(item.disabled) }, [
        el('span', { className: 'bl-menu-label' }, [item.path ? el('span', { className: 'bl-search-path', textContent: `${item.path} ▸ ` }) : null, item.label]),
        item.shortcut ? el('span', { className: 'bl-menu-key', textContent: item.shortcut }) : null]);
      row.addEventListener('click', () => { closeMenus(); item.action(); });
      return row;
    }));
    if (!shown.length) list.append(el('div', { className: 'bl-menu-header', textContent: 'No results' }));
  };
  input.addEventListener('input', () => { active = 0; render(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { active = Math.min(shown.length - 1, active + 1); render(); event.preventDefault(); }
    else if (event.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); event.preventDefault(); }
    else if (event.key === 'Enter' && shown[active] && !shown[active].disabled) { const item = shown[active]; closeMenus(); item.action(); }
    event.stopPropagation();
  });
  menuRoot = { onClose: null, owner: null };
  stack.push(node);
  render();
  place(node, at ?? { x: innerWidth / 2 - 200, y: 80 });
  input.focus();
  return node;
}
