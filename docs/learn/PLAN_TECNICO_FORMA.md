# Plan técnico de Forma y guía para conectar el motor a la UI

Este documento reúne el plan técnico del motor de Forma (`learn/src/forma`), su estado y todo lo que necesita quien conecte la nueva UI. El diseño de pantallas se lleva aparte. Aquí solo está la parte técnica: qué ofrece el motor, cómo se consume y qué falta.

Estado a 1 de diciembre de 2026, rama `dev` del remoto `flashcraft`: 2325 pruebas pasan, 0 fallan y 68 quedan como pendientes (`todo`). El motor registra 357 comandos.

## 1. Mapa de la documentación

Léelos en este orden:

| Documento | Para qué sirve |
|---|---|
| [forma-engine-contract.md](forma-engine-contract.md) | **El contrato.** Superficie pública, forma de `snapshot()`, eventos de `onChange`, descriptores de parámetros, validación, garantías y persistencia. Es la única API en la que la UI puede confiar. |
| Este documento, §3 y §4 | Cómo se conecta cada parte de la UI al contrato y qué huecos quedan por cerrar en el motor. |
| [forma-operator-gaps.md](forma-operator-gaps.md) | Inventario de todos los operadores (`mesh`, `object`, `transform`, `uv`), sus parámetros por defecto y su grado de paridad con Blender 5.3. Sirve para decidir qué comandos exponer en menús. |
| [PIPELINE_CONTRACT.md](PIPELINE_CONTRACT.md) | Cómo se generan y regeneran las referencias de Blender. Solo hace falta para tocar fixtures. |
| [../ui/forma-mockups-brief.md](../ui/forma-mockups-brief.md) | Brief de diseño de la UI (restricciones: offline, móvil vertical, zonas táctiles de 44 pt, sin marca SolidCraft). |
| [README.md](README.md) y [ROADMAP.md](ROADMAP.md) | Producto Learn: lecciones, cómo probar la web y el APK. Contexto, no API. |
| [HANDOFF_ASTRA.md](HANDOFF_ASTRA.md) | Reglas de trabajo con los agentes. |

Código que la UI importa, siempre desde el índice: [`learn/src/forma/index.js`](../../learn/src/forma/index.js). No se importa ningún otro archivo de `learn/src/forma` desde la UI.

Pruebas que protegen el contrato (si una falla, la UI probablemente se rompe):

| Prueba | Qué congela |
|---|---|
| `tests/forma-contract.test.mjs` | Exportaciones y métodos públicos. |
| `tests/forma-events.test.mjs` | `snapshot()` y eventos de `onChange`. |
| `tests/forma-interaction.test.mjs` | Vista, selección por pantalla y transformación modal. |
| `tests/forma-persistence*.test.mjs`, `tests/forma-library.test.mjs` | Biblioteca, autoguardado, recuperación y adaptador de Capacitor. |
| `tests/forma-performance.test.mjs` | Que el traslado en modo Objeto no reevalúe mallas. |
| `tests/forma-undo-fuzz.test.mjs` | Deshacer y rehacer con secuencias aleatorias de comandos. |

## 2. Arquitectura

```
          ┌──────────────── UI (pantallas, gestos, Three.js) ────────────────┐
          │                                                                  │
  gestos ─┼─► view.orbit/pan/dolly      pick/selectBox/...    execute/redoLast│
          │   beginTransform → session.update/confirm/cancel     undo/redo    │
          └──────────┬────────────────────────────▲──────────────────────────┘
                     │ llamadas                   │ onChange({type, changes})
          ┌──────────▼────────────────────────────┴──────────────────────────┐
          │ FormaEngine: documento inmutable, historial, caché de evaluación  │
          │  snapshot()  meshes()  editOverlay()  describeCommand()           │
          └──────────┬───────────────────────────────────────────────────────┘
                     │ saveDesign / loadDesign
          ┌──────────▼──────────────┐      ┌──────────────────────────────┐
          │ FormaProjectLibrary     │─────►│ Adaptador de almacenamiento   │
          │ + FormaAutosave         │      │ Capacitor Filesystem (Data)   │
          └─────────────────────────┘      └──────────────────────────────┘
```

Reglas que no cambian:

