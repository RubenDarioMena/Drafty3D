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
| Modificadores | `describeModifier(type)` devuelve los descriptores de las propiedades editables |
| Historial | `undo()`, `redo()`, estado en `snapshot().history` |
| Selección | `pick(view, position, options)`, `selectBox`, `selectCircle`, `selectLasso`, `selectAll(action)` |
| Transformación interactiva | `beginTransform(kind, pointer, options)` → `TransformSession` con `update(pointer, modifiers)`, `inputNumber(text)`, `confirm()`, `cancel()` |
| Esculpido | `beginSculptStroke(params)` → `SculptStrokeSession` con `add(sample)`, `confirm()`, `cancel()`; `sculptOverlay()` (posiciones en mundo, triángulos y máscara del objeto activo en modo Sculpt). Los gestos (máscaras, trim, line project) son comandos que reciben `view: gestureView(view.projectView)` y coordenadas de pantalla. Ver `docs/learn/forma-sculpt.md` |
| Vista | `createView(options)`, `viewAll(view)`, `viewSelected(view)` |
| Geometría | `meshes({ frame })` (geometría evaluada para dibujar), `editOverlay()` (jaula de edición y su selección) y `evaluatedMesh(name, { frame = 1 } = {})` (topología poligonal evaluada en espacio de mundo) |
| Estado observable | `snapshot()` y `onChange(listener)` |
| Exportaciones auxiliares | `FormaView`, `viewAll`, `viewSelected`, `formaCommands`, `projectCounts`, `sniffImportFormat`, `SCULPT_BRUSHES`, `SCULPT_BRUSH_NAMES`, `MASK_ATTRIBUTE`, `gestureView` |
| Errores de comandos | `FormaParameterError`, `FormaCommandError` |
| Almacenamiento | `FormaLibrary` / `FormaProjectLibrary`, `FormaAutosave`, `MemoryStorageAdapter`, `createCapacitorFilesystemAdapter`, `loadCapacitorFilesystemAdapter` |

### Jaula de edición

En modo Edición, `editOverlay()` devuelve la jaula de la malla base antes de aplicar modificadores. Fuera de ese modo devuelve `null`.

| Campo | Contenido |
|---|---|
| `object`, `selectMode` | Nombre del objeto activo y dominio de selección. |
| `vertices`, `edges`, `faces` | Listas ordenadas de índices seleccionados, con base cero. |
| `positions` | `Float32Array` de ternas XYZ en **espacio de objeto**. Para dibujarlas en la escena se aplica la transformación del objeto. |
| `edgePairs` | `Uint32Array` con dos índices de vértice por arista. |
| `faceOffsets`, `faceIndices` | Dos `Uint32Array`. Los vértices de la cara `i` ocupan `faceIndices.subarray(faceOffsets[i], faceOffsets[i + 1])`, en orden de contorno. El último desplazamiento es el número total de esquinas. |
| `hidden` | Listas de índices ocultos por dominio, `{ verts, edges, faces }`. |
| `activeElement` | `{ domain, index }` con dominio `'verts'`, `'edges'` o `'faces'`, o `null` si la malla carece de elemento activo. |

La UI trata los cuatro arrays tipados como buffers de solo lectura. El motor reutiliza cada referencia mientras se conserven sus datos. Cambiar solo la selección conserva los cuatro buffers.

### Topología poligonal evaluada

`evaluatedMesh(name, { frame = 1 } = {})` devuelve `{ object, positions, faceOffsets, faceIndices, edgePairs }`. Usa la pila de modificadores habilitados para la vista y el fotograma indicado. Funciona en modo Objeto y en modo Edición, incluso para objetos inactivos u ocultos. Si el nombre no existe o el objeto no es una malla, lanza `RangeError`.

`positions` es un `Float64Array` de ternas XYZ en espacio de mundo, en metros. Los otros tres arrays son `Uint32Array` con la misma codificación que en la jaula de edición. Las caras conservan sus contornos poligonales y cada vértice topológico tiene un solo índice, incluso en costuras de UV o normales. Las aristas incluyen las sueltas. Los buffers devueltos son independientes entre consultas. La lectura no altera el documento ni el historial.

### Creación de mallas desde datos

