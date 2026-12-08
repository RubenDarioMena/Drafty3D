export function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
      Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index++) if (!sameValue(a[index], b[index])) return false;
    return true;
  }
  if (a instanceof Map) return sameValue([...a], [...b]);
  if (a instanceof Set) return sameValue([...a], [...b]);
  if (a instanceof Date) return Object.is(a.getTime(), b.getTime());
  if (a instanceof ArrayBuffer) return sameValue(new Uint8Array(a), new Uint8Array(b));
  if (ArrayBuffer.isView(a)) {
    if (a.byteLength !== b.byteLength) return false;
    const before = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const after = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return before.every((value, index) => value === after[index]);
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

const standaloneArrayBytes = new WeakMap();

function arrayBytes(value) {
  let bytes = standaloneArrayBytes.get(value);
  if (bytes === undefined) {
    bytes = valueBytes(value);
    standaloneArrayBytes.set(value, bytes);
  }
  return bytes;
}

function valueBytes(value, seen = new Set()) {
  if (value == null) return 4;
  if (typeof value === 'boolean') return 4;
  if (typeof value === 'number') return 8;
  if (typeof value === 'string') return 12 + value.length * 2;
  if (typeof value !== 'object') return 8;
  if (seen.has(value)) return 0;
  seen.add(value);
  if (ArrayBuffer.isView(value)) return 24 + value.byteLength;
  if (value instanceof ArrayBuffer) return 24 + value.byteLength;
  if (value instanceof Map) {
    let bytes = 48;
    for (const [key, item] of value) bytes += 24 + valueBytes(key, seen) + valueBytes(item, seen);
    return bytes;
  }
  if (value instanceof Set) {
    let bytes = 40;
    for (const item of value) bytes += 16 + valueBytes(item, seen);
    return bytes;
  }
  if (Array.isArray(value)) {
    let bytes = 24;
    for (let index = 0; index < value.length; index++) {
      const item = value[index];
      if (typeof item === 'number') bytes += 16;
      else if (index in value) bytes += 8 + valueBytes(item, seen);
    }
    return bytes;
  }
  let bytes = 48;
  for (const [key, item] of Object.entries(value)) bytes += 8 + key.length * 2 + valueBytes(item, seen);
  return bytes;
}

function diffBytes(before, after) {
  if (Object.is(before, after)) return 0;
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    if (before.length > 32) return arrayBytes(before);
    let bytes = 24;
    for (let index = 0; index < before.length; index++) {
      if (!Object.is(before[index], after[index])) bytes += diffBytes(before[index], after[index]);
    }
    return bytes;
  }
  if (before && after && typeof before === 'object' && typeof after === 'object' &&
      !(ArrayBuffer.isView(before) || ArrayBuffer.isView(after)) &&
      !(before instanceof Map) && !(after instanceof Map) && !(before instanceof Set) && !(after instanceof Set)) {
    const beforeKeys = Object.keys(before), afterKeys = Object.keys(after);
    if (beforeKeys.length === afterKeys.length && beforeKeys.every(key => Object.hasOwn(after, key))) {
      let bytes = 48;
      for (const key of beforeKeys) if (!Object.is(before[key], after[key])) {
        bytes += 12 + key.length * 2 + diffBytes(before[key], after[key]);
      }
      return bytes;
    }
  }
  return valueBytes(before);
}

function changedObjectBytes(before, after) {
  let bytes = 48;
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of keys) {
    const hasBefore = Object.hasOwn(before ?? {}, key), hasAfter = Object.hasOwn(after ?? {}, key);
    const a = before?.[key], b = after?.[key];
    if (hasBefore !== hasAfter || !sameValue(a, b)) {
      bytes += 12 + key.length * 2;
      if (hasBefore) bytes += key === 'mesh' && hasAfter ? diffBytes(a, b) : valueBytes(a);
    }
  }
  return bytes;
}

