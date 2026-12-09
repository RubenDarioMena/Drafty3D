# Sculpt Mode en Forma

Forma tiene un Sculpt Mode mínimo y funcional, con foco en las herramientas *hard surface* de Blender: Trim, Line Project, máscaras por gesto y Voxel Remesh. Se usa desde la UI de escritorio estilo Blender (`learn/forma-blender.html`). La UI móvil todavía no lo carga.

- Motor: `learn/src/forma/sculpt.js`, registrado desde `commands.js`.
- UI de escritorio: `learn/src/forma-blender/sculpt.js`, más los ganchos de `main.js` y `viewport.js`.
- Pruebas: `tests/forma-sculpt.test.mjs` (motor) y `tests/browser/forma-blender-sculpt.spec.mjs` (UI).

## Cómo se decidió qué implementar (sin leer el código de Blender)

El código de Blender es GPL y no se leyó. Todo sale de lo que Blender 5.3 dice de sí mismo cuando corre y de lo que hace al usarlo:

| Fuente | Script | Resultado |
|---|---|---|
| Inventario por introspección (`bpy`): barra de herramientas de Sculpt Mode, los 64 pinceles *Essentials* y sus ajustes, los 94 operadores `sculpt.*` / `paint.*` con sus parámetros, el keymap «Sculpt» y las herramientas | `tests/fixtures/sculpt-inventory-blender.py` | `tests/fixtures/sculpt-inventory.json` |
| Medición de gestos en la app con ventana (Xvfb): de qué lado corta o enmascara una línea según su dirección y `flip` | `tests/fixtures/sculpt-gestures-blender.py` | `tests/fixtures/sculpt-gestures.json` |
| Descriptores de parámetros de los comandos nuevos (RNA) | `tests/fixtures/forma-command-rna-blender.py` | `learn/src/forma/command-rna-data.js` |

Para regenerarlos hace falta Blender 5.3 en `learn/pipeline/.blender/` (`learn/pipeline/get-blender.sh`):

```bash
learn/pipeline/.blender/blender-5.3.0-linux-x64/blender -b --factory-startup --python tests/fixtures/sculpt-inventory-blender.py -- --output tests/fixtures/sculpt-inventory.json
```

```bash
SCULPT_GESTURES_OUTPUT=tests/fixtures/sculpt-gestures.json xvfb-run -a -s "-screen 0 1920x1080x24" learn/pipeline/.blender/blender-5.3.0-linux-x64/blender --factory-startup --gpu-backend opengl --python tests/fixtures/sculpt-gestures-blender.py
```

Regla medida en Blender: **el lado afectado de una línea es el que queda a la derecha de la dirección del arrastre.** Una línea de izquierda a derecha actúa sobre la mitad de abajo, y `flip` lo invierte. Vale igual para Line Mask, Line Trim y Line Project.

## Qué hay

Todos los comandos usan los identificadores de operador de Blender, pasan por `execute()` y se deshacen con un paso.

| Blender | Forma | Notas |
|---|---|---|
| `object.mode_set(mode='SCULPT')` | ✅ | Solo mallas. |
| `sculpt.brush_stroke` | ✅ | 15 pinceles: Draw, Draw Sharp, Clay Strips, Inflate/Deflate, Crease Polish, Crease Sharp, Flatten/Contrast, Scrape/Fill, Fill/Deepen, Plateau, Trim, Smooth, Grab, Pinch/Magnify y Mask. Fuerza, caída, dureza y ajustes de plano vienen del inventario. Hay `mode` NORMAL/INVERT y espejo X/Y/Z. |
| `paint.mask_box_gesture`, `mask_lasso_gesture`, `mask_line_gesture` | ✅ | `mode` VALUE / VALUE_INVERSE / INVERT, `value`, `use_front_faces_only`, línea con `flip` y `use_limit_to_segment`. |
| `paint.mask_flood_fill` | ✅ | Fill, Clear (Alt M) e Invert (Ctrl I). |
| `sculpt.trim_box_gesture`, `trim_lasso_gesture`, `trim_line_gesture` | ✅ | DIFFERENCE y UNION con el booleano exacto de Forma. JOIN añade la forma sin unirla. Profundidad desde los límites de la malla o desde el cursor 3D (`use_cursor_depth`). |
| `sculpt.project_line_gesture` | ✅ | Aplana el lado afectado sobre el plano de la línea. |
| `sculpt.mesh_filter` | ✅ | SMOOTH, INFLATE, SCALE, SPHERE y RANDOM. Respeta la máscara. |
| `object.voxel_remesh` | ✅ | `voxel_size` y `adaptivity`, en Sculpt y en Object Mode. |
| Polyline Mask/Trim, Hide, Face Sets, Cloth/Color Filter, Mask by Color, Expand, Dyntopo, Multires, el resto de los pinceles (Snake Hook, Pose, Elastic Grab, Cloth…) | ❌ | La UI los muestra en gris con «Not available in Forma yet». |

