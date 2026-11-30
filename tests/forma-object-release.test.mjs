import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, objectCase, expectedScene, blenderScene } from './helpers/forma-object-release.mjs';

for (const [name, c] of Object.entries(fixture.cases)) {
  test('Blender 5.3 object.' + name, () => {
    const engine = objectCase(c), before = engine.saveDesign();
    engine.execute('object.' + name, c.params, c.context);
    const after = engine.saveDesign();
    assert.ok(engine.undo());
    assert.equal(engine.saveDesign(), before);
    assert.ok(engine.redo());
    assert.equal(engine.saveDesign(), after);
    // JSON canonicalizes signed zero, as does the persisted Forma document.
    assert.deepEqual(JSON.parse(JSON.stringify(blenderScene(engine.state))), JSON.parse(JSON.stringify(expectedScene(c))));
    const linked = new Map();
    for (const o of engine.state.objects) if (o.dataId) {
      if (!linked.has(o.dataId)) linked.set(o.dataId, []);
      linked.get(o.dataId).push(o.name);
    }
    assert.deepEqual([...linked.values()].filter(g => g.length > 1).map(g => g.sort()).sort(), c.afterLinks);
  });
}

test.todo('object.modifier_convert — evaluación y muestreo de trayectorias sin proporcionar particle_paths');
