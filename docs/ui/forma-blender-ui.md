# UI estilo Blender 5.3 para Forma

Estudio didáctico, sin uso comercial, de una distribución de escritorio modelada sobre Blender 5.3, conectada al motor real de Forma (`learn/src/forma/index.js`). Sirve para ver previews y probar el contrato del motor con la ergonomía de Blender antes de llevarlo a Drafty. No es un producto de la Blender Foundation ni está afiliado a ella. «Blender» es una marca registrada de la Blender Foundation. No se copió ningún logo: todos los iconos son SVG originales dibujados para este estudio.

## Cómo abrirlo

- Desarrollo: `npm run dev` y abrir `/learn/forma-blender.html`.
- Compilado: `npm run build:learn` genera `dist/learn/forma-blender.html`. La entrada `formaBlender` está en `scripts/learn.mjs`.
- Prueba de navegador: `tests/browser/forma-blender-ui.spec.mjs`. Recorre el cubo inicial → Tab → modo cara (3) → clic en la cara superior → E, teclear `1.5`, Enter → Tab → Shift A ▸ UV Sphere → Ctrl Z, además de los menús y la pestaña de modificadores. También comprueba que no haya peticiones fuera de `/learn/` ni errores de página.
- Prueba de Sculpt Mode: `tests/browser/forma-blender-sculpt.spec.mjs`. Recorre el espacio Sculpting → Ctrl R → un trazo de Draw (un paso de historial, Ctrl Z) → B y caja de máscara → Alt M → Line Trim desde el grupo de la barra → Tab y vuelta por el selector de modo.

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
| Viewport Three.js con la matriz de cámara del motor: rejilla infinita, contorno de selección, sombreados Wireframe/Solid/Material/Rendered, X-ray, jaula de Edit Mode y máscara de Sculpt Mode | `viewport.js` |
| Sculpt Mode: barra de herramientas, ajustes del pincel y de los gestos, trazos, gestos (máscara, trim, line project), Mesh Filter, Remesh y su mapa de teclas. Ver [forma-sculpt.md](../learn/forma-sculpt.md) | `sculpt.js` |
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

1. **No hay comandos para fijar la transformación.** No existe un equivalente de escribir `object.location = …`. Los campos Location/Rotation/Scale de Properties y de la barra lateral se traducen a operaciones relativas (`transform.translate`, `transform.resize` y, para la rotación, `forma.modal_transform` con `kind: 'R'`) y se encadenan con `redoLast` mientras dura el arrastre. Para la rotación X/Y se usa `object.rotation_clear` seguido de tres giros GLOBAL en el orden X, Y, Z (Euler XYZ = Rz·Ry·Rx), porque es la única forma exacta.
2. **`transform.rotate` en Object Mode toma su `value` como grados.** Forma guarda la rotación de los objetos en grados (`meshes()` también la devuelve en grados), y `forma.modal_transform` y los `primitive_*_add` convierten bien desde radianes. En cambio, `transform.rotate` pasa su `value`, que en Blender está en radianes, a `scene-ops.rotate()`, que espera grados: rotar π/4 deja el objeto a 0.785°. La UI no lo usa para rotar objetos.
3. **`TransformSession` no permite borrar la entrada numérica.** Para volver de un valor tecleado al ratón (Backspace hasta vaciar), la UI pone `session.numeric = null`. Si fuera `undefined`, el motor lo toma como valor tecleado y falla con `value: wrong-type`. Propuesta: un `session.clearInput()`.
4. **No hay comando para mover el cursor 3D** (Shift S ▸ Cursor to Selected, Shift clic derecho). La sección «3D Cursor» de la barra lateral es de solo lectura.
5. **Materiales de solo lectura (C3).** No hay comandos para editar Base Color, Metallic o Roughness. El panel los muestra leyendo el documento.
6. **Los modificadores se identifican por tipo (C2).** Ya aparecía en el prototipo híbrido: con dos modificadores del mismo tipo no se distingue cuál se edita.
7. **`meshes()` no cambia la referencia de `positions` durante una `TransformSession` en Edit Mode.** El motor reescribe el mismo array, aunque el contrato dice que basta comparar referencias para saber qué volver a subir. Tras extruir y mover una cara, el viewport seguía dibujando la malla anterior mientras la jaula ya estaba en su sitio. La UI vuelve a subir los objetos en edición cada vez que cambia la geometría en Edit Mode. El prototipo híbrido tiene el mismo riesgo.
8. `mesh.separate` solo acepta `SELECTED` y `LOOSE`. «By Material» queda en gris.
9. `mesh.primitive_monkey_add` llama «Cube.001» al mono si ya hay un «Cube» en la escena. Blender lo llama «Suzanne».
10. **`mesh.bevel` vacía la capa UV.** Después de un bevel, todas las entradas de `mesh.uvLayers.UVMap` quedan `undefined`. El editor UV las salta y avisa cuántas caras seleccionadas no tienen UV.
11. **`forma.modal_transform` describe `value` como vector de 3, pero tras R guarda un solo número** (radianes, con `variants: ['number']`). `params.js` ahora dibuja un campo numérico cuando llega un número, y esta UI lo muestra en grados.
12. **`viewAll` en perspectiva deja geometría fuera de cuadro** con el margen por defecto (1.1). Con dos cubos separados, uno escalado, los vértices llegan a y = 738 px en un viewport de 700. La UI encuadra con `{ margin: 1.3 }`.
13. La extrusión de la UI usa `mesh.extrude_region_move` con traslación cero seguida de una `TransformSession` G con `orient_type: 'NORMAL'`. Así las caras laterales salen siguiendo su normal, aunque se mantiene el hallazgo 1 del prototipo híbrido sobre `TRANSFORM_OT_translate.value`.

El viewport convierte la rotación de `meshes()` de grados a radianes y usa el orden de Euler `'ZYX'` de Three.js (Rz·Ry·Rx, el XYZ de Blender), igual que `learn/src/forma-ui/viewport.js`.

## Limitaciones conocidas

- Sin animación: el Timeline mueve el número de fotograma, pero no hay claves.
- Los espacios de trabajo Layout, Modeling, Sculpting y UV Editing funcionan. El resto (Texture Paint, Shading, Animation, Rendering, Compositing, Geometry Nodes) avisa de que no está disponible.
- Sculpt Mode es mínimo: lo que falta está en [forma-sculpt.md](../learn/forma-sculpt.md). En Sculpt Mode, Alt + arrastre orbita (emulación de tres botones) en vez de activar Mask.
- No hay snapping, Circle/Lasso en el teclado, cámara ni luces.
- El editor UV solo muestra las coordenadas: no se pueden editar.
- La disposición es de escritorio. Por debajo de 820 px se oculta la columna derecha. Para teléfono sigue estando el prototipo híbrido (`/learn/forma.html`).
