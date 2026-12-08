# Plan: Forma como generador 3D para agentes

Este plan describe una capa nueva sobre el motor de Forma (`learn/src/forma`) para que un agente de IA (Claude, Codex, cualquier cliente MCP) pueda **generar, comprobar y exportar modelos 3D con alta tasa de éxito y pocos tokens**. El resultado de un agente es un proyecto normal de Forma: se abre en la UI, conserva su historial de comandos de Blender y se sigue editando a mano.

Se basa en la rama `dev` (commit `973ed73`: 338 comandos registrados, 38 tipos de modificador) y en una prueba práctica de [Sculta](https://github.com/wrong-nebula/sculta) hecha el 8 de diciembre de 2026 (sección 2). Sculta es GPL-3.0: **de Sculta se toman ideas, no código**. Todo lo de este plan se escribe desde cero.

## 1. Qué buscamos

Un agente recibe un pedido ("una escuadra en L de 60 × 40 × 50 mm con dos agujeros de 6 mm y un refuerzo") y debe:

1. escribir un guion corto que construya el modelo,
2. recibir en una sola respuesta si el modelo es válido, sus medidas y una vista previa,
3. corregir con mensajes que digan qué cambiar,
4. entregar un proyecto `.flashcraft`, un GLB, un OBJ o un STL.

Metas medibles (sección 9): **pass@1 ≥ 70 % y pass@3 ≥ 95 %** en el banco de piezas mecánicas, **mediana ≤ 2 turnos**, y menos de 300 ms por evaluación en piezas normales.

## 2. Lo que enseñó la prueba de Sculta

Se escribieron 10 piezas en Sculta leyendo solo su referencia de 112 palabras, y se corrigieron solo con lo que Sculta devolvía.

| Resultado | Dato |
|---|---|
| Éxito | 4/10 piezas perfectas al primer intento, 9/10 al segundo, 10/10 al tercero |
| Errores detectados por la herramienta | 5 de 7: dos con error y sugerencia (bevel que se cruza, parámetros invertidos) y tres con lint (asa flotando, piezas que se interpenetran) |
| Errores **no** detectados | 2 de 7: una T de tubería con el ramal tapado (solo lo delataba el genus, g=1 en vez de 2) y un `mirror` que reflejó en vez de duplicar (solo se veía en el render) |
| Tiempo | 15–80 ms por pieza normal; 0,4 s una rosca de 13 600 caras |
| Escala | Placa con 25 / 100 / 361 agujeros: 0,16 / 1,9 / 18,6 s. La misma placa hecha con `array` falló a los 29 s con malla rota (la deshizo sola) |
| Tokens | Guiones de 3 a 10 líneas; respuesta de unas 5 líneas por evaluación |

Conclusiones para Forma:

- Lo que sube la tasa de éxito **no es el núcleo geométrico sino el circuito de comprobación**: rechazar lo roto, resumir el estado en una línea, medir holguras, avisar de piezas flotantes y mostrar una vista previa.
- Faltan **expectativas declaradas**: si el agente escribe `expect tee genus=2` a partir del pedido, los dos errores que Sculta no vio se habrían detectado solos.
- Las booleanas con muchas herramientas deben agruparse (unir los cortadores y restar una sola vez) y tener un presupuesto de tiempo.
- La semántica debe ser la de Blender (en Forma, Mirror duplica), y cualquier diferencia debe salir en la referencia corta.

## 3. Lo que Forma ya tiene y lo que falta

| Necesidad del agente | Forma hoy | Falta |
|---|---|---|
| Ejecutar operaciones | `execute(id, params)` con 338 comandos (`mesh` 149, `object` 122, `transform` 22, `uv` 45) y 38 modificadores | Un subconjunto chico con nombres cortos |
| Errores limpios | `FormaParameterError` y `FormaCommandError`; un fallo deja el documento intacto | Mensajes con línea del guion y sugerencia |
| Deshacer y rehacer | `undo`, `redo`, `saveDesign` y `loadDesign` deterministas | Revertir un guion completo (transacción) |
| Seleccionar sin pantalla | `forma.select` por índices, `mesh.select_axis`, `select_by_attribute`, `select_non_manifold` | **Selectores con nombre** (`top`, `vertical`, `z>0.5`) que calculen los índices |
| Saber si el modelo está bien | Nada central | **Resumen de malla**: cerrada, aristas rotas, genus, piezas sueltas, volumen y medidas |
| Comprobar un diseño | Nada | `clearance`, sección, lint y `expect` |
| Ver el resultado | Solo con Three.js en un navegador | **Render sin GPU** en Node |
| Hablar con el agente | Nada | CLI y servidor MCP |
| Exportar | `exportBytes('glb' \| 'obj')` | STL (impresión 3D) y unidades |

Ventaja de Forma frente a Sculta: lo que hace el agente queda **editable como en Blender** (historial, Adjust Last Operation, pila de modificadores). Desventaja: las booleanas y el rendimiento en JS hay que vigilarlos con presupuestos desde el principio.

## 4. Arquitectura

```
 agente ──► CLI  scripts/forma-agent.mjs ─┐
 agente ──► MCP  scripts/forma-mcp.mjs ───┤
 (futuro) panel de guiones en la UI ──────┤
                                          ▼
              learn/src/forma-agent/  (solo importa learn/src/forma/index.js)
              ├─ script/     lector y compilador de Forma Script → execute()
              ├─ select/     selectores con nombre → índices → forma.select
              ├─ diagnose/   resumen de malla, lint, expect, consultas
              ├─ render/     rasterizador por software + PNG
              └─ session.js  transacción, revisiones, diferencias y caducidad
                                          ▼
                              FormaEngine (sin cambios de comportamiento)
```

Reglas:

- La capa de agentes **solo usa la superficie pública** de `index.js`, como la UI. Si necesita algo más, se amplía el contrato con prueba (sección 5, F0).
- Cada paso del guion se convierte en **un comando de Forma con su entrada de historial**. Nada de mallas fabricadas por fuera del motor.
- Sin red y sin dependencias nuevas de ejecución: PNG con `fflate` (ya está), o `node:zlib` en la CLI.
- Funciona igual en Node y en el navegador (el motor no usa DOM), para poder llevarlo después a la UI.

## 5. Fases

Cada fase se entrega con sus pruebas `node:test`. Las tareas mecánicas van a Codex Sol, los algoritmos a Codex Astra, la revisión y la integración a Claude, como en `PLAN_TECNICO_FORMA.md` §7.

### F0 · Ampliar el contrato (chico) · ✅ hecho

Hecho en dos entregas: `evaluatedMesh(name)`, unidades del documento (`forma.set_units`) y `exportBytes('stl')` (F0a); `forma.mesh_from_data` y desplazamiento constante de ARRAY con los valores por defecto de Blender (F0b). Pruebas en `tests/forma-contract.test.mjs` y `tests/forma-mesh-from-data.test.mjs`; contrato en `forma-engine-contract.md`.


- `engine.evaluatedMesh(name)`: topología poligonal evaluada (con modificadores) en espacio de mundo, con el mismo formato que `editOverlay()` (`positions`, `faceOffsets`, `faceIndices`, `edgePairs`). `meshes()` no basta: está triangulada y duplica vértices en las costuras.
- `forma.mesh_from_data`: crea un objeto desde puntos y caras (perfiles para revolver o extruir).
- Exportar STL (`exportBytes('stl')`), y unidades del documento (`m`, `cm`, `mm`) guardadas en el proyecto.
- Prueba: `tests/forma-contract.test.mjs` ampliado.

### F1 · Resumen de malla (chico, alto valor) · ✅ hecho

Implementado en `learn/src/forma-agent/diagnose.js` (`diagnose`, `formatDiagnosis`, `diagnoseEngine`) con 11 pruebas en `tests/forma-agent-diagnose.test.mjs`. Acepta la jaula de edición, el formato de malla de Forma y los triángulos de `meshes()` (los suelda). Con 50 176 caras tarda unos 22 ms en caliente. Hasta que exista `evaluatedMesh` (F0), `diagnoseEngine` lee `meshes()` y cuenta triángulos (`T=`).


Función pura `diagnose(mesh)` sobre la topología de F0:

| Campo | Significado |
|---|---|
| `V E F` | Conteos |
| `WT` | Cerrada: ninguna arista con una sola cara |
| `NM` / `NMV` | Aristas con más de dos caras / vértices con abanico roto |
| `CW` | Orientación de caras coherente |
| `B` | Aristas de borde |
| `deg` / `nan` | Caras degeneradas / coordenadas no finitas |
| `shells` | Piezas sueltas (unión-búsqueda) |
| `g` | Genus por pieza cerrada: g = (2 − χ) / 2, con χ = V − E + F |
| `vol`, `area`, `bbox`, `size` | Volumen con signo, área y medidas |

Formato de una línea, igual en la CLI y en MCP:

```
- leaf_a: V=275 F=554 WT=ok NM=0 B=0 g=2 shells=1 vol=2863 size=[36,6,40]
```

Pruebas: cubo (g=0), toro (g=1), plano (B=4), dos cubos unidos con `object.join` (shells=2), una cara invertida (CW=false), NaN, y un abanico roto.

### F2 · Selectores con nombre (mediano) · ✅ hecho

Selectores (F2a): `learn/src/forma-agent/select/` (`parseSelector`, `evaluateSelector`, `select`) con la semántica de `FORMA_SCRIPT.md` §9, en coordenadas de mundo y unidad del guion. Etiquetas (F2b): `tag(engine, objeto, nombre)` guarda la selección en el atributo booleano de cara `tag_<nombre>` y `tag:nombre` la recupera; sobreviven a otras operaciones y al guardado. Pruebas en `tests/forma-agent-select.test.mjs`. Hueco de contrato: `editOverlay()` no expone atributos, así que las etiquetas se leen de `saveDesign()`; conviene una lectura pública de atributos de cara antes de usar etiquetas en proyectos grandes.


Resuelven el problema de los índices que cambian después de cada operación: el selector se **evalúa en el momento** sobre la jaula de edición y se traduce en `forma.select`.

| Dominio | Selectores |
|---|---|
| Caras | `all`, `top`, `bottom`, `front`, `back`, `left`, `right`, `sides`, `normal(x,y,z, tol=10)`, `max z`, `min x`…, `z>0.5`, `x<0`, `area>0.01`, `sides=4`, `near (x,y,z)` |
| Aristas | `vertical`, `horizontal`, `sharp(30)`, `boundary`, `top_rim`, `bottom_rim`, `outer_rim`, `loop near (x,y,z)`, `ring near (x,y,z)`, `between(top, sides)` |
| Vértices | `all`, `z>…`, `near (x,y,z) r=…`, `boundary` |
| Combinar | `and`, `or`, `not`, paréntesis |

- Si un selector no encuentra nada, es un **error** con la lista de lo que sí hay (`top: 0 caras; normales disponibles: +Z(1) −Z(1) laterales(32)`).
- Etiquetas persistentes (segunda parte): `tag name` guarda la selección como atributo booleano de cara con `mesh.attribute_set`, y `select tag:name` la recupera con `select_by_attribute`. Sobreviven a otras operaciones y se guardan en el proyecto.
- Pruebas sobre las primitivas: el cubo tiene 1 cara `top`; un cilindro de 32 lados tiene 32 aristas `top_rim`; `loop near` coincide con `select_edge_loop_multi`.

### F3 · Forma Script (mediano) · ✅ hecho

Lector (F3a): `learn/src/forma-agent/script/` (`parseScript`, `evaluateExpression`, `resolveArgs`, `FormaScriptError`), pruebas en `tests/forma-agent-script-parse.test.mjs`. Compilador y ejecutor (F3b): `compileStatement` y `runScript`, pruebas en `tests/forma-agent-script-compile.test.mjs`. Comprobaciones, respuesta y `spec` (F3c): `evaluateScript`, `formatResult`, `script/checks.js`, `script/result.js`, `script/spec.js` (576 de 600 tokens), pruebas en `tests/forma-agent-script-check.test.mjs`. Las cinco piezas de §17 dan `OK` con todos sus `expect`.

**Hallazgos de F3b, ya resueltos:**

1. Triángulos de área cero en la costura de la booleana EXACT: la reconstrucción de caras ya los junta por cara de origen (T: 36 → 0; taza: 19 → 0).
2. Cortadores que se cruzan entre sí, unidos en un solo auxiliar: §8 ahora agrupa solo cortadores disjuntos, con un BOOLEAN por grupo (la T da g=2).
3. Bisagra: resuelta con el nuevo agrupamiento. Carcasa: el guion ponía los postes por encima del suelo (`solidify` simple deja el suelo a 2/√3 mm en las esquinas, como Blender); ahora se solapan.
4. Motor: `transform.rotate` en radianes, `transform.resize` con `orient_type` LOCAL, extruir una cara suelta cierra el prisma, y `forma.material_slot_set` para `use`. Los operandos de BOOLEAN usan su malla evaluada, como en Blender.
5. Rendimiento: la taza pasó de ~2,3 s (~670 ms tras G4) a ~170 ms.

El ejemplo de §2 también da `OK`: las caras con varios agujeros de cortadores girados se rehacen como contornos simples.

Especificación completa en [FORMA_SCRIPT.md](FORMA_SCRIPT.md): gramática, traducción exacta a comandos, unidades, selectores, `expect`, formato de respuesta, catálogo de errores, texto de `spec` y pruebas de aceptación. Lo que sigue es el resumen.


Un guion de una instrucción por línea que se compila a comandos de Forma. Nombres de Blender, sintaxis mínima:

```
units mm
let t = 5
base = cube size=(60, 40, t) at=(0, 0, t/2)
wall = cube size=(t, 40, 50) at=(-27.5, 0, 25)
rib  = profile [(0,0), (25,0), (0,25)] plane=xz at=(-25, 0, t) | extrude_y 4
base | join wall rib
base | bevel edges vertical width=2 segments=2
holes = cylinder r=3 depth=20 at=[(10, -12, 0), (10, 12, 0)]
base | boolean difference holes
expect base solid shells=1 g=2 size=(60, 40, 50)
```

Partes del lenguaje:

| Parte | Ejemplos | Se compila a |
|---|---|---|
| Crear | `cube`, `cylinder`, `cone`, `uv_sphere`, `ico_sphere`, `torus`, `plane`, `circle`, `grid`, `profile [...]` | `mesh.primitive_*_add`, `forma.mesh_from_data` |
| Varias copias | `at=[(...), (...)]` y listas por comprensión (también anidadas) | Una copia por punto, unidas en un objeto |
| Objeto | `move`, `rotate`, `scale`, `apply`, `copy`, `join`, `delete`, `hide`, `material` | `transform.*`, `object.*` |
| Modificadores | `bevel`, `subsurf`, `mirror x`, `array count= offset=`, `solidify`, `boolean difference\|union\|intersect`, `simple_deform`, `screw`, `remesh`, `mod TIPO prop=valor` | `object.modifier_add` + `modifier_set_property` |
| Edit Mode | `select faces top \| extrude 0.3`, `inset`, `bevel`, `loopcut cuts=2 near=(...)`, `subdivide`, `spin 360 axis=z steps=64`, `bridge`, `fill`, `merge`, `dissolve`, `symmetrize x`, `bisect` | `forma.select` + `mesh.*` |
| Escape | `cmd mesh.poke offset=0.1` | Cualquiera de los 338 comandos |
| Comprobar | `expect`, `query clearance a b`, `query section a z=0.5`, `query measure a` | F5 |

Decisiones:

- **Una línea, un objeto**: `a | paso | paso`. Si un paso de Edit Mode sigue a `select`, la línea entra en Edit Mode y vuelve a modo Objeto al terminar.
- **Booleanas como modificador** (no destructivas): el cortador se oculta y sigue editable en la UI. Varias herramientas de una lista `at=` se unen antes y se restan una sola vez.
- **Árbol JSON equivalente**: cada línea tiene una forma JSON (`{ target, steps: [{ verb, args }] }`) para clientes que prefieran datos estructurados.
- **Errores con línea y arreglo**: `ERR line 6 \`bevel width=2\`: las caras se cruzan cerca de (-19.3, -7.2, 9.1); prueba width<=1.2 o clamp=true`.
- El guion se guarda en los metadatos del proyecto (`saveDesign(metadata)`) para volver a ejecutarlo con otros valores.
- `forma-agent spec` imprime la referencia: **máximo 600 tokens** para el núcleo y temas aparte (`--topic edit|modifiers|select|uv`). Una prueba vigila ese tope.
- Gramática GBNF opcional al final, para decodificación restringida en modelos locales.

### F4 · Evaluación estricta y sesión (chico) · ✅ hecho

- `createSession({ engine } = {})` conserva un motor. `eval(text)` evalúa sobre el documento actual y mantiene las variables, las unidades y las marcas `open`. Guarda el diseño antes de empezar y lo restaura si falla un paso, un `expect` o la comprobación de sólidos. La revisión sube con cada confirmación.
- `formatResult` añade la revisión al encabezado y resume los objetos visibles sin cambios como `= 4 unchanged`. Muestra también las bajas y las reversiones. `status()` indica si el render o la última exportación corresponden al documento actual. `markRender()` y `markExport(format)` registran la revisión, y `export('stl', { objects })` llama a la exportación binaria del motor.
- `history('undo' | 'redo')` restaura evaluaciones enteras mediante una pila de `saveDesign()` y `loadDesign()`. El historial del motor registra comandos individuales y puede descartar pasos de una misma evaluación. `history('checkpoint', nombre)` guarda un punto y usa `default` si se omite el nombre. `reset()` vuelve al documento vacío con revisión 0 y `reset(nombre)` vuelve a un punto guardado. Ambos reinician las pilas de deshacer y rehacer y conservan los puntos guardados.
- `save()` guarda el guion acumulado y el contexto. `load(design)` inicia el historial de sesión en revisión 0. Las pruebas están en `tests/forma-agent-session.test.mjs`.

### F5 · Consultas, lint y `expect` (mediano, algorítmico) · ✅ hecho

BVH y `clearance` hechos (F5a): `learn/src/forma-agent/bvh.js` y `clearance.js` (`clearance`, `contactGraph`, `formatClearance`), con pruebas en `tests/forma-agent-clearance.test.mjs`; dos esferas de 20 000 triángulos en ~12 ms. `section` y lint hechos (F5b): `section.js` y `lint.js` (FLOATING, INTERPENETRATING, THIN_WALL, TINY_EDGE, FLIPPED, NONPLANAR_NGON), pruebas en `tests/forma-agent-section-lint.test.mjs`; lint de 20 000 triángulos en ~15 ms. `expect` y `query` hechos con F3c (`script/checks.js`).


- Árbol de cajas (BVH) de triángulos, compartido por todo lo de esta fase.
- `clearance(a, b)`: distancia mínima o `INTERSECTING`, con puntos más cercanos.
- `section(a, z)`: contornos, área y perímetro del corte.
- Grafo de contactos de un ensamble: `INTERSECTING`, `CONTACT`, `NEAR_GAP`, `DISJOINT`.
- Lint (sin costo si todo está bien): pieza flotante (`shells>1` no pedido), piezas que se interpenetran, pared delgada (rayos hacia dentro, mínimo y percentil 1), aristas diminutas, normales invertidas, escala sin aplicar, n-gonos no planos antes de exportar.
- `expect` (lo que le faltó a Sculta): `solid`, `open`, `g=`, `shells=`, `size=(...) tol=`, `vol≈… tol=2%`, `a clear b >= 0.3`, `a touches b`, `faces<=20000`. Un `expect` fallido es un error de la evaluación, con el valor medido.

### F6 · Vista previa sin GPU (mediano, algorítmico)

- Rasterizador por software en JS: z-buffer, sombreado por normal, contorno por saltos de profundidad y de normal, y aristas opcionales.
- Vistas: `quad` (frente, derecha, arriba, iso), `iso`, `front`, `top`…; varios objetos con sus colores de material.
- **Resaltar la selección** en rojo: el agente comprueba que `select faces top` tomó lo que quería antes de extruir. Sculta no tiene esto.
- Meta: 4 vistas de 512 px en menos de 80 ms con 50 000 triángulos en Node.
- Prueba de parecido contra el render de Three.js que ya usa `tests/browser/learn-verify.spec.mjs`.

### F7 · CLI y MCP (chico) · ✅ hecho

CLI:

```sh
node scripts/forma-agent.mjs spec
node scripts/forma-agent.mjs eval pieza.forma [--in base.flashcraft] --out pieza.glb --out pieza.flashcraft [--render vista.png] [--json] [--log diario.jsonl]
node scripts/forma-agent.mjs inspect pieza.flashcraft [--object base] [--lint] [--json]
```

`scripts/forma-agent-mcp.mjs` sirve MCP por stdio con **4 herramientas** y presupuesto de **≤ 1000 tokens** entre todas:

| Herramienta | Qué hace |
|---|---|
| `eval` | Ejecuta un guion sobre el documento de la sesión y escribe las salidas de `out` si la evaluación confirma la revisión |
| `inspect` | Resumen, detalle de un objeto, lint, consultas y referencia básica con `topic: "spec"` |
| `history` | `checkpoint`, `undo`, `redo`, `reset` |
| `export` | Escribe `glb`, `obj`, `stl` o `flashcraft` y registra la revisión exportada |

F6 incorporará la vista previa. Por ahora `--render` y las rutas `.png` devuelven un aviso. Los temas adicionales de `spec` están pendientes.

El diario JSONL opcional usa `--log` en la CLI y `FORMA_AGENT_LOG` en MCP. Cada registro incluye `t`, `tool`, `args`, `status`, `ms` y `rev` para el banco de pruebas. Las pruebas están en `tests/forma-agent-cli.test.mjs` y `tests/forma-agent-mcp.test.mjs`. El [README](../../learn/src/forma-agent/README.md) explica cómo registrar el servidor.

### F8 · Banco de pruebas (mediano) · 🟡 primera versión

Sin esto no se puede decir que hay "mucho éxito".

- **Tareas** (unas 20), cada una con pedido en texto y comprobador por especificación: medidas, volumen, genus, piezas, holguras y `solid`.
  - Mecánicas: brida, escuadra con refuerzo, carcasa con tapa, bisagra, T de tubería, placa con 100 agujeros, soporte de teléfono.
  - Estilo Blender: mesa y banco, taza con asa hecha en Edit Mode, estantería con Array, lámpara, silla.
  - Suaves: personaje simple con Subdivision Surface y Mirror.
- **Referencias de Blender real** cuando haga falta comparar forma (IoU), generadas con el pipeline `bpy` que ya existe en `learn/pipeline/`.
- **Métricas**: pass@1, pass@3, turnos, tokens, tiempo y tipo de fallo.
- **Comparaciones**: el mismo banco con `execute` JSON crudo (sin Forma Script) para medir lo que aporta el lenguaje, y con Sculta como referencia externa.
- Se corre con sesiones de agente (Claude Code, Codex) que solo leen `spec`; los resultados se guardan en `bench/forma-agent/results/`.

**Primera versión** (`bench/forma-agent/`, ver su README): 12 tareas (9 mecánicas y 3 de estilo Blender) con comprobador por especificación y una solución de referencia cada una (`tests/forma-agent-bench.test.mjs` comprueba que todas pasan). El agente recibe solo el pedido, el comando de la CLI y el texto de `spec`.

**Primeros números** (8 dic 2026, Codex `gpt-6.2-sol`, esfuerzo medio, un intento; la corrida se detuvo por cuota tras 9 tareas): **pass@1 9/9**, 5,9 evaluaciones de media, 58 s y ~250 000 tokens por tarea (casi todos de entrada en caché; ~1 900 de salida). Lo que costó evaluaciones:

- `applymods` tras una booleana fallaba siempre en el motor («Missing Boolean mesh»): 8 de 9 tareas perdieron dos evaluaciones. Corregido.
- Los agentes ponían los `expect` al principio («write expects from the request first» en `spec`). Corregido el texto.
- Pendiente: tras revertir, la primera línea dice `rev=0 unit=m objects=0` (debería mostrar la unidad del guion); restar dos cilindros coaxiales de 64 lados tarda ~3 s.

Falta: correr las 3 tareas restantes y repetir las 12 con las correcciones; pass@3; la comparación con `execute` JSON crudo; tareas suaves (personaje con Subdivision y Mirror) y referencias de Blender real.

### F9 · Después

- Comandos propios de Forma para piezas frecuentes, con historial: `forma.gear`, `forma.thread`, `forma.pipe`, `forma.loft`.
- Colocación relativa: `on(base)`, `align z min 0`.
- Panel de guiones en la UI de Forma (editar, ejecutar, ver el resumen). Un asistente dentro del APK necesitaría red para hablar con un modelo, y hoy el APK no pide INTERNET: es una decisión aparte.

## 6. Orden y tamaño

| Fase | Depende de | Tamaño | Quién |
|---|---|---|---|
| F0 Contrato · ✅ hecho | — | Chico | Sol |
| G4 Booleana rápida (filtro de flotantes sobre los predicados exactos + poda con BVH) · ✅ hecho | — | Mediano | Astra |
| F1 Resumen de malla | F0 | Chico | Sol |
| F2 Selectores · ✅ hecho | F0 | Mediano | Sol, revisa Claude |
| F3 Forma Script | F1, F2 | Mediano | Claude diseña, Sol implementa |
| F4 Estricta y sesión | F1, F3 | Chico | Sol |
| F7 CLI y MCP | F3, F4 | Chico | Sol |
| F8 Banco (primera versión) · 🟡 primeros números | F7 | Mediano | Claude |
| F5 Consultas y lint · ✅ | F1 | Mediano | Astra |
| F6 Vista previa | F0 | Mediano | Astra |

El primer hito útil es **F0 + F1 + F2 + F3 + F4 + F7 + la parte de F5 con `clearance` y `expect`**: un agente externo ya puede construir piezas mecánicas, comprobarlas y exportarlas a STL. El resto de F5 y F6 suben la tasa de éxito y se pueden hacer en paralelo. F8 empieza en cuanto hay CLI, para medir cada fase siguiente.

## 7. Presupuestos que vigilan las pruebas

| Presupuesto | Tope |
|---|---|
| Referencia `spec` del núcleo | 600 tokens |
| Esquemas de las 4 herramientas MCP | 1000 tokens |
| Respuesta de `eval` de una pieza sana | 10 líneas |
| `eval` de una pieza normal (≤ 20 pasos, ≤ 20 000 caras) | 300 ms en Node |
| `diagnose` con 50 000 caras | 30 ms |
| Render `quad` de 512 px con 50 000 triángulos | 80 ms |
| Booleana con 100 cortadores agrupados | 3 s, o error claro antes del tope |

## 8. Riesgos

| Riesgo | Cómo se controla |
|---|---|
| Booleanas lentas: medido el 8 de diciembre, la booleana EXACT tardaba unos 13 s en restar un cilindro de 32 lados a un cubo. **G4 hecho:** filtro de signo en flotantes con cota de error y BigInt solo en casos dudosos, BVH de caras y búsqueda de puentes acotada; el mismo caso tarda ~60 ms con salida idéntica (fixture `tests/fixtures/boolean-golden.json`), y una placa con 25 agujeros, ~0,5 s | Pendiente: agrupar cortadores, presupuesto de tiempo y la prueba de la placa de 100 agujeros |
| El lenguaje crece sin control | Núcleo de unos 30 verbos y `cmd` para todo lo demás; el tope de 600 tokens obliga a elegir |
| Diferencias con Blender que confunden al agente | Mismos nombres y semántica de Blender; las diferencias se listan en `spec` |
| El agente no ve el modelo | Resumen + `expect` + render con selección resaltada |
| Índices que cambian tras cada operación | Selectores evaluados en cada paso y etiquetas como atributos |
| Licencia | Nada de código de Sculta; solo ideas descritas en este documento |

## 9. Cómo sabremos que funciona

1. Con F7 terminada, el banco corre de punta a punta y guarda resultados.
2. Las piezas mecánicas llegan a pass@1 ≥ 70 % y pass@3 ≥ 95 %, con mediana ≤ 2 turnos.
3. Forma Script usa al menos un 50 % menos de tokens que `execute` JSON crudo en el mismo banco, con igual o mejor éxito.
4. Cada proyecto generado se abre en la UI de Forma, muestra su historial y se puede seguir editando.

## 10. Decisiones tomadas

Freeman decidió el 8 de diciembre de 2026:

1. **Primer público: agentes externos por MCP** (Claude Code, Codex y otros clientes). F7 es parte del primer hito. El panel de guiones en la UI y un asistente dentro del APK quedan para después de F9.
2. **Prioridad: piezas mecánicas** (mm, STL, holguras, agujeros, ensambles). STL y unidades entran en F0; `clearance` y `expect` de F5 suben al primer hito; el banco empieza por las tareas mecánicas.
3. **Booleanas como modificador** editable, con `apply` explícito. El agrupamiento de cortadores y el presupuesto de tiempo son obligatorios desde F3.

## 11. Reparto entre sesiones

| Trabajo | Quién | Por qué |
|---|---|---|
| F1 Resumen de malla (función pura sobre topología, sin tocar el motor) | Sesión en la nube de Claude | No depende de F0 ni del contrato; fija el formato de diagnóstico que usan las demás fases |
| Especificación de Forma Script (gramática, verbos → comandos exactos, formato de errores, texto de `spec`) | Sesión en la nube de Claude | Es diseño, no implementación; F2, F3 y F7 se apoyan en ella |
| F0, F2, F3 (implementación), F4, F7 | Sesión local de Claude con Codex Sol | Tareas acotadas con prueba de aceptación, sobre `dev` |
| F5 núcleo (BVH, `clearance`, lint), F6 vista previa | Sesión local de Claude con Codex Astra | Algoritmos con medición de rendimiento |
| F8 banco | Sesión local de Claude | Necesita la CLI de F7 |

La sesión en la nube entrega su trabajo en una rama propia con pruebas `node:test`; la sesión local la fusiona en `dev`.