`execute('forma.mesh_from_data', params)` crea una malla en modo Objeto. El objeto nuevo queda activo y es el único seleccionado. La operación entra en el historial, admite deshacer, rehacer y `redoLast`, y la malla se conserva con `saveDesign()` y `loadDesign(text)`.

| Parámetro | Contenido |
|---|---|
| `name` | Nombre opcional. El nombre inicial es `Mesh`. Si el nombre ya existe, se añade un sufijo `.001`, `.002`… |
| `vertices` | Lista plana de coordenadas XYZ o lista de ternas XYZ en metros, en espacio de objeto. |
| `faces` | Lista de contornos en el orden de sus vértices, con índices de base cero. Puede estar vacía. |
| `edges` | Lista opcional de aristas sueltas como pares de índices de base cero. Se deducen las aristas de las caras y se unen los pares que representan la misma arista. |
| `location` | Traslación XYZ opcional en metros. Por defecto es `[0, 0, 0]`. |
| `rotation` | Rotación de Euler XYZ opcional en radianes. Por defecto es `[0, 0, 0]`. |

Las coordenadas deben ser finitas y los índices deben ser enteros dentro de la lista de vértices. Cada cara requiere al menos tres índices y todos deben ser distintos. Cada arista requiere dos extremos distintos. Los datos inválidos lanzan `FormaParameterError` con el parámetro afectado.

Por ejemplo, `{ vertices: [[0, 0, 0], [0.025, 0, 0], [0, 0, 0.025]], faces: [[0, 1, 2]] }` crea un perfil triangular en XZ a partir de medidas en milímetros. La cara se puede extruir en modo Edición.

### Transformaciones y extrusión

`transform.rotate` recibe `value` en radianes en ambos modos. En modo Objeto, `transform.resize` usa los ejes propios de cada objeto con `orient_type: 'LOCAL'` y los ejes del mundo con `'GLOBAL'` (valor por defecto).

En modo Edición, `mesh.extrude_region_move` y `mesh.extrude_region_shrink_fatten` conservan las caras originales con el contorno invertido cuando la región seleccionada carece de aristas compartidas con caras sin seleccionar. Si la región está conectada a caras sin seleccionar, las caras extruidas sustituyen a las originales.

### Exportación STL

`exportBytes('stl', objects?)` devuelve un `Uint8Array` con STL binario. Exporta las mallas visibles del documento en espacio de mundo, con los modificadores evaluados en el fotograma 1. El parámetro opcional limita la exportación a los nombres u objetos indicados. Omite los objetos ocultos, los excluidos de la vista por sus colecciones y los objetos de otros tipos.

El archivo tiene una cabecera de 80 bytes con el texto `Forma STL units=<u>`, un contador de triángulos de 4 bytes y 50 bytes por triángulo. La triangulación respeta los contornos cóncavos y cada triángulo incluye su normal geométrica. Las coordenadas se expresan en las unidades del documento. El factor desde metros es 1 para `m`, 100 para `cm` y 1000 para `mm`.

## 3. Estado observable: `engine.snapshot()`

Devuelve un objeto plano, inmutable y barato (sin mallas), pensado para enlazarlo a la UI:

```js
{
  revision,            // entero que crece con cada cambio emitido
  mode,                // 'OBJECT' | 'EDIT'
  selectMode,          // 'VERT' | 'EDGE' | 'FACE'
  units,               // 'm' | 'cm' | 'mm'
  active,              // nombre del objeto activo o null
  selected,            // nombres de objetos seleccionados
  objects: [{ name, type, visible, collections, modifierCount, modifiers, materialSlots }],
  materials: [{ name, baseColor, metallic, roughness }],
  edit: null | { verts, edges, faces, selectedVerts, selectedEdges, selectedFaces },
  history: { canUndo, canRedo, undoLabel, redoLabel, lastCommand: null | { id, label, params } },
  cursor,              // [x, y, z]
  transform: null | { kind, value, constraint }   // TransformSession en curso
}
```

Cada objeto conserva el orden de la pila en `modifiers`. Cada entrada contiene `{ name, type, show_viewport, show_render, active }`. Si el documento carece de un modificador activo válido, la primera entrada se muestra activa. En documentos que omiten los indicadores de visibilidad, ambos toman el valor `true`. Los nombres son únicos dentro de la pila: `object.modifier_add` usa el nombre pedido o uno derivado del tipo y añade `.001`, `.002`… si ya existe, como Blender. El modificador nuevo pasa a ser el activo.

