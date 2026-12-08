# Forma Script

`parseScript(text)` devuelve `{ statements }`. Cada instrucción incluye en `line` la línea de su primer token. El árbol se puede guardar en JSON y volver a cargar para evaluarlo.

| Sintaxis | Campos además de `line` |
| --- | --- |
| `a = box ...` | `{ target, create: { verb, args }, steps }` |
| `a \| step ...` | `{ target, create: null, steps }` |
| `units mm` | `{ type: 'units', unit }` |
| `let x = expr` | `{ type: 'let', name, value }` |
| `join a b`, `delete a`, `open a` | `{ type: 'join' \| 'delete' \| 'open', names }`, con los nombres en el orden del guion |
| `b = copy a ...` | `{ type: 'copy', target, source, args }` |
| `material steel ...` | `{ type: 'material', name, args }` |
| `expect a ...` | `{ type: 'expect', target, checks }` |
| `query clearance a b` | `{ type: 'query', query: 'clearance', target, other }` |
| `query section a z=v` | `{ type: 'query', query: 'section', target, args: { z } }` |
| `query measure a` | `{ type: 'query', query: 'measure', target }` |

Cada paso tiene la forma `{ verb, args }`. Los argumentos con nombre son propiedades directas de `args`. Cuando se repite uno, prevalece el último valor. Los argumentos posicionales van en orden en `$positional`, incluida la expresión de puntos de `profile` y el identificador literal que encabeza `cmd`. Los argumentos de `select` son `{ domain, selector, operation }`. El texto de `selector` conserva los espacios y saltos de línea internos una vez retirados los comentarios. Los valores de `operation` son `set`, `add` y `sub`.

En `expect`, cada comprobación guarda su palabra clave en `type`. Las comprobaciones `g`, `shells`, `size`, `vol` y `faces` incluyen una expresión `value`. Con `tol=`, `size` y `vol` incluyen además `tolerance` y el booleano `relative`. Las tolerancias relativas guardan el porcentaje tal como se escribe (`2` para `2%`). `clear` guarda el otro objeto en `other` y la distancia mínima en `value`. `touches` guarda el otro objeto en `other`.

Los literales numéricos son números JSON. Los nombres, la negación unaria, las operaciones infijas y las llamadas usan nodos `name`, `negate`, `binary` y `call` con sus coordenadas en el guion. Los nodos `tuple` y `list` contienen `items`. Un nodo `comprehension` contiene la expresión `value` y las cláusulas `clauses` en orden, cada una con una variable `name`, los argumentos de `range` en `args` y sus coordenadas. Los diagnósticos indican la línea lógica en `line`, la columna física del token en `col` y su línea física en `physicalLine`.

Para enlazar variables, llama a `evaluateExpression(statement, env)` por cada `let` en el orden del guion con el mismo objeto mutable. Usa ese entorno en `evaluateExpression(node, env)` y `resolveArgs(step, env)` para las expresiones siguientes. Las tuplas y las listas se evalúan como arrays. Los nombres predefinidos son `pi`, `true` y `false`. Cuando el significado de un nombre depende de un verbo o de un descriptor, el llamador proporciona los nombres de objeto y los valores enumerados en el entorno. Las direcciones con signo de `symmetrize` son literales. La aritmética y las funciones matemáticas operan sobre números. `sin`, `cos` y `tan` reciben grados, y `atan2` devuelve grados.

## Compilación y ejecución

`compileStatement(statement, env, ctx)` recibe una instrucción del árbol, las variables `let` evaluadas y un contexto con `describeCommand(id)`, `describeModifier(type)` y `unit` (por defecto, `m`). Actualiza la unidad después de cada instrucción `units`. Las llamadas toman la forma `{ id, params }`. El compilador usa los descriptores del motor para convertir longitudes a metros y rotaciones a radianes. Los valores sin unidad, como `SIMPLE_DEFORM.angle`, conservan su valor. Una cadena vacía en `modifier` indica el modificador activo, que fija cada llamada a `object.modifier_add`.

El compilador también emite operaciones que requieren consultar la escena o la jaula de edición.

