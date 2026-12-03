# UI estilo Blender 5.3 para Forma

Estudio didáctico, sin uso comercial, de una distribución de escritorio modelada sobre Blender 5.3, conectada al motor real de Forma (`learn/src/forma/index.js`). Sirve para ver previews y probar el contrato del motor con la ergonomía de Blender antes de llevarlo a Drafty. No es un producto de la Blender Foundation ni está afiliado a ella. «Blender» es una marca registrada de la Blender Foundation. No se copió ningún logo: todos los iconos son SVG originales dibujados para este estudio.

## Cómo abrirlo

- Desarrollo: `npm run dev` y abrir `/learn/forma-blender.html`.
- Compilado: `npm run build:learn` genera `dist/learn/forma-blender.html`. La entrada `formaBlender` está en `scripts/learn.mjs`.
- Prueba de navegador: `tests/browser/forma-blender-ui.spec.mjs`. Recorre el cubo inicial → Tab → modo cara (3) → clic en la cara superior → E, teclear `1.5`, Enter → Tab → Shift A ▸ UV Sphere → Ctrl Z, además de los menús y la pestaña de modificadores. También comprueba que no haya peticiones fuera de `/learn/` ni errores de página.

Referencias visuales: la captura de inicio del manual de Blender (5.3.0 alpha) y las notas de versión de interfaz de 5.0 y 5.3. Los colores del tema se tomaron de esa captura:

| Zona | Color |
|---|---|
| Barra superior | `#1d1d1d` |
| Separación entre áreas | `#161616` |
| Cabeceras | `#303030` |
| Fondo del viewport | `#3f3f3f` |
| Paneles | `#3d3d3d` |
| Campos numéricos | `#545454` |
| Acento | `#4772b3` |

## Qué hay

| Pieza | Archivo |
|---|---|
| Página y distribución de áreas (barra superior, viewport 3D, Outliner, Properties, Timeline, barra de estado) | `learn/forma-blender.html`, `blender.css` |
| Arranque, estado de la UI, mapa de teclas de Blender, modal G/R/S, divisores, espacios de trabajo, archivos | `learn/src/forma-blender/main.js` |
| Viewport Three.js con la matriz de cámara del motor: rejilla infinita, contorno de selección, sombreados Wireframe/Solid/Material/Rendered, X-ray y jaula de Edit Mode | `viewport.js` |
| Cursor 3D, orígenes y gizmo de navegación | `hud.js` |
| Menús del viewport y de la barra superior, menús contextuales y pie de sombreado (Z) | `menus.js` |
| Editor Properties (Object, Modifiers, Data, Material…) y la barra lateral N (Item, Tool, View) | `properties.js`, `widgets.js` |
| Outliner y Timeline | `outliner.js`, `timeline.js` |
| Menús emergentes, tooltips estilo Blender con la ruta `bpy.ops` y búsqueda F3 | `ui.js` |
| Iconos SVG originales | `icons.js` |
| Lecturas temporales de huecos del motor | `engine-reads.js` y `../forma-ui/engine-gaps.js`. **Fuera del contrato**: solo leen `engine.document` y nunca escriben. |

Cada entrada de menú ejecuta un comando real del motor. Las que Forma no implementa aparecen en gris con el tooltip «Not available in Forma», para que el menú se lea como el de Blender sin prometer lo que no hay. Los 219 parámetros que pasan los menús se validaron contra `describeCommand()`, incluidos los valores de los enums.

Las cifras de la barra de estado, el panel «Adjust Last Operation» y el historial salen de `snapshot()` y de `describeCommand()`. La UI no conoce ningún operador por adelantado.

## Hallazgos para el motor

Salieron al conectar esta UI. No se tocó `learn/src/forma`.

1. **No hay comandos para fijar la transformación.** No existe un equivalente de escribir `object.location = …`. Los campos Location/Rotation/Scale de Properties y de la barra lateral se traducen a `transform.translate`/`resize`/`rotate` relativos y se encadenan con `redoLast` mientras dura el arrastre. Para la rotación X/Y se usa `object.rotation_clear` seguido de tres giros GLOBAL en el orden X, Y, Z (Euler XYZ = Rz·Ry·Rx), porque es la única forma exacta.
2. **La orientación LOCAL acumula error.** Rotar con `orient_type: 'LOCAL'` deriva unos 3e-4 rad y escalar unos 5e-5. Por eso la UI usa GLOBAL.
3. **`TransformSession` no permite borrar la entrada numérica.** Para volver de un valor tecleado al ratón (Backspace hasta vaciar), la UI pone `session.numeric = null`. Si fuera `undefined`, el motor lo toma como valor tecleado y falla con `value: wrong-type`. Propuesta: un `session.clearInput()`.
4. **No hay comando para mover el cursor 3D** (Shift S ▸ Cursor to Selected, Shift clic derecho). La sección «3D Cursor» de la barra lateral es de solo lectura.
5. **Materiales de solo lectura (C3).** No hay comandos para editar Base Color, Metallic o Roughness. El panel los muestra leyendo el documento.
6. **Los modificadores se identifican por tipo (C2).** Ya aparecía en el prototipo híbrido: con dos modificadores del mismo tipo no se distingue cuál se edita.
7. **`meshes()` no cambia la referencia de `positions` durante una `TransformSession` en Edit Mode.** El motor reescribe el mismo array, aunque el contrato dice que basta comparar referencias para saber qué volver a subir. Tras extruir y mover una cara, el viewport seguía dibujando la malla anterior mientras la jaula ya estaba en su sitio. La UI vuelve a subir los objetos en edición cada vez que cambia la geometría en Edit Mode. El prototipo híbrido tiene el mismo riesgo.
8. `mesh.separate` solo acepta `SELECTED` y `LOOSE`. «By Material» queda en gris.
9. `mesh.primitive_monkey_add` llama «Cube.001» al mono si ya hay un «Cube» en la escena. Blender lo llama «Suzanne».
10. La extrusión de la UI usa `mesh.extrude_region_move` con traslación cero seguida de una `TransformSession` G con `orient_type: 'NORMAL'`. Así las caras laterales salen siguiendo su normal, aunque se mantiene el hallazgo 1 del prototipo híbrido sobre `TRANSFORM_OT_translate.value`.

Fallo del prototipo híbrido encontrado de paso: `learn/src/forma-ui/viewport.js` multiplica la rotación por `DEG`, pero `meshes()` ya la devuelve en radianes. Aquí se usa en radianes con orden de Euler `'ZYX'` en Three.js.

## Limitaciones conocidas

- Sin animación: el Timeline mueve el número de fotograma, pero no hay claves.
- Los espacios de trabajo Layout, Modeling y UV Editing funcionan. El resto (Sculpting, Texture Paint, Shading, Animation, Rendering, Compositing, Geometry Nodes) avisa de que no está disponible.
- No hay snapping, Circle/Lasso en el teclado, cámara ni luces.
- El editor UV solo muestra las coordenadas: no se pueden editar.
- La disposición es de escritorio. Por debajo de 820 px se oculta la columna derecha. Para teléfono sigue estando el prototipo híbrido (`/learn/forma.html`).