### Simplificaciones conocidas

- Se ignora la redondez de la punta (`tip_roundness`): todos los pinceles son circulares. En Blender, Clay Strips es casi cuadrado (`tip_roundness` 0.15).
- En Trim, `trim_extrude_mode` FIXED y PROJECT se comportan igual (extrusión a lo largo de la vista). Solo existe el *solver* EXACT y la orientación VIEW.
- Después de un Trim la máscara se borra: el booleano rehace la malla y no la conserva.
- La cantidad que mueve cada toque del pincel está calibrada para que un trazo se vea a la fuerza por defecto. No reproduce los números de Blender vértice a vértice.
- Las muestras del trazo están en espacio de mundo: `[x, y, z, nx, ny, nz, radio, presión]`. El radio en píxeles de la UI se convierte a longitud a la profundidad del punto tocado.

## API del motor

Ver también la sección 2 de [forma-engine-contract.md](forma-engine-contract.md).

- `engine.beginSculptStroke(params)` devuelve una `SculptStrokeSession`. `add(sample)` muestra cada muestra al momento (evento `type: 'sculpt'`) sin tocar el historial. `confirm()` registra un único `sculpt.brush_stroke` con todas las muestras, y `cancel()` deja la malla como estaba.
- `engine.sculptOverlay()`: posiciones en mundo, triángulos y máscara del objeto activo, para dibujar la máscara.
- Los gestos reciben `view: gestureView(view.projectView)` y coordenadas de pantalla enteras (origen arriba a la izquierda, y hacia abajo), como los guarda Blender.
- La máscara vive en el atributo de punto `.sculpt_mask` (`MASK_ATTRIBUTE`), igual que en Blender.

## UI de escritorio

- **Entrar:** el selector de modo (Sculpt Mode), el espacio de trabajo **Sculpting** o `object.mode_set`. Tab pasa a Edit Mode. Las lecciones grabadas antes de que Forma esculpiera siguen mostrando Sculpt Mode sin entrar en él (`ui.sculptPreview`).
- **Barra de herramientas** en el orden de Blender: Brush, Mask, grupos Box/Lasso/Line Mask y Box/Lasso/Line Trim (un segundo clic abre el grupo), Line Project y Mesh Filter. Las que Forma no tiene salen en gris.
- **Ajustes de la herramienta:** pincel (menú por grupos de Blender), Radius en píxeles, Strength y dirección + / −. Para los gestos: Value, Trim Mode, Extrude Mode, Use Cursor for Depth, Limit to Segment y Front Faces Only. Para Mesh Filter: tipo, fuerza e iteraciones.
- **Cabecera:** menús View, Sculpt, Mask y Face Sets (en gris), espejo X Y Z y el desplegable Remesh con Voxel Size.
- **Viewport:** aro del pincel, gestos con el lado afectado sombreado y la máscara oscurecida (75 %, como Blender). Sin contorno en el objeto que se esculpe.
- **Teclado (keymap «Sculpt» de Blender):** V Draw, S Smooth, P Pinch/Magnify, I Inflate/Deflate, G Grab, C Clay Strips, Shift C Crease Polish, Shift T Scrape/Fill, M Mask. Ctrl + arrastre invierte, Shift + arrastre suaviza y Shift Ctrl + arrastre hace Lasso Mask. B pasa a Box Mask, Alt M limpia la máscara, Ctrl I la invierte y Ctrl R hace Voxel Remesh. `[` y `]` cambian el tamaño, F y Shift F tamaño y fuerza con el ratón. Esc cancela. Alt + arrastre sigue orbitando (emulación de tres botones), así que Alt no activa Mask como en Blender.
- **Mesh Filter:** arrastrar en horizontal. La fuerza sigue al ratón y cada arrastre deja un solo paso de historial.