| Operación | Ejecución |
| --- | --- |
| `{ op: 'activate', name }` | Selecciona el objeto con `object.select_set`. |
| `{ op: 'select_objects', names }` | Selecciona los objetos para unirlos o borrarlos y deja activo el primero. |
| `{ op: 'rename', name }` | Renombra el objeto activo mediante el motor. |
| `{ op: 'z0', value }` | Lee el mínimo Z evaluado en espacio de mundo y traslada el objeto para situar su base en `value` metros. |
| `{ op: 'pattern', points }` | Duplica el objeto desde el primer punto a los demás puntos, en metros, y une las copias en una malla. |
| `{ op: 'select', domain, selector, operation }` | Evalúa el selector sobre la jaula de edición en espacio de mundo y en las unidades del guion, y envía los índices a `forma.select`. |
| `{ op: 'loopcut_edge', point, cuts }` | Busca la arista visible más próxima al punto de mundo en metros y envía su índice y el número de cortes a `mesh.loopcut_slide`. |
| `{ op: 'tag', name }` | Etiqueta las caras seleccionadas con el ayudante de F2b, cuando está disponible. |
| `{ op: 'boolean', target, names, settings }` | Agrupa los cortadores y añade un BOOLEAN por grupo con los ajustes compilados. |
| `{ op: 'apply_modifiers' }` | Aplica los modificadores del objeto activo de arriba abajo. |
| `{ op: 'material', params }` | Declara el material con `material.new` en una malla temporal y elimina esa malla. |
| `{ op: 'use_material', name }` | Vincula el material existente a la ranura activa con `forma.material_slot_set`. Si la malla carece de ranuras, crea una primero. |
| `{ op: 'open', names }` | Registra que los objetos se declaran abiertos para su validación posterior. |

Cada grupo de cortadores conserva un tramo consecutivo del guion. El ejecutor compara las cajas envolventes y usa `clearance` sobre las mallas evaluadas cuando las cajas se tocan o se solapan. Si el siguiente cortador toca o se cruza con alguno del grupo, empieza otro. Un cortador único se enlaza directamente al modificador. Para un grupo de varios cortadores, se aplican los modificadores habilitados en sus copias, que se unen en un auxiliar `_cut_<target>_<n>`. El resultado conserva un solo modificador para un patrón de 25 agujeros disjuntos. El ejecutor oculta los cortadores y auxiliares y reactiva el objeto de destino.

`runScript(engine, text, { onCall, validate = true } = {})` lee, ejecuta y comprueba las instrucciones en orden. Devuelve `{ objects, calls, statements }`. `objects` contiene las entradas del resumen del motor con un booleano adicional `open`. `calls` guarda cada par `{ id, params }` enviado al motor, incluidos los índices de selección. La función opcional `onCall(call)` recibe cada llamada exitosa en ese mismo orden. Los errores se lanzan como `FormaScriptError` y las comprobaciones fallidas como `FormaScriptFailure`. Usa `validate: false` para obtener la traza de compilación y ejecución con el comportamiento de F3b.

El ejecutor vuelve al modo Objeto después de cada instrucción y oculta los auxiliares cuyo nombre empieza por guion bajo al final del guion. Las comprobaciones y las consultas leen la malla evaluada en su línea y en la unidad vigente. Las comprobaciones de sólidos por defecto usan la escena visible al final. Si falla un paso, el historial conserva los anteriores. La reversión del guion completo corresponde a F4.

## Evaluación y respuesta

`evaluateScript(engine, text, { onCall } = {})` devuelve un resultado serializable con `status`, `exitCode`, `ms`, `unit`, `objects`, `hidden`, `checks`, `queries` y `lint`. Ante un error o una comprobación fallida devuelve también `error` y `line`. `checks` conserva los valores medidos de las comprobaciones explícitas y `error.check` detalla la comprobación que detuvo la ejecución, incluida una comprobación implícita de sólido. Las consultas indisponibles llevan un mensaje en su propio campo `error` y el guion continúa.

`formatResult(result)` convierte la respuesta al texto de §11. Presenta el resumen F1 de los objetos visibles y cuenta también los ocultos en el encabezado. Los campos opcionales `rev` y `rolledBackTo` quedan disponibles para F4.

Con estado `OK`, `design` contiene el archivo serializado por `engine.saveDesign({ formaScript: text })`. El llamador puede escribirlo en el destino de su elección. El motor ya admite ese argumento y conserva los demás metadatos al serializar. `spec` exporta el texto de §14 desde `spec.js`.
