import { hsvToHex } from './color.js';
import { formatValue } from './format.js';
import { tabIcon } from './icons.js';
import { SceneEditor } from './scene-editor.js';
import { HSV, propertyItem, propertyValue } from './state.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, id) {
  const node = el('button', className, text);
  node.type = 'button';
  if (id) node.dataset.control = id;
  return node;
}

const SHADING_ICONS = {
  WIREFRAME: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.2"/><ellipse cx="8" cy="8" rx="2.4" ry="5.5" fill="none" stroke="currentColor"/><path d="M2.5 8h11" stroke="currentColor"/></svg>',
  SOLID: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="currentColor"/></svg>',
  MATERIAL: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="currentColor" fill-opacity=".35" stroke="currentColor"/><circle cx="6.3" cy="6.3" r="1.6" fill="currentColor"/></svg>',
  RENDERED: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor"/></svg>',
};
const OPERATOR_GLYPHS = { ADD: '+', REMOVE: '−', DOWNARROW_HLT: '⌄' };
const CHANNEL_LABELS = { h: 'Hue', s: 'Saturation', v: 'Value' };
// The Data tab's icon and name follow the active object (Blender: Mesh, Light, Camera).
const DATA_LABELS = { MESH: 'Mesh', LIGHT: 'Light', CAMERA: 'Camera' };

/**
 * Level 5: Blender's top bar (File, Render), the 3D Viewport header with its shading buttons,
 * the Properties editor exactly as Blender drew each tab (materials, lights, camera, world, render
 * settings), the Outliner, the Render window and the file browser. Everything shown is what Blender
 * reported; the learner's changes sit in `state.values` until the lesson moves on.
 */
export class RenderEditor extends SceneEditor {
  constructor(root, layer, ui) {
    super(root, { ...ui, view3d: ui.render ?? ui.view3d });
    this.layer = layer;
    this.renderUi = ui.render;
    this.propertiesTabs = ui.propertiesTabs;
  }

  element(id) {
    const selector = `[data-control="${CSS.escape(id)}"]`;
    return this.root.querySelector(selector) ?? this.layer.querySelector(selector);
  }

  /** Values a lesson step changes: Adjust Last Operation, a Properties field, or one dial of a color. */
  currentValue(id) {
    if (id.startsWith('redo.')) return super.currentValue(id);
    const channel = this.channelOf(id);
    if (channel) return propertyValue(this.state, channel.id)?.[channel.index];
    return propertyValue(this.state, id);
  }

  channelOf(id) {
    const match = id.match(/^(.*)\.([hsv])$/);
    if (!match || propertyItem(this.state?.properties, match[1])?.kind !== 'color') return null;
    return { id: match[1], index: HSV.indexOf(match[2]) };
  }

  /** Field definition for a Properties id (number formatting); falls back to Adjust Last Operation. */
  field(id) {
    const channel = this.channelOf(id);
    if (channel) return { kind: 'float', id, label: CHANNEL_LABELS[HSV[channel.index]], precision: 3, softMin: 0, softMax: 1 };
    return propertyItem(this.state?.properties, id) ?? super.field(id);
  }

  showValue(id, value) {
    const channel = this.channelOf(id);
    if (channel) {
      // Dials turned one after another: keep the earlier ones while the next one moves.
      if (this.preview?.id !== channel.id) this.preview = { id: channel.id, hsv: [...propertyValue(this.state, channel.id)] };
      const hsv = this.preview.hsv;
      hsv[channel.index] = value;
      this.element(channel.id)?.querySelector('.swatch')?.style.setProperty('background', hsvToHex(hsv));
    }
    const field = this.field(id);
    const text = this.element(id)?.querySelector('.value');
    if (field && text) text.textContent = formatValue(field, value);
  }

  render(state, options) {
    this.state = state;
    this.options = options;
    this.preview = null;
    const scroll = this.root.querySelector('.scene-body')?.scrollTop ?? 0;
    const panelScroll = this.root.querySelector('.render-panel')?.scrollTop ?? 0;
    const modeItem = this.modeMenuUi.items.find(item => item.value === state.mode);
    if (this.modeLabel) this.modeLabel.textContent = modeItem?.label ?? state.mode;
    if (this.objectLabel) this.objectLabel.textContent = state.scene.active ?? '';
    const body = el('div', 'scene-body render-body');
    if (state.redo) body.append(this.renderHud(state.redo));
    // As in Blender's default layout: the Outliner above the Properties editor.
    body.append(this.renderOutliner(state.scene), this.renderProperties(state));
    this.root.replaceChildren(this.renderTopbar(), this.renderHeader(state), body);
    body.scrollTop = scroll;
    const panel = this.root.querySelector('.render-panel');
    if (panel) panel.scrollTop = panelScroll;
    this.renderLayer(state);
  }

