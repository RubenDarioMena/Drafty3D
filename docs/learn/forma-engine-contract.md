# Contrato engine ↔ UI de Forma

Este documento fija lo que la UI puede consumir de `learn/src/forma` (exportado por `learn/src/forma/index.js`). Todo lo que no aparece aquí es interno y puede cambiar sin aviso. `tests/forma-contract.test.mjs` congela la superficie descrita.

## 1. Principios

- La UI nunca modifica `engine.state` ni las mallas directamente: toda edición pasa por `execute`, por una `TransformSession` o por los métodos de selección y vista listados abajo.
- El engine no conoce la UI: no importa DOM, Three.js de escena, Capacitor ni temporizadores de pantalla. La UI se entera de los cambios solo por `onChange`.
- Toda operación que cambia el documento es deshacible y aparece en el historial con su `label`.
- Los identificadores de comandos y parámetros son los de Blender 5.3 (`mesh.bevel`, `offset`, `segments`…).

## 2. Superficie pública

| Área | API |
|---|---|
| Ciclo de vida | `new FormaEngine(document?, config?)`, `saveDesign()`, `loadDesign(text)`, `exportBytes(format, objects?)`, `importBytes(format, bytes)` |
| Comandos | `listCommands(filter?)`, `describeCommand(id)`, `execute(id, params?, context?)`, `redoLast(params)` |
| Historial | `undo()`, `redo()`, estado en `snapshot().history` |
| Selección | `pick(view, position, options)`, `selectBox`, `selectCircle`, `selectLasso`, `selectAll(action)` |
| Transformación interactiva | `beginTransform(kind, pointer, options)` → `TransformSession` con `update(pointer, modifiers)`, `inputNumber(text)`, `confirm()`, `cancel()` |
| Vista | `createView(options)`, `viewAll(view)`, `viewSelected(view)` |
| Geometría para dibujar | `meshes({ frame })` (geometría evaluada con modificadores, en arrays tipados) y `editOverlay()` (vértices, aristas y caras de Edit Mode con su selección) |
| Estado observable | `snapshot()` y `onChange(listener)` |
| Exportaciones auxiliares | `FormaView`, `viewAll`, `viewSelected`, `formaCommands`, `projectCounts`, `sniffImportFormat`, `loadCapacitorFilesystemAdapter` |
| Errores de comandos | `FormaParameterError`, `FormaCommandError` |
| Almacenamiento | `FormaLibrary` / `FormaProjectLibrary` sobre un adaptador (`MemoryStorageAdapter`, `createCapacitorFilesystemAdapter`) |

## 3. Estado observable: `engine.snapshot()`

Devuelve un objeto plano, inmutable y barato (sin mallas), pensado para enlazarlo a la UI:

```js
{
  revision,            // entero que crece con cada cambio emitido
  mode,                // 'OBJECT' | 'EDIT'
  selectMode,          // 'VERT' | 'EDGE' | 'FACE'
  active,              // nombre del objeto activo o null
  selected,            // nombres de objetos seleccionados
  objects: [{ name, type, visible, collections, modifierCount }],
  edit: null | { verts, edges, faces, selectedVerts, selectedEdges, selectedFaces },
  history: { canUndo, canRedo, undoLabel, redoLabel, lastCommand: null | { id, label, params } },
  cursor,              // [x, y, z]
  transform: null | { kind, value, constraint }   // TransformSession en curso
}
```

`lastCommand` es lo que alimenta el panel «Ajustar última operación»: la UI lo muestra con `describeCommand(lastCommand.id)` y, al cambiar un valor, llama a `redoLast({ ...params, [id]: valor })`.

## 4. Eventos: `onChange(listener)`

`listener({ revision, type, changes, engine })`, llamado una vez por operación terminada (nunca durante un cálculo a medias):

- `type`: `'execute' | 'redoLast' | 'undo' | 'redo' | 'load' | 'import' | 'select' | 'mode' | 'transform' | 'view'`.
- `changes`: conjunto de áreas afectadas, para que la UI repinte solo lo necesario:
  - `'geometry'`: cambió alguna malla evaluada (volver a leer `meshes()`).
  - `'selection'`: cambió la selección de objetos o de elementos.
  - `'mode'`: cambió el modo o el modo de selección.
  - `'objects'`: se añadieron, quitaron o renombraron objetos, colecciones o modificadores.
  - `'transform'`: cambió la ubicación, rotación o escala de algún objeto.
  - `'history'`: cambió lo que se puede deshacer o rehacer.
  - `'view'`: cambió la vista (solo eventos de vista; no entra en el historial).
- Durante una `TransformSession` se emite `type: 'transform'` en cada `update`, con `changes` que incluye `'geometry'` o `'transform'`; el historial solo cambia al `confirm()`.
- Un listener que lanza una excepción no afecta al engine ni a los demás listeners.

## 5. Descriptores de comandos: `describeCommand(id)`

Cada parámetro lleva lo que el panel de ajustes necesita para dibujarse sin conocer el operador:

```js
{
  id, label, description,
  type,        // 'boolean' | 'integer' | 'number' | 'enum' | 'enum-flag' | 'vector' | 'string'
  subtype,     // RNA de Blender: 'DISTANCE' | 'ANGLE' | 'FACTOR' | 'PERCENTAGE' | 'XYZ' | 'COLOR' | ... | null
  unit,        // 'LENGTH' | 'ROTATION' | 'NONE' | ...
  default,
  hardMin, hardMax, softMin, softMax, step, precision,   // números o null
  size,        // longitud del vector, o null
  enumItems,   // [{ id, label, description }]
  hidden       // true para parámetros internos que la UI no debe mostrar
}
```

El catálogo se genera a partir del RNA de Blender 5.3 con `tests/fixtures/forma-command-rna-blender.py`. Los comandos propios de Forma y sus parámetros adicionales usan el mismo formato. Cada comando incluye `id`, `label`, `description`, `mode` y `category`.

Los enums de contexto consultan el documento al describir el comando. Los elementos disponibles van en `enumItems`. Cuando Forma implementa un subconjunto, `unsupportedEnumItems` conserva los elementos descartados del RNA con sus etiquetas y descripciones. Los parámetros `enum-flag` reciben un array de identificadores.

## 6. Validación de parámetros

`execute` y `redoLast` validan los parámetros con el descriptor antes de ejecutar, de forma genérica para todos los comandos:

- Números y enteros fuera de `[hardMin, hardMax]` se recortan al rango, como hace Blender.
- Un enum con un valor desconocido, un tipo incorrecto o un parámetro inexistente lanza `FormaParameterError` con `{ commandId, paramId, reason }`. Los motivos correspondientes son `unknown-enum-value`, `wrong-type` y `unknown-parameter`. Si Forma admite un subconjunto de valores de un parámetro no enumerado, los valores excluidos usan `unsupported-value`.
- Un comando que falla por otra causa lanza `FormaCommandError` con `commandId` y el error original en `cause`. Cualquier fallo deja el documento, el estado observable y el historial intactos.

## 7. Garantías

- Atomicidad: si `execute` lanza, `snapshot()` y `saveDesign()` quedan idénticos a antes.
- Determinismo: mismo documento y misma secuencia de comandos producen el mismo `saveDesign()`.
- `meshes()` reutiliza la geometría de objetos que no cambiaron (las referencias de arrays tipados son estables entre llamadas si el objeto no cambió), para que la UI pueda comparar por referencia.