`materials` sigue el orden de los materiales de la escena. `baseColor` contiene cuatro componentes RGBA. `materialSlots` conserva el orden y las repeticiones de las ranuras de cada objeto, con el nombre del material o `null` para una ranura vacía. Las listas, las entradas y los colores están congelados. Leerlos no evalúa la geometría ni copia las texturas.

`lastCommand` es lo que alimenta el panel «Ajustar última operación»: la UI lo muestra con `describeCommand(lastCommand.id)` y, al cambiar un valor, llama a `redoLast({ ...params, [id]: valor })`.

`units` indica la unidad de presentación y exportación STL. La geometría se almacena siempre en metros. El comando deshacible `execute('forma.set_units', { units })` admite `'m'`, `'cm'` y `'mm'` en ambos modos.

## 4. Eventos: `onChange(listener)`

`listener({ revision, type, changes, engine })`, llamado una vez por operación terminada (nunca durante un cálculo a medias):

- `type`: `'execute' | 'redoLast' | 'undo' | 'redo' | 'load' | 'import' | 'select' | 'mode' | 'transform' | 'view'`.
- `changes`: conjunto de áreas afectadas, para que la UI repinte solo lo necesario:
  - `'geometry'`: cambió alguna malla evaluada (volver a leer `meshes()`).
  - `'selection'`: cambió la selección de objetos o de elementos.
  - `'mode'`: cambió el modo o el modo de selección.
  - `'objects'`: cambiaron los objetos, las colecciones, los materiales, las ranuras o la pila de modificadores, incluidos su orden, sus propiedades y el modificador activo.
  - `'transform'`: cambió la ubicación, rotación o escala de algún objeto.
  - `'units'`: cambió la unidad del documento.
  - `'history'`: cambió lo que se puede deshacer o rehacer.
  - `'view'`: cambió la vista (solo eventos de vista; no entra en el historial).
- Durante una `TransformSession` se emite `type: 'transform'` en cada `update`, con `changes` que incluye `'geometry'` o `'transform'`; el historial solo cambia al `confirm()`.
- Durante una `SculptStrokeSession` se emite `type: 'sculpt'` en cada `add` con `'geometry'`; el historial solo cambia al `confirm()`, que registra un único `sculpt.brush_stroke` con todas las muestras.
- Un evento `'load'` puede tener `changes` vacío si solo cambian datos persistidos que la UI no observa, como los metadatos del archivo.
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

### Material de una ranura

`execute('forma.material_slot_set', { material })` vincula un material existente, por su nombre exacto, a la ranura activa de la malla activa en modo Objeto. Equivale a asignar el material por RNA en `object.material_slots[object.active_material_index].material` en Blender. Para abrir una ranura vacía y activarla, se usa `object.material_slot_add`. Los índices de material de las caras se conservan. Un nombre desconocido o la ausencia de una malla o ranura activa hace fallar el comando.

### Propiedades de modificadores

`describeModifier(type)` devuelve directamente una lista con el mismo formato que `describeCommand(id).params`, o `null` para un tipo desconocido. `tests/fixtures/forma-modifier-rna-blender.py` extrae el RNA de Blender 5.3 con el mismo lector que el catálogo de comandos. Forma describe los ajustes que admite su pila, con sus valores iniciales y las extensiones de formato propio. Los alias de compatibilidad aparecen con `hidden: true`. Los ajustes angulares históricos de Forma que se guardan en grados mantienen esa convención.

La UI usa el `id` del descriptor como `property` en `execute('object.modifier_set_property', { modifier, property, value })`. Por ejemplo, `MIRROR.use_axis` recibe tres booleanos. Los vectores indican longitud en `size` y tipo de componente en `elementType`. La validación de §6 se aplica a la propiedad elegida, incluidos los rangos de cada componente numérico. Un identificador desconocido señala `paramId: 'property'` y un valor inválido señala `paramId: 'value'`.

#### Desplazamiento de ARRAY

Cada copia se desplaza con respecto a la anterior en espacio de objeto. El paso suma los componentes habilitados por estas propiedades.