  /** Blender's top bar: the File and Render menus. */
  renderTopbar() {
    const bar = el('div', 'topbar');
    for (const entry of this.renderUi.topbar) {
      const menu = button('header-menu-button', entry.label, entry.id);
      menu.disabled = !this.options.onHeaderMenu;
      menu.addEventListener('click', () => this.options.onHeaderMenu?.(menu, entry.id));
      bar.append(menu);
    }
    return bar;
  }

  renderHeader(state) {
    const header = super.renderHeader(state);
    const group = el('div', 'segmented shading');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Viewport Shading');
    for (const item of this.renderUi.shading) {
      const on = (state.shading ?? 'SOLID') === item.value;
      const option = button(on ? 'on' : '', '', item.id);
      option.innerHTML = SHADING_ICONS[item.value];
      option.title = `${item.label}: ${item.description}`;
      option.setAttribute('aria-label', item.label);
      option.setAttribute('aria-pressed', String(on));
      option.disabled = !this.options.onShading;
      option.addEventListener('click', () => this.options.onShading?.(item.value));
      group.append(option);
    }
    header.insertBefore(group, header.querySelector('.header-menus'));
    return header;
  }

  dataLabel(state) {
    const type = state.scene.objects.find(object => object.name === state.scene.active)?.type ?? 'MESH';
    return { label: DATA_LABELS[type] ?? 'Data', icon: type === 'MESH' ? 'DATA' : `${type}_DATA` };
  }

  renderProperties(state) {
    const section = el('section', 'render-properties');
    section.setAttribute('aria-label', 'Properties');
    const tabs = el('nav', 'tabs render-tabs');
    tabs.setAttribute('aria-label', 'Properties tabs');
    const data = this.dataLabel(state);
    let group = null;
    for (const identifier of state.tabs ?? []) {
      const known = this.propertiesTabs.find(tab => tab.identifier === identifier);
      // Blender groups the tabs: tool; scene-wide; the object and its data.
      const family = identifier === 'TOOL' ? 0 : ['RENDER', 'OUTPUT', 'VIEW_LAYER', 'SCENE', 'WORLD', 'COLLECTION'].includes(identifier) ? 1 : 2;
      if (group !== null && family !== group) tabs.append(el('span', 'sep'));
      group = family;
      const id = `panel.properties.${identifier.toLowerCase()}`;
      const label = identifier === 'DATA' ? data.label : known?.label ?? identifier;
      const tab = button('tab', '', id);
      tab.title = label;
      tab.setAttribute('aria-label', label);
      tab.innerHTML = tabIcon(identifier === 'DATA' ? data.icon : identifier);
      tab.classList.toggle('active', state.panel === id);
      tab.setAttribute('aria-pressed', String(state.panel === id));
      tab.disabled = !this.options.onTab;
      tab.addEventListener('click', () => this.options.onTab?.(id));
      tabs.append(tab);
    }
    const panel = el('div', 'panel render-panel');
    this.renderItems(panel, state.properties ?? []);
    section.append(tabs, panel);
    return section;
  }

  valueOf(item) {
    if (this.state.values && item.id in this.state.values) return this.state.values[item.id];
    return item.kind === 'color' ? item.value.hsv : item.value;
  }

  interactive(id) {
    return Boolean(id && this.options.interactive?.has(id));
  }

  renderItems(parent, items) {
    for (const item of items) {
      const node = this.renderItem(item);
      if (node) parent.append(node);
    }
  }

