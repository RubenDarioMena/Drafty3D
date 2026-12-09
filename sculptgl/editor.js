import SculptGL from './src/SculptGL.js';
import Export from './src/files/Export.js';

document.body.addEventListener('contextmenu', event => event.preventDefault());

const app = new SculptGL();
app.start();

// Every change SculptGL can undo goes through its state manager: strokes, imports, topology, undo and redo.
// The workspace counts those as edits; orbiting the camera or opening a menu is not one.
if (app._gl) {
  const states = app.getStateManager();
  for (const name of ['pushState', 'undo', 'redo']) {
    const original = states[name].bind(states);
    states[name] = (...args) => {
      const result = original(...args);
      window.dispatchEvent(new Event('draftysculpt:edit'));
      return result;
    };
  }
}

window.draftySculpt = {
  // start() creates the WebGL context synchronously, so by now false means this browser has none.
  ready: () => Boolean(app._gl),
  async open(file, format) {
    const data = format === 'obj' ? await file.text() : await file.arrayBuffer();
    // Upstream appends imports. Remove the starter mesh only after a successful import.
    const currentMeshes = [...app.getMeshes()];
    const autoMatrix = app._autoMatrix;
    app._autoMatrix = false;
    try {
      const imported = app.loadScene(data, format);
      if (!imported?.length) throw new Error('SculptGL no encontró una malla en el archivo.');
      app.removeMeshes(currentMeshes);
      app.getStateManager().reset();
      app.render();
    } finally {
      app._autoMatrix = autoMatrix;
    }
  },
  export(format) {
    const meshes = app.getMeshes();
    if (!meshes.length) throw new Error('No hay mallas para exportar.');
    switch (format) {
      case 'sgl': return Export.exportSGL(meshes, app);
      case 'obj': return Export.exportOBJ(meshes);
      case 'stl': return Export.exportBinarySTL(meshes);
      case 'ply': return Export.exportBinaryPLY(meshes);
      default: throw new Error('Formato de SculptGL no disponible.');
    }
  },
};