- La UI nunca modifica `engine.state`, `engine.document` ni las mallas. Todo cambio pasa por los métodos del contrato.
- El motor no importa DOM, Three.js de escena ni Capacitor (el adaptador de Capacitor se carga solo si existe el plugin).
- La UI se entera de los cambios solo por `onChange` y vuelve a leer lo que indique `changes`.
- Todo funciona sin red: el APK solo pide `VIBRATE`, sin CDN, fuentes remotas ni analítica.

## 3. Guía de conexión, pieza por pieza

### 3.1 Arranque y proyectos

1. `const storage = await loadCapacitorFilesystemAdapter()`. En navegador sin el plugin, usar `new MemoryStorageAdapter()`.
2. `const library = new FormaProjectLibrary({ storage })`.
3. Pantalla de inicio: `library.listRecent()` y `library.listTrash()`. Cada entrada trae `name`, `modified` (ISO 8601), `size` y `thumbnail` (hoy `null`, ver §4).
4. Abrir o crear: `library.open(id)` o `library.create(name)` devuelven `{ id, engine, metadata, autosave, recovery, recovered }`.
   - Si `recovery` no es nulo, ofrecer recuperar la versión pendiente con `library.recover(id)`.
   - `autosave.onStatus(({ status, error }) => …)` alimenta el indicador de guardado (`idle`, `pending`, `saving`, `saved`, `error`).
5. Otras acciones: `rename`, `duplicate`, `delete` (papelera), `restore`, `importProject(bytes, { format })`, `exportProject(id, 'glb' | 'obj')`.
6. Ciclo de vida de la app: al pasar a segundo plano (`App.pause` de Capacitor), llamar a `library.flushAutosave(id)`. Al cerrar el proyecto, `library.close(id)`.