  renderItem(item) {
    switch (item.kind) {
      case 'panel': return this.renderPanel(item);
      case 'subpanel': return this.renderSubpanelBox(item);
      case 'row': {
        const row = el('div', 'prop-row');
        this.renderItems(row, item.items);
        return row;
      }
      case 'column': {
        // A column of icon buttons (the material slot list's + − ⌄) stays narrow.
        const icons = item.items.every(child => ['operator', 'menu', 'separator'].includes(child.kind) && !child.label);
        const column = el('div', `prop-col${icons ? ' tight' : ''}`);
        if (item.heading) column.append(el('div', 'prop-heading', item.heading));
        this.renderItems(column, item.items);
        return column;
      }
      case 'label': return item.label ? el('div', 'prop-label', item.label) : null;
      case 'separator': return el('div', 'prop-sep');
      case 'node': {
        const box = el('div', 'prop-node');
        const head = el('div', 'field');
        head.append(el('span', 'label', item.label), el('span', 'node-name', item.node));
        box.append(head);
        const inner = el('div', 'node-items');
        this.renderItems(inner, item.items);
        box.append(inner);
        return box;
      }
      case 'list': return this.renderList(item);
      case 'operator': case 'menu': return this.renderOperator(item);
      case 'datablock': return this.renderDatablock(item);
      case 'color': return this.renderColor(item);
      case 'vector': {
        const box = el('div', 'field vector');
        const values = el('div', 'vector-values');
        for (const value of item.value ?? []) values.append(el('span', 'value', typeof value === 'number' ? formatValue({ ...item, kind: 'float' }, value) : String(value)));
        box.append(el('span', 'label', item.label), values);
        return box;
      }
      case 'link': {
        const box = el('div', 'field');
        box.append(el('span', 'label', item.label), el('span', 'link-value', '●'));
        return box;
      }
      case 'text': case 'pointer': {
        const box = el('div', 'field');
        box.append(el('span', 'label', item.label), el('span', `text-value${item.kind === 'pointer' ? ' pointer' : ''}`, item.value ?? ''));
        box.dataset.control = item.id;
        return box;
      }
      case 'enum': case 'bool': case 'float': case 'int': {
        const value = this.valueOf(item);
        const interactive = this.interactive(item.id);
        const field = item.kind === 'enum' ? { ...item, display: item.display === 'expand' ? 'expand' : 'dropdown' } : item;
        const row = el('div', 'field');
        row.classList.toggle('disabled', !interactive && !this.options.showAllEnabled);
        const label = el('span', 'label', item.kind === 'bool' ? '' : item.label);
        const control = this.renderControl(field, value, interactive);
        if (item.display === 'slider' && typeof value === 'number') {
          const span = (item.softMax ?? 1) - (item.softMin ?? 0);
          control.classList.add('slider');
          control.style.setProperty('--fill', `${Math.max(0, Math.min(1, (value - (item.softMin ?? 0)) / (span || 1))) * 100}%`);
        }
        if (item.description) row.title = item.description;
        if (item.iconOnly) return control;
        row.append(label, control);
        return row;
      }
      default: return null;
    }
  }

  renderPanel(item) {
    const panel = el('section', `prop-panel${item.open ? ' open' : ''}`);
    if (item.id) panel.dataset.control = item.id;
    if (!item.hideHeader) {
      const head = el('header', 'prop-panel-head');
      head.append(el('span', 'chevron', item.open ? '▾' : '▸'));
      this.renderItems(head, item.header ?? []);
      if (item.label) head.append(el('span', 'prop-panel-title', item.label));
      panel.append(head);
    }
    if (item.open) {
      const body = el('div', 'prop-panel-body');
      this.renderItems(body, item.items);
      panel.append(body);
    }
    return panel;
  }

  renderSubpanelBox(item) {
    const box = el('div', `subpanel${item.open ? ' open' : ''}`);
    const head = el('div', 'subpanel-head');
    this.renderItems(head, item.header ?? []);
    box.append(head);
    if (item.open) {
      const body = el('div', 'subpanel-body');
      this.renderItems(body, item.items);
      box.append(body);
    }
    return box;
  }

  /** A UI list (material slots): the active row highlighted. */
  renderList(item) {
    const list = el('ul', 'ui-list');
    list.dataset.control = item.id;
    for (const [index, row] of item.rows.entries()) {
      const entry = el('li', `ui-list-row${index === item.active ? ' active' : ''}`);
      entry.dataset.control = `${item.id}.${index}`;
      entry.append(el('span', 'material-dot'), el('span', '', row.name || ' '));
      list.append(entry);
    }
    if (!item.rows.length) list.append(el('li', 'ui-list-row empty', ' '));
    return list;
  }

  renderOperator(item) {
    const glyph = OPERATOR_GLYPHS[item.icon];
    const interactive = this.interactive(item.id);
    const node = button(`operator${item.label ? '' : ' icon'}${interactive ? ' interactive' : ''}`, item.label || glyph || '·', item.id);
    node.title = item.label || item.id.replace(/^(op|menu)\./, '');
    node.setAttribute('aria-label', item.label || node.title);
    node.disabled = !interactive;
    node.addEventListener('click', () => this.options.onOperator?.(item.id));
    return node;
  }

  /** Blender's data-block selector: the material's name, or a New button when there is none. */
  renderDatablock(item) {
    if (item.value) {
      const box = el('div', 'datablock');
      box.dataset.control = item.id;
      box.append(el('span', 'material-dot'), el('span', 'datablock-name', item.value));
      return box;
    }
    const interactive = this.interactive(item.new);
    const node = button(`operator new${interactive ? ' interactive' : ''}`, `+ ${item.newLabel ?? 'New'}`, item.new);
    node.disabled = !interactive;
    node.addEventListener('click', () => this.options.onOperator?.(item.new));
    return node;
  }

