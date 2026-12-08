# Prototipo conectado de la UI híbrida D + A

Prototipo funcional de la dirección elegida en los mockups («Workbench» con ergonomía de hojas para el pulgar), conectado al motor real a través de `learn/src/forma/index.js`, siguiendo [`../learn/PLAN_TECNICO_FORMA.md`](../learn/PLAN_TECNICO_FORMA.md) §3. Es un prototipo: sirve para probar la interacción y el contrato, no es la UI de producción.

## Cómo abrirlo

- Web: `npm run dev` y abrir `/learn/forma.html`. Conviene la emulación de teléfono del navegador.
- Prueba de navegador: `tests/browser/forma-ui.spec.mjs` recorre el flujo del brief en un Pixel 7 emulado: añadir cubo, Edit Mode, seleccionar una cara, extruir, ajustar la distancia, Bevel y saltar en el historial. También comprueba que no haya peticiones fuera de `/learn/`.

## Qué hay

| Pieza | Archivo | Contrato que usa |
|---|---|---|
| Arranque, biblioteca y autoguardado | `learn/src/forma-ui/main.js` | §3.1 (`FormaProjectLibrary`, `MemoryStorageAdapter` en navegador) |
| Viewport Three.js con la cámara del motor | `viewport.js` | §3.2 (`createView`, `meshes()` comparando referencias, `onChange`) |
| Gestos: tocar, orbitar, desplazar, pellizcar, transformar | `gestures.js` | §3.2, §3.3 y §3.5 (`pick`, `selectAll`, `beginTransform`) |
| Panel «Adjust Last Operation» y propiedades | `params.js` | §3.4 (`describeCommand`, `redoLast`), sin conocer ningún operador |
| Hojas: Add, Operators (los 357 comandos, con buscador), Modifiers, History | `main.js` | §3.4, §3.6 y §3.7 |
| Lecturas temporales de huecos del motor | `engine-gaps.js` | **Fuera del contrato**: C1 (jaula de Edit Mode), C2 (pila de modificadores) y la lista del historial. Solo leen `engine.document`, nunca escriben, y se borran cuando el motor exponga esos datos. |

Distribución: en vertical, la cabecera de Workbench (modo, V/E/F, deshacer y rehacer) va arriba, la barra de herramientas a la izquierda y las pestañas abajo, al alcance del pulgar. Al abrir una hoja o el panel de ajuste, el viewport se encoge, como el área dividida de Blender, en vez de quedar tapado. En una tablet en horizontal, los paneles se acoplan a la derecha.

## Hallazgos para el motor

Salieron al conectar la UI. No se tocó `learn/src/forma`.

1. `mesh.extrude_region_move` aplica `TRANSFORM_OT_translate.value` en ejes globales aunque `orient_type` sea `NORMAL`, porque no se pasa `orient_matrix`. Una cara lateral extruida con `[0, 0, 0.5]` sube en Z. El prototipo usa `mesh.extrude_region_shrink_fatten` en modo cara, que sí sigue la normal.
2. `describeCommand()` lista los parámetros en orden alfabético. El orden RNA de Blender, que es el que debería ver la persona, solo sobrevive en el orden de claves de `lastCommand.params`. Propuesta: que el descriptor conserve el orden RNA.
3. `object.modifier_add` deja `name: ""`. Los modificadores se buscan por nombre o por tipo, así que dos del mismo tipo no se distinguen (se suma a C2).
4. Los comandos de modificadores exigen Object Mode. En Blender el panel de modificadores también funciona en Edit Mode.
5. `mesh.primitive_monkey_add` crea un objeto llamado «Cube» (en Blender, «Suzanne»).
6. El historial completo (las etiquetas de cada paso) no está en el contrato. Propuesta: `snapshot().history.entries`.
7. `mesh.bevel` solo admite `affect: 'EDGES'`.

## Coste de mantener varios diseños

Del código del prototipo (unas 1 240 líneas), cerca de dos tercios no dependen del diseño: la conexión con el motor, el viewport, los gestos, el generador de paneles a partir de descriptores y el contenido de las hojas. El otro tercio es la «carcasa»: la distribución, los estilos y dónde vive cada pieza. Varios diseños son viables si se comparten esas piezas y solo cambia la carcasa.

| Diseño adicional | Qué hay que construir | Esfuerzo aproximado |
|---|---|---|
| A · Sheets pura | Otra carcasa con los mismos componentes | 1–2 días |
| D · Workbench pura (tablet o escritorio) | Carcasa con Properties fijo. El modo horizontal ya existe | 1–2 días |
| B · Radial | Componente de menú radial, dial de parámetros y modo para zurdos | 4–6 días |
| C · Gesture | Selección automática de elemento, extruir arrastrando la cara, sugerencias según el contexto y resolver los conflictos de gestos | 6–10 días |

Coste recurrente: cada función nueva (materiales C3, UV, vertex groups, Outliner) hay que colocarla en cada carcasa y probarla con su propio flujo de Playwright, más la prueba en el teléfono. Se puede calcular entre medio día y un día por función y por carcasa. Con 4 diseños, el coste de cada función casi se cuadruplica en la parte de UI.

Recomendación: una sola carcasa (el híbrido) con variantes de distribución por tamaño de pantalla. El menú radial (B) y los gestos (C) pueden entrar más adelante como **métodos de entrada opcionales** sobre la misma carcasa, y no como diseños completos.

## Para llegar a producción con el híbrido

Cambiar las lecturas de `engine-gaps.js` por C1 y C2 cuando existan; pantalla de inicio con la biblioteca, la recuperación y las miniaturas (C4); panel de materiales (C3); restricción de eje y entrada numérica durante la transformación; snapping y edición proporcional; panel de transformación del objeto; accesibilidad con lector de pantalla; y la prueba en dispositivo (C5).