function listSplice(before, after) {
  const oldNames = before.map(object => object.name);
  const newNames = after.map(object => object.name);
  if (oldNames.length === newNames.length && oldNames.every((name, index) => name === newNames[index])) return null;
  let start = 0;
  while (start < oldNames.length && start < newNames.length && oldNames[start] === newNames[start]) start++;
  let oldEnd = oldNames.length, newEnd = newNames.length;
  while (oldEnd > start && newEnd > start && oldNames[oldEnd - 1] === newNames[newEnd - 1]) {
    oldEnd--; newEnd--;
  }
  return { start, before: before.slice(start, oldEnd), after: after.slice(start, newEnd) };
}

function sideBytes(patch, side) {
  const before = side === 'before';
  let bytes = 96;
  for (const change of patch.objectChanges) {
    bytes += changedObjectBytes(before ? change.before : change.after, before ? change.after : change.before);
  }
  if (patch.objectSplice) {
    const items = before ? patch.objectSplice.before : patch.objectSplice.after;
    for (const object of items) bytes += valueBytes(object);
  }
  for (const change of patch.sceneChanges) {
    bytes += 12 + change.key.length * 2;
    const exists = before ? change.beforeExists : change.afterExists;
    if (exists) bytes += valueBytes(before ? change.before : change.after);
  }
  return Math.max(96, bytes);
}

export function captureHistory(before, after) {
  const objectSplice = listSplice(before.objects, after.objects);
  const objectChanges = [];
  const afterIndexByName = new Map(after.objects.map((object, index) => [object.name, index]));
  const beforeSpliceEnd = objectSplice ? objectSplice.start + objectSplice.before.length : -1;
  const afterSpliceEnd = objectSplice ? objectSplice.start + objectSplice.after.length : -1;
  for (const [beforeIndex, oldObject] of before.objects.entries()) {
    const afterIndex = afterIndexByName.get(oldObject.name);
    if (afterIndex === undefined) continue;
    // Objects inside the splice are already stored in its before/after payload.
    // Keep changes to persistent prefix/suffix objects as separate patches.
    if (objectSplice && (beforeIndex >= objectSplice.start && beforeIndex < beforeSpliceEnd ||
      afterIndex >= objectSplice.start && afterIndex < afterSpliceEnd)) continue;
    const newObject = after.objects[afterIndex];
    if (!sameValue(oldObject, newObject)) objectChanges.push({ beforeIndex, afterIndex,
      before: oldObject, after: newObject });
  }
  const sceneChanges = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete('objects');
  for (const key of keys) {
    const beforeExists = Object.hasOwn(before, key), afterExists = Object.hasOwn(after, key);
    if (beforeExists !== afterExists || !sameValue(before[key], after[key])) sceneChanges.push({ key,
      beforeExists, afterExists, before: before[key], after: after[key] });
  }
  const patch = { objectChanges, objectSplice, sceneChanges };
  patch.beforeBytes = sideBytes(patch, 'before');
  patch.afterBytes = sideBytes(patch, 'after');
  return patch;
}

export function applyHistory(state, patch, side) {
  const value = side === 'before' ? 'before' : 'after';
  const next = { ...state };
  if (patch.objectSplice) {
    const removeCount = patch.objectSplice[value === 'before' ? 'after' : 'before'].length;
    next.objects = [...state.objects.slice(0, patch.objectSplice.start), ...patch.objectSplice[value],
      ...state.objects.slice(patch.objectSplice.start + removeCount)];
  }
  if (patch.objectChanges.length) {
    if (!patch.objectSplice) next.objects = state.objects.slice();
    for (const change of patch.objectChanges) {
      const index = value === 'before' ? change.beforeIndex ?? change.index : change.afterIndex ?? change.index;
      next.objects[index] = change[value];
    }
  }
  for (const change of patch.sceneChanges) {
    const exists = value === 'before' ? change.beforeExists : change.afterExists;
    if (exists) next[change.key] = change[value];
    else delete next[change.key];
  }
  return next;
}