Detalle: [contrato §8](forma-engine-contract.md#8-persistencia-local).

### 3.2 Viewport y dibujo

1. `const view = engine.createView({ width, height, pixelRatio })`. Al cambiar el tamaño del lienzo: `view.updateViewport(width, height, pixelRatio)`.
2. Cámara de Three.js: copiar `view.getViewMatrix()` y `view.getProjectionMatrix()` en cada evento con `'view'` en `changes`.
3. Gestos: `view.orbit(dx, dy)`, `view.pan(dx, dy)`, `view.dolly(amount)`, `view.setProjection('PERSP' | 'ORTHO')`, `view.setView('FRONT' | 'TOP' | …)`, `engine.viewAll()`, `engine.viewSelected()`.
4. Geometría: `engine.meshes()` devuelve, por objeto visible, `positions`, `normals`, `indices` (arrays tipados), `groups` (rangos por material), `uv` opcional, `materialSlots`, `location`, `rotation`, `scale`, `active` y `selected`.
   - Los arrays se reutilizan por referencia mientras el objeto no cambie. La UI compara referencias y solo sube a la GPU lo que cambió. Mover un objeto en modo Objeto no crea arrays nuevos: solo cambian `location`, `rotation` y `scale`.
   - Volver a llamar a `meshes()` solo cuando `changes` incluya `'geometry'`, `'transform'` u `'objects'`.
5. Edit Mode: `engine.editOverlay()` devuelve el objeto, el `selectMode` y los índices seleccionados. **Todavía no trae la geometría de la jaula** (ver §4, tarea C1).

### 3.3 Selección

- Toque: `engine.pick([x, y], { radius, extend, deselect, toggle, xray })` en píxeles del lienzo.
- Rectángulo, círculo y lazo: `selectBox`, `selectCircle`, `selectLasso`, con `{ operation: 'SET' | 'EXTEND' | 'SUBTRACT' | 'TOGGLE' }` (o los atajos `extend`, `deselect`, `toggle`) y `xray` para atravesar caras ocultas.
- Todo o nada: `engine.selectAll('SELECT' | 'DESELECT' | 'INVERT' | 'TOGGLE')`.
- Modo de selección: `execute('mesh.select_mode', { type: 'VERT' | 'EDGE' | 'FACE' })`. Cambio de modo: `execute('object.mode_set', { mode: 'EDIT' | 'OBJECT' })`.

Detalle: `learn/src/forma/picking.js` y `tests/forma-interaction.test.mjs`.

### 3.4 Menús de operadores y panel «Adjust Last Operation»

1. Menús: `engine.listCommands(filter?)` devuelve `{ id, label, description, category, mode, params }`. Filtrar por `mode` según el modo actual.
2. Panel de parámetros: `engine.describeCommand(id)` da un descriptor por parámetro (`type`, `subtype`, `unit`, rangos, `step`, `precision`, `enumItems`, `hidden`). El tipo de control se elige solo con el descriptor, sin conocer el operador ([contrato §5](forma-engine-contract.md#5-descriptores-de-comandos-describecommandid)).
3. Ejecutar: `engine.execute(id, params)`. Los números fuera de rango se recortan. Los errores son `FormaParameterError` (parámetro inválido, con `paramId` y `reason`) o `FormaCommandError` (fallo del operador, con `cause`). En ambos casos el documento queda intacto ([contrato §6](forma-engine-contract.md#6-validación-de-parámetros)).
4. Ajustar la última operación: leer `engine.snapshot().history.lastCommand` (`{ id, label, params }`), dibujar el panel con `describeCommand(lastCommand.id)` y, al mover un control, llamar a `engine.redoLast({ ...params, [paramId]: value })`. No crea una entrada nueva en el historial.

### 3.5 Transformación interactiva (mover, rotar, escalar con el dedo)

1. `const session = engine.beginTransform('G' | 'R' | 'S', [x, y], { view })`.
2. Mientras el dedo se mueve: `session.update([x, y], { axis: 'X' | 'Y' | 'Z' | null, shift, orient_type })`.
3. Teclado numérico: `session.inputNumber('0.5')`.
4. Terminar: `session.confirm()` (una entrada de historial) o `session.cancel()` (todo vuelve como estaba).
5. Durante la sesión, `snapshot().transform` trae `{ kind, value, constraint }` para el texto de ayuda en pantalla. El autoguardado espera a que termine la sesión.

### 3.6 Deshacer y rehacer

`engine.undo()` y `engine.redo()`. Para los botones, `snapshot().history` da `canUndo`, `canRedo`, `undoLabel` y `redoLabel`.

### 3.7 Modificadores

- Añadir: `execute('object.modifier_add', { type })`. Hay 40 tipos; la lista sale de `describeCommand('object.modifier_add')`.
- Reordenar, activar y quitar: `object.modifier_move_up`, `object.modifier_move_down`, `object.modifier_move_to_index`, `object.modifier_set_active`, `object.modifier_toggle`, `object.modifier_remove`, `object.modifier_apply`.
- Cambiar una propiedad: `object.modifier_set_property { modifier, property, value }`.
- **Falta** leer la pila y sus propiedades sin entrar en el estado interno (ver §4, tarea C2).

### 3.8 Importar y exportar

`engine.exportBytes('glb' | 'obj', objects?)` devuelve bytes. `engine.importBytes(format, bytes)` añade objetos y es deshacible. `sniffImportFormat(bytes)` detecta el formato.

## 4. Huecos del motor que bloquean la conexión

Son tareas de motor, no de diseño. Se resuelven en `learn/src/forma`, con pruebas y ampliando el contrato.

| ID | Hueco | Qué hace falta | Bloquea |
|---|---|---|---|
| C1 | `editOverlay()` solo trae índices seleccionados, no la jaula. | Añadir posiciones de vértices (en arrays tipados y con espacio de objeto o mundo indicado), pares de aristas, caras ocultas y, opcionalmente, el elemento activo. Reutilizar los arrays por referencia cuando no cambian. | Dibujar vértices y aristas en Edit Mode. |
| C2 | `snapshot().objects` solo trae `modifierCount`. | Exponer la pila (`name`, `type`, `show_viewport`, activo) y un `describeModifier(type)` con descriptores de propiedades en el mismo formato que §5 del contrato. Revisar que `modifier_set_property` acepte booleanos, enums y vectores, no solo números. | Panel de la pila de modificadores. |
| C3 | `snapshot()` no trae materiales ni ranuras. | Lista de materiales con color base y ranuras por objeto. | Panel de materiales. |
| C4 | `thumbnail` siempre vale `null`. | Que la biblioteca acepte una imagen generada por la UI (bytes PNG) y la guarde junto al proyecto. El motor no renderiza. | Miniaturas en la pantalla de inicio. |
| C5 | La persistencia no se ha probado en un dispositivo. | Prueba manual en el APK: crear, cerrar la app a la fuerza durante un guardado, reabrir y recuperar. | Lanzamiento. |

## 5. Estado del plan técnico

| Frente | Estado | Dónde está |
|---|---|---|
| Contrato engine ↔ UI | ✅ Hecho: descriptores generados del RNA de Blender 5.3, validación genérica, `snapshot()`, eventos y garantías. Faltan C1–C3. | [forma-engine-contract.md](forma-engine-contract.md) |
| Persistencia local | ✅ Hecho en pruebas: proyectos versionados, journal, recuperación, papelera y autoguardado con `@capacitor/filesystem` 8.1.6. Falta C4 y C5. | Contrato §8 |
| Rendimiento en frío | ✅ Objetivos cumplidos con 50 176 caras (Node 22, Apple Silicon): `meshes()` en frío 129 ms (objetivo < 350), traslado en modo Objeto 0,2 ms (< 5), traslado en Edit Mode 22 ms (< 60). Los buffers son idénticos byte a byte a los de antes de la optimización. | `node scripts/bench-forma.mjs` |
| Paridad con Blender | 🟡 En curso: 66 casos pendientes, priorizados por visibilidad para el usuario. | [forma-operator-gaps.md](forma-operator-gaps.md) |

Paridad pendiente, de más a menos visible:

1. Operadores de bucles de aristas: `subdivide_edgering`, `relax_edge_loops`, `space_edge_loops_evenly`, `extrude_manifold` y el orden de `offset_edge_loops` (en curso).
2. Coordenadas de `knife_project` a precisión float32 y vista ortográfica (en curso).
3. Bevel con 5, 6 y 8 segmentos en esquinas de valencia 4.
4. Orden de elementos de `decimate` e `intersect` y diagonales del segmento interior.
5. Remesh VOXEL, dualcon SHARP con `open_grid`, `modifier_convert` con trayectorias de partículas, `select_similar_region`, `vertex_warp` y `bend`.

Los casos MIX y ADD de Data Transfer ya comparan los pares `INT16_2D` con Blender 5.3. Después de mezclar las normales, `BKE_object_data_transfer_ex` llama a `normals_corner_custom_set`, que en `source/blender/blenkernel/intern/mesh_normals.cc` pasa la normal a `corner_space_custom_normal_to_data`. La normalización redundante de un abanico de una sola esquina desplazaba beta de −20540 a −20539. Blender usa directamente la normal de cara en ese abanico.

El codificador conserva el producto escalar original para proyectar la tangente y acota su magnitud a 1 dentro de `fast_acosf`. Si la tangente se alinea con la referencia con un producto escalar de al menos 0,9999, beta vale cero. Para cada ángulo, `encodeAngle` redondea en float32 la división por el arco de referencia o por su complemento. Después, como `unit_float_to_short`, redondea el producto por 32767 y la suma de 0,5 por separado antes de aplicar `floor`.

Dos ramas quedan aparcadas sin fusionar: `codex/forma-perf-5` (sustituida por el trabajo de rendimiento ya fusionado) y `codex/remesh-voxel-5`.

## 6. Orden recomendado para conectar la UI

1. Arranque, biblioteca y viewport en modo Objeto (§3.1 y §3.2). No depende de ningún hueco.
2. Selección, menús de operadores, panel de ajuste, deshacer y transformación modal (§3.3 a §3.6).
3. Edit Mode completo, cuando esté C1.
4. Pila de modificadores y materiales, cuando estén C2 y C3.
5. Miniaturas (C4) y prueba en dispositivo (C5) antes de publicar.

## 7. Reparto del trabajo

- **Codex Sol:** tareas mecánicas y bien delimitadas: C1–C4, nuevas fixtures, pruebas y conflictos de fusión.
- **Codex Astra:** puertos algorítmicos exactos de Blender y diagnóstico de diferencias (Bevel multisegmento, Data Transfer INT16), en tareas cortas y con un tope del 30 % de cada ventana de 5 h.
- **Claude:** arquitectura, revisión independiente de cada entrega (tolerancias medidas, fixtures regeneradas dos veces, comprobaciones propias) y fusión en `dev`.
- **Freeman:** C5 en el teléfono y la fusión de `dev` a `main`.