  /** A color field: the swatch opens Blender's picker, here its Hue, Saturation and Value dials and the Hex text. */
  renderColor(item) {
    const hsv = this.valueOf(item);
    const learnerSet = this.state.values && item.id in this.state.values;
    const hex = learnerSet ? hsvToHex(hsv) : item.value.hex;
    const interactive = this.interactive(item.id);
    const row = el('div', 'field color-row');
    row.classList.toggle('disabled', !interactive && !this.options.showAllEnabled);
    if (item.description) row.title = item.description;
    const swatch = el(interactive ? 'button' : 'div', `color-field${interactive ? ' interactive' : ''}`);
    swatch.dataset.control = item.id;
    const chip = el('span', 'swatch');
    chip.style.background = hex;
    swatch.append(chip);
    if (interactive) {
      swatch.type = 'button';
      swatch.setAttribute('aria-label', `${item.label} ${hex}`);
      swatch.setAttribute('aria-expanded', String(this.openList === item.id));
      swatch.addEventListener('click', () => this.toggleList(item.id));
    }
    row.append(el('span', 'label', item.label), swatch);
    if (this.openList !== item.id) return row;
    const box = el('div', 'color-box');
    box.append(row);
    const picker = el('div', 'color-picker');
    for (const [index, channel] of HSV.entries()) {
      const id = `${item.id}.${channel}`;
      const field = { kind: 'float', id, label: CHANNEL_LABELS[channel], precision: 3, softMin: 0, softMax: 1 };
      const line = el('div', 'field');
      line.append(el('span', 'label', field.label), this.renderNumber(field, hsv[index], interactive));
      line.lastChild.dataset.control = id;
      picker.append(line);
    }
    const hexLine = el('div', 'field');
    hexLine.append(el('span', 'label', 'Hex'), el('span', 'text-value', hex));
    picker.append(hexLine);
    box.append(picker);
    return box;
  }

  /** Over the 3D Viewport: the Render window (Blender's image and its Image menu) and the file browser. */
  renderLayer(state) {
    this.layer.replaceChildren();
    if (state.dialog !== this.lastDialog) {
      this.lastDialog = state.dialog;
      this.fileName = null;
    }
    if (state.render && !this.renderClosed) {
      const win = el('section', 'render-window');
      win.setAttribute('aria-label', 'Blender Render');
      const head = el('header', 'render-window-head');
      const image = this.renderUi.imageHeader;
      const menu = button('header-menu-button', image.label, image.id);
      menu.disabled = !this.options.onHeaderMenu;
      menu.addEventListener('click', () => this.options.onHeaderMenu?.(menu, image.id));
      const close = button('render-window-close', '✕');
      close.setAttribute('aria-label', 'Close the Render window');
      close.addEventListener('click', () => {
        this.renderClosed = state.render;
        this.renderLayer(state);
      });
      head.append(menu, el('span', 'render-window-title', 'Blender Render'), close);
      const picture = el('img', 'render-image');
      picture.src = new URL(state.render, this.folder).href;
      picture.alt = 'The image Blender rendered';
      win.append(head, picture);
      this.layer.append(win);
    }
    if (state.dialog) this.layer.append(this.renderDialog(state.dialog));
  }

  /** Blender's file browser, reduced to what a save needs: the name, and the button that saves. */
  renderDialog(dialog) {
    const box = el('section', 'file-dialog');
    box.setAttribute('aria-label', dialog.title);
    box.append(el('h3', 'file-dialog-title', dialog.title));
    const name = document.createElement('input');
    name.className = 'file-name';
    name.dataset.control = 'file.name';
    name.value = this.fileName ?? dialog.filename;
    name.setAttribute('aria-label', 'File name');
    name.spellcheck = false;
    name.autocapitalize = 'off';
    name.readOnly = !this.options.onFileSave;
    name.addEventListener('input', () => { this.fileName = name.value; });
    name.addEventListener('keydown', event => {
      if (event.key === 'Enter') this.options.onFileSave?.(name.value.trim());
    });
    const actions = el('div', 'file-dialog-actions');
    const cancel = button('quiet', this.renderUi.fileBrowser?.cancel ?? 'Cancel');
    cancel.disabled = true;
    const confirm = button(`primary${this.options.onFileSave ? ' interactive' : ''}`, dialog.confirm, 'file.execute');
    confirm.disabled = !this.options.onFileSave;
    confirm.addEventListener('click', () => this.options.onFileSave?.(name.value.trim()));
    actions.append(cancel, confirm);
    box.append(name, actions);
    return box;
  }
}