| Propiedad | Valor inicial | Efecto |
|---|---|---|
| `use_relative_offset` | `true` | Habilita el desplazamiento relativo. |
| `relative_offset_displace` | `[1, 0, 0]` | Multiplica cada dimensión de la caja envolvente de la malla por el factor del eje correspondiente. |
| `use_constant_offset` | `false` | Habilita el desplazamiento constante. |
| `constant_offset_displace` | `[1, 0, 0]` | Añade una traslación XYZ en metros. Su descriptor tiene unidad `LENGTH`. |

Los proyectos anteriores que solo guardan `factor_x`, `factor_y` y `factor_z` conservan su desplazamiento relativo. Esos campos siguen almacenando los componentes de `relative_offset_displace`.

Un modificador `BOOLEAN` con un operando de objeto usa la malla evaluada de ese objeto en el mismo fotograma. Toma en cuenta su transformación y los modificadores habilitados para la vista, incluso si el operando está oculto.

## 6. Validación de parámetros

`execute` y `redoLast` validan los parámetros con el descriptor antes de ejecutar, de forma genérica para todos los comandos:

- Números y enteros fuera de `[hardMin, hardMax]` se recortan al rango, como hace Blender.
- Un enum con un valor desconocido, un tipo incorrecto o un parámetro inexistente lanza `FormaParameterError` con `{ commandId, paramId, reason }`. Los motivos correspondientes son `unknown-enum-value`, `wrong-type` y `unknown-parameter`. Si Forma admite un subconjunto de valores de un parámetro no enumerado, los valores excluidos usan `unsupported-value`.
- Un comando que falla por otra causa lanza `FormaCommandError` con `commandId` y el error original en `cause`. Cualquier fallo deja el documento, el estado observable y el historial intactos.

## 7. Garantías

- Atomicidad: si `execute` lanza, `snapshot()` y `saveDesign()` quedan idénticos a antes.
- Determinismo: mismo documento y misma secuencia de comandos producen el mismo `saveDesign()`.
- `meshes()` reutiliza la geometría de objetos que no cambiaron, para que la UI pueda comparar los arrays tipados por referencia. `loadDesign()` vacía las cachés de geometría.

## 8. Persistencia local

- `saveDesign()` escribe `flashcraft-project` v2. `loadDesign(text)` trata los archivos sin `version` como v1 y aplica una migración por versión. Conserva los campos adicionales del archivo y de la escena. Un archivo de una versión más reciente lanza `UnsupportedProjectVersionError` antes de modificar el engine.
- Las unidades se guardan en `scene.units`. Los documentos nuevos y los proyectos anteriores que omiten el campo usan `'m'`.
- `create()` y `open(id)` devuelven `{ id, engine, metadata, autosave, recovery, recovered }`. `listRecent()` y `listTrash()` devuelven metadatos con `name`, `modified` en ISO 8601, `size` en bytes y `thumbnail`, que inicialmente vale `null`. `rename(id, name)` cambia el nombre del proyecto. `duplicate(id, name?)` crea otro ID. `delete(id)` mueve el archivo guardado a la papelera y `restore(id)` lo devuelve a la biblioteca.
- `autosave.status` y `autosave.onStatus(listener)` exponen `{ status, error }`. Los estados son `idle`, `pending`, `saving`, `saved` y `error`. El autoguardado agrupa cambios con un retardo configurable. `save(id)` fuerza un guardado. `flushAutosave(id)` espera los cambios pendientes y sirve para la pausa de la app. Si hay una `TransformSession` abierta, devuelven `false`. El autoguardado reanuda los pasos pendientes al confirmar o cancelar la sesión. Un paso de escritura ya iniciado puede terminar durante la sesión.
- La biblioteca escribe el journal con el último archivo válido y la versión pendiente antes de publicar el proyecto. El renombrado del temporal al archivo principal confirma la escritura. Tras publicarla, el journal conserva una copia del nuevo archivo válido. Si se interrumpe la publicación, `open(id)` abre el último estado válido y ofrece la versión pendiente en `recovery` cuando el journal ya la contiene. `recover(id)` aplica esa versión al engine. El siguiente guardado la publica. Si el archivo principal se trunca, la biblioteca usa la copia válida del journal.
- El adaptador nativo usa `Directory.Data` de Capacitor. `read(path)` lee texto UTF-8 y `read(path, { binary: true })` devuelve bytes. El plugin transporta los bytes en base64. `write(path, data)` acepta cadenas y bytes. La publicación y los movimientos a la papelera dependen del renombrado atómico del adaptador.
