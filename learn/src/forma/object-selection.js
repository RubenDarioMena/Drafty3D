import { selected, active } from './object-scene.js';
import { visibleObject } from './picking.js';
import { shuffleBlenderArray } from '../modifiers/blender-rng.js';

export function mirrorName(name) {
  const suffix = name.match(/\.\d+$/)?.[0] ?? '';
  const base = name.slice(0, name.length - suffix.length);
  const opposite = { L: 'R', R: 'L', l: 'r', r: 'l', left: 'right', right: 'left',
    Left: 'Right', Right: 'Left', LEFT: 'RIGHT', RIGHT: 'LEFT' };
  let result = base.replace(/([._ -])([LRlr])$/, (_, sep, side) => sep + opposite[side]);
  if (result === base) result = base.replace(/^([LRlr])([._ -])/, (_, side, sep) => opposite[side] + sep);
  if (result === base) result = base.replace(/^(left|right)|(left|right)$/i, word => opposite[word] ?? word);
  return result + suffix;
}

function patternMatcher(pattern, sensitive) {
  const tokens = pattern.match(/\[[!^]?[^\]]+\]|[\s\S]/gu) ?? [];
  const expression = tokens.map(t => {
    if (t === '*') return '.*';
    if (t === '?') return '.';
    if (t.length > 1 && t[0] === '[') return t.replace(/^\[!/, '[^');
    return /[\\^$.*+?()[\]{}|]/.test(t) ? '\\' + t : t;
  }).join('');
  try { return new RegExp('^' + expression + '$', sensitive ? 'su' : 'isu'); }
  catch { return /(?!) /; }
}

export function selectObjects(engine, op, p, context) {
  const scene = engine.state, a = active(scene), objects = scene.objects.filter(o => visibleObject(engine, o));
  const old = new Set(scene.selected), matches = new Set();
  let extend = p.extend;
  const collect = pred => objects.filter(pred).forEach(o => matches.add(o.name));
  const children = o => objects.filter(x => x.parent === o.name);
  switch (op) {
    case 'select_by_type': collect(o => (o.type ?? 'MESH') === p.type); break;
    case 'select_pattern': {
      const regex = patternMatcher(p.pattern, p.case_sensitive);
      collect(o => regex.test(o.name)); break;
    }
    case 'select_same_collection': case 'collection_objects_select': {
      const name = p.collection || context.collection || scene.activeCollection;
      if (!name) return;
      extend = true;
      collect(o => o.collections.includes(name)); break;
    }
    case 'select_random': {
      const pool = objects.filter(o => old.has(o.name) === (p.action === 'DESELECT'));
      const count = Math.trunc(Math.fround(pool.length * Math.fround(p.ratio)));
      for (const o of shuffleBlenderArray(pool, p.seed).slice(0, count)) {
        if (p.action === 'SELECT') old.add(o.name); else old.delete(o.name);
      }
      scene.selected = [...old]; return;
    }
    case 'select_mirror':
      for (const o of selected(scene)) {
        const mirror = mirrorName(o.name);
        if (mirror !== o.name) collect(x => x.name === mirror);
      }
      break;
    case 'select_linked':
      if (!a) return;
      if (p.type === 'OBDATA') collect(o => o === a || Boolean(a.dataId && o.dataId === a.dataId));
      if (p.type === 'MATERIAL') collect(o => o.materialSlots.some(m => m != null && a.materialSlots.includes(m)));
      if (p.type === 'DUPGROUP') collect(o => a.instanceCollection && o.instanceCollection === a.instanceCollection);
      break;
    case 'select_grouped':
      if (!a) return;
      if (p.type.startsWith('CHILDREN')) {
        let queue = children(a);
        for (const o of queue) if (!matches.has(o.name)) {
          matches.add(o.name);
          if (p.type === 'CHILDREN_RECURSIVE') queue.push(...children(o));
        }
      } else if (p.type === 'PARENT') {
        collect(o => o.name === a.parent);
        if (matches.size) scene.active = a.parent;
      } else if (p.type === 'SIBLINGS') collect(o => o.parent === a.parent);
      else if (p.type === 'TYPE') collect(o => (o.type ?? 'MESH') === (a.type ?? 'MESH'));
      else if (p.type === 'COLLECTION') collect(o => o.collections.some(c => a.collections.includes(c)));
      else if (p.type === 'PASS') collect(o => (o.passIndex ?? 0) === (a.passIndex ?? 0));
      break;
    case 'select_hierarchy': {
      const sources = new Set([...old, a?.name]);
      if (p.direction === 'PARENT') {
        const parents = scene.objects.filter(o => sources.has(o.name)).map(o => o.parent);
        collect(o => parents.includes(o.name));
      } else collect(o => sources.has(o.parent));
      if (!matches.size) return;
      scene.active = p.direction === 'PARENT' ? (matches.has(a?.parent) ? a.parent : null) : [...matches].sort()[0];
      break;
    }
    case 'select_more': case 'select_less': {
      const neighbors = o => objects.filter(x => x.parent === o.name || x.name === o.parent);
      if (op === 'select_more') {
        extend = true;
        collect(o => neighbors(o).some(x => old.has(x.name)));
      } else collect(o => old.has(o.name) && neighbors(o).every(x => old.has(x.name)));
      break;
    }
  }
  scene.selected = [...new Set([...(extend ? old : []), ...matches])];
}
