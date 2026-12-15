# Drafty3D Learn: guía de prueba y decisiones

Cinco módulos, uno por nivel de la ruta, con 76 lecciones en parejas (una para ver y su práctica): **Getting around & adding things** (nivel 1, 12), **Modeling in Edit Mode** (nivel 2, 16), **Modifiers** (nivel 3, 16), **Sculpting** (nivel 4, 16) y **Materials, lights & rendering** (nivel 5, 16). Todo funciona sin conexión: en el navegador y en el APK.

La ruta de aprendizaje (de principiante a intermedio, con lo que ya está y lo que falta) está en [ROADMAP.md](ROADMAP.md).

> La app está en inglés, como Blender. Esta guía está en español porque es para revisar el producto.

## Cómo probarlo

| Dónde | Enlace |
| --- | --- |
| Navegador (celular o PC), mismos archivos que el APK | https://raw.githack.com/RubenDarioMena/Drafty3D/preview/learn/index.html |
| APK (descarga directa en el celular) | https://github.com/RubenDarioMena/Drafty3D/releases/download/learn-preview/drafty3d-learn.apk |
| Página del release (notas, commit de origen) | https://github.com/RubenDarioMena/Drafty3D/releases/tag/learn-preview |

githack guarda en caché el enlace de la rama `preview` durante un rato, así que después de un cambio puede seguir mostrando la versión anterior. Cada ejecución de Actions publica en su resumen un enlace fijado al commit (`https://raw.githack.com/RubenDarioMena/Drafty3D/<commit>/learn/index.html`), que siempre está al día.

La primera vez, githack muestra su propia página "One more step": toca **Open the page**. Es un aviso de githack, no de la app. En el navegador la app se descarga de internet; sin conexión solo funciona el APK.

Cada push a `codex/portal-diseno` que toque `/learn/` o `android/` actualiza la vista previa de githack en GitHub Actions (gratis en repos públicos). El APK solo se genera a mano: Actions → "Drafty3D Learn · APK + preview" → **Run workflow**. No se gasta ningún build de Vercel: la rama `preview` lleva su propio `vercel.json` con el `ignoreCommand`.

### Instalar el APK

1. En el celular, abre el enlace del APK y descárgalo.
2. Android pedirá permitir **instalar apps desconocidas** para el navegador. Acéptalo solo para esa app.
3. Si aparece Play Protect, elige **Instalar de todas formas**. El APK no tiene permiso de Internet: no puede enviar nada.
4. Pon el teléfono en modo avión y ábrelo. Debe funcionar igual.

### Llave de firma (una sola vez, en tu PC)

Mientras no existan los secretos, Actions genera un **APK de depuración**. Cada uno se firma con una llave distinta, así que para instalar el siguiente hay que **desinstalar el anterior, y se pierde el progreso**. Con tu llave fija, cada APK nuevo se instala encima.

1. Genera la llave (necesitas Java, que trae `keytool`). La contraseña la eliges tú y **no** pasa por el chat:

   ```bash
   keytool -genkeypair -v -keystore drafty3d-learn.jks -alias drafty3d-learn -keyalg RSA -keysize 4096 -validity 10000 -storetype PKCS12
   ```

2. Guarda `drafty3d-learn.jks` y su contraseña en un lugar seguro (gestor de contraseñas y una copia aparte). Si se pierden, el siguiente APK obliga a desinstalar.
3. Sube los secretos al repo. Con [GitHub CLI](https://cli.github.com/), desde la carpeta de la llave:

   ```bash
   base64 -w0 drafty3d-learn.jks | gh secret set LEARN_KEYSTORE_BASE64 --repo RubenDarioMena/Drafty3D
   ```

   ```bash
   gh secret set LEARN_KEYSTORE_PASSWORD --repo RubenDarioMena/Drafty3D
   ```

   ```bash
   gh secret set LEARN_KEY_ALIAS --repo RubenDarioMena/Drafty3D --body drafty3d-learn
   ```

   En macOS cambia `base64 -w0` por `base64 -i`. En Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("drafty3d-learn.jks")) | gh secret set LEARN_KEYSTORE_BASE64 --repo RubenDarioMena/Drafty3D`. También puedes pegarlos en GitHub → Settings → Secrets and variables → Actions. `LEARN_KEY_PASSWORD` es opcional; con PKCS12 es la misma contraseña.
4. Vuelve a ejecutar el workflow (Actions → "Drafty3D Learn · APK + preview" → Re-run) o espera al siguiente push. Desinstala el APK de depuración una última vez; desde ahí, cada versión se instala encima.

## Narración por voz

Cada texto de la barra de la lección (Ver y Your turn) se lee en voz alta. Los clips son MP3 generados sin conexión con Kokoro (inglés, como la app). Cada voz tiene su carpeta en `learn/public/narration/<voz>/` con `manifest.json` (texto → archivo); `narration/voices.json` dice cuál es la voz por defecto (`am_echo`, masculina). `af_heart` (femenina) queda en el repo para ofrecer más voces después. El build y el APK solo incluyen la voz por defecto, así que la voz funciona en modo avión sin duplicar el peso.

- El botón 🔊 / 🔇 de la barra activa o silencia la voz; la preferencia queda guardada.
- Con **Autoplay**, cada paso espera a que termine la voz antes de avanzar.
- El último paso de Ver se lee como dos clips: el paso y el cierre (`outro`).
- Para regenerar los clips después de cambiar textos: arranca audio-lab (`~/Documents/Dev/audio-lab/start.sh`) y ejecuta `npm run learn:narration`. Solo se sintetizan los textos nuevos o cambiados; los clips sin texto se borran. `--voice <voz>` genera otra voz en su carpeta, `--default` la vuelve la voz por defecto y `--speed` cambia la velocidad.

## Qué probar

**Mapa del curso (inicio).** Arriba, una tarjeta **Continue** lleva a lo siguiente: la lección que dejaste a medias, la siguiente que falta o un checkpoint. Quien entra por primera vez ve *Start the course* y el enlace *Find your level*. Debajo hay una barra fija con los 5 niveles y su avance; tocar uno lo abre y lleva hasta él. Cada nivel se abre y se cierra. Muestra sus capítulos numerados (1.1, 1.2…), cada uno con dos botones (**Watch** y **Your turn**) que dicen su estado, y los botones **Start here** / **Continue level** y **Test out**.

**Checkpoints (cada 2 capítulos, unas 4 lecciones).** Son tarjetas como las del video de referencia. Al frente está la pregunta; al tocar o con **Show**, la tarjeta gira y muestra la respuesta de Blender: la ruta del menú, las teclas y dónde funcionan. Luego **Got it** o **Not yet** la califica y pasa a la siguiente. **Prev / Next** recorren las tarjetas sin calificar. Al final aparecen el puntaje, el repaso de las falladas y una **cheat sheet** con todas. Hay 19 checkpoints con 88 tarjetas, en [`learn/pipeline/quizzes.mjs`](../../learn/pipeline/quizzes.mjs). La respuesta no se escribe a mano: `build-quizzes.mjs` la lee del paso grabado en Blender y falla si el paso ya no existe.

**Test out (saltar un nivel).** Son 10 tarjetas al azar de los checkpoints del nivel. Con 8 o más, el nivel queda como conocido y **Continue** empieza en el siguiente. Si no llegas a 8, la app recomienda empezar en ese nivel y no cambia nada.

**Nivel 1 · Getting around & adding things.** Las lecciones muestran la escena completa: varios objetos, el header del 3D Viewport (modo y menús View, Select, Add, Object), el panel **Adjust Last Operation** (abajo a la izquierda en Blender; aquí, debajo del header) y el **Outliner**. El objeto activo tiene contorno naranja claro y los demás seleccionados naranja oscuro, como en Blender.
- **Look around / tower tour.** En Ver, el cursor gira, acerca y mueve la vista, y luego usa **View ▸ Viewpoint** (Front, Right, Top) y **Frame All**. En Your turn lo haces tú: un dedo gira, pellizcar hace zoom y dos dedos mueven (en PC: arrastrar, rueda y botón derecho). Cuenta cuando giraste al menos 20°, el zoom cambió un cuarto de la distancia o la vista se deslizó sin girar.
- **Add objects / add shapes.** **Add ▸ Mesh** (Cube, Cylinder, UV Sphere) y después Size, Vertices, Segments o Location X en Adjust Last Operation, igual que justo después de crear algo en Blender.
- **Move, rotate and scale / arrange blocks.** Tocar un objeto lo selecciona. **Object ▸ Transform ▸ Move / Rotate / Scale** y luego el número exacto en Adjust Last Operation. El atajo (G, R, S) se muestra como teclas.
- **Duplicate and organize / pillars.** **Object ▸ Duplicate Objects** y su Move X; en el Outliner tocas una fila para seleccionarla, la vuelves a tocar (o doble clic) para renombrarla, y el ojo oculta un objeto o una collection completa.
- **Object, Edit and Sculpt Mode / modes.** El menú de modo cambia el header: en Edit Mode aparecen los botones de punto, arista y cara y los puntos de la malla.
- **Project: table and stool / desk and stool.** Todo el nivel junto: crear, medir, duplicar y acomodar.

**Nivel 2 · Modeling in Edit Mode.** En Edit Mode se ven los puntos y aristas de la malla; lo seleccionado sale en naranja. Tocar un punto, una arista o una cara la selecciona (con **⇧ Shift**, el botón que aparece sobre la vista, se suma a la selección). Las operaciones se hacen desde los menús de Blender (**Mesh**, **Vertex**, **Edge**, **Face**, **Select**) y sus números en Adjust Last Operation; después de cada una se ve la malla que calculó Blender.
- **Points, lines and faces.** Seleccionar uno, sumar con Shift, cambiar a aristas o caras y **Select ▸ Select Loops ▸ Edge Loops**.
- **Extrude, Inset, Bevel, Proportional editing.** Cada uno con su valor en Adjust Last Operation (Move Z, Thickness, Width y Segments, Proportional Size).
- **Loop cut / vase.** **Edge ▸ Loop Cut and Slide** y luego tocas una arista: el anillo que la cruza se ilumina en amarillo (en PC, al pasar el ratón) y el corte sale ahí. Tocar fuera muestra un aviso y no corta nada.
- **Cut and join / cut and patch.** **Merge ▸ At Center**, luego la **Knife**: aparecen puntos numerados sobre la malla; tócalos en orden y pulsa **⏎ Enter** (el botón naranja sobre la vista). Al final, **New Edge/Face from Vertices** (F) tapa un hueco.
- **Project: a mug / a jug.** Cilindro → Inset y Extrude hacia adentro → Loop Cut → dos caras extruidas unidas con **Bridge Edge Loops** para el asa → Bevel del borde.

**Ver (Low-poly cup).** Pulsa **Start**. Cada paso mueve el cursor al control real, lo resalta y muestra el atajo de Blender como teclas. Un paso solo de navegación (abrir la pestaña de la llave) avanza solo; los demás esperan **Next**. **Autoplay** encadena los pasos. El deslizador permite parar en cualquier paso, también en los de navegación. Los botones **‹ ›** avanzan o retroceden una sola acción dentro del paso (por ejemplo, con el menú Add Modifier abierto) y se quedan quietos ahí. Con la reproducción detenida puedes girar la vista: un dedo gira, dos dedos mueven, pellizcar hace zoom. Al continuar, la cámara vuelve a la de Blender.

**Your turn (bowl).** Es un candado de combinación: haz cada paso con los controles de verdad. Nada cuenta como error. Cuando aciertas aparece una pista verde (por ejemplo `✓ Thickness: 0.06 m.`), una vibración corta en Android y la malla cambia a lo que Blender calculó. Los números se cambian con ◀ ▶, arrastrando sobre el valor o tocándolo para escribirlo. **Show me** (amarillo) hace el paso por ti y explica dónde estaba. El progreso queda guardado en el dispositivo. **Restart** vuelve a empezar.

**Sculpting · Ver (Pebble buddy).** Un guijarro liso se vuelve un personaje con tres pinceles: **Grab** estira la cabeza, **Draw** en modo resta (−) con simetría X talla los ojos y la sonrisa, y **Smooth** redondea la punta. Arriba de la vista 3D está el *tool header* de Sculpt Mode: modo, pincel, Size, Strength, + / − y espejo X Y Z. Debajo está la repisa de pinceles (*asset shelf*) con las pestañas de Blender. Cada trazo se reproduce con el aro del pincel siguiendo el recorrido mientras la malla se convierte, poco a poco, en la que Blender esculpió. Con **‹ ›** puedes pararte antes de un trazo: se ve la línea punteada que va a seguir y el cursor en su inicio.

**Sculpting · Your turn (sleepy buddy).** Los mismos pinceles en el mismo orden, con otra cara: ojos cerrados, boca redonda y la cabeza inclinada. Los ajustes funcionan como en el bowl: menú de modo, pincel en la repisa, Size y Strength con ◀ ▶, arrastre o escribiendo, + / −, espejo. Un pincel o un modo que no toca muestra "Not this one yet" y no cambia nada. En un paso de trazo aparece una **línea punteada** con un punto naranja en el inicio y una flecha al final. Repásala con un dedo empezando en el punto. Si te sales, empiezas al revés o solo tocas, aparece un aviso ("Follow the dotted line", "Start at the dot", "Drag along the whole line") y puedes reintentar. En los círculos (boca, punta de la cabeza) puedes empezar en cualquier parte. Mientras haya un trazo pendiente, un dedo dibuja en vez de girar la vista.

**Modificadores · Twisted column / twisted candle.** Una columna cuadrada (el cirio es hexagonal) con **Bevel** para suavizar las aristas y **Simple Deform** en Twist. Simple Deform tuerce por defecto alrededor de X, así que la columna se dobla de lado: el paso siguiente pone **Axis** en Z (una fila de botones X Y Z, como en Blender) y luego sube **Angle** (de 5° en 5°). En el cirio: 0.02 m, 2 segmentos, Z y 180°.

**Sculpting · Horned buddy / antenna bug.** Tres pinceles nuevos: **Snake Hook** estira cuernos (o antenas) desde la cabeza y sigue jalando mientras arrastras, así que la guía sale de la superficie hacia el aire; **Inflate/Deflate** infla los ojos con círculos; **Crease Polish** con Strength 1.0 corta la sonrisa (o una boca pequeña) yendo y volviendo sobre la línea.

**Sculpting · Craggy rock / split boulder.** **Clay Strips** pone dos franjas de arcilla (estratos), **Scrape/Fill** con Strength 1.0 aplana una cara yendo y viniendo, y **Draw Sharp** talla una grieta en zigzag. Draw Sharp ya empieza en Subtract (−), así que no hay paso de + / −: lo dice el texto del pincel.

**Modificadores · nivel 3.** **Mirror** (botones X Y Z y casillas) para hacer media mesa o media banca; **Array** apila un escalón; **Boolean** corta una puerta o una ventana con un objeto de ayuda (se elige en una lista desplegable); **Curve** dobla un camino sobre una guía; y en *Order in the stack* se usan el menú de la cabecera (**Move to First**, **Apply**) y el interruptor **Realtime**. El proyecto es una escalera de mano (y un librero) hecha con media pieza: Array, Mirror y Bevel.

**Sculpting · nivel 4.**
- **Belted pebble / seamed pebble.** **Mask** pinta una franja que se oscurece; luego Inflate (o Blob) hincha todo menos la franja.
- **Leaning buddy / peeking buddy.** **Pose** inclina la cabeza en el cuello; **Elastic Grab** saca bracitos.
- **Remesh an antenna / side antenna.** Snake Hook estira una antena larga y delgada, el botón **Remesh** del header (popover con **Voxel Size**) rehace la malla con vértices parejos, y Blob redondea la punta.
- **Fine wrinkles / scarred pebble.** **Multiresolution** se agrega en Properties: la app muestra el editor Properties en los pasos de modificador y el header de escultura en los demás. Se usa **Subdivide** dos veces, luego **Crease Sharp** para arrugas o cicatrices, y **Levels Viewport** 0 → 2 para ver que la malla base sigue intacta.
- **Project: troll head / imp head.** Todo el nivel junto: Grab para la barbilla (o un pico), Snake Hook para orejas (o cuernos), Mask sobre ellas, Inflate llena la cabeza sin engordarlas, Multires y al final ojos con Draw y boca con Crease Sharp.

**Materials, lights & rendering · nivel 5.** La pantalla es la de Blender en ese momento: arriba la barra **File / Render**, luego el header del 3D Viewport con sus cuatro botones de sombreado, y abajo el editor **Properties** leído de Blender (pestañas, paneles, subpaneles, listas y el selector de color). La vista sigue siendo three.js y se puede girar: **Material Preview** usa la misma luz de estudio (HDRI) que Blender y **Rendered** usa las luces y el mundo de la escena. Cuando el paso hace render, se ve la **imagen exacta de Blender** en la ventana Render, con su menú **Image**.
- **First material / toy block.** Material Preview, pestaña Material, **New**, **Base Color** con Hue, Saturation y Value (cada uno con ◀ ▶ en pasos de 0.05) y **Roughness**.
- **Two materials, one object / paint can.** **+** agrega un slot, New hace un segundo material, y en Edit Mode **Assign** lo pone en las caras seleccionadas (la tapa).
- **Lights / light a vase.** Vista Rendered, **Add ▸ Light ▸ Point** y **Sun**, Location y Rotation en Adjust Last Operation, y en la pestaña de la luz **Power**, **Color** y **Strength**.
- **The camera / frame a robot.** **Add ▸ Camera**, colocarla, **View ▸ Cameras ▸ Set Active Object as Camera** (aparece el cuadro de la cámara) y **Focal Length**.
- **The final image / render a lighthouse.** Pestaña Render: **Render Engine** Cycles y **Samples**; **Render ▸ Render Image**, **Image ▸ Save As** y el nombre del archivo (la extensión es opcional).
- **The world / sunset sky.** Pestaña World: **Color** y **Strength** del fondo; en Rendered el cielo también ilumina.
- **Save and export / save and export a car.** **File ▸ Save As** (.blend) y **File ▸ Export** a STL y glTF 2.0.
- **Project: product photo / bottle photo.** Todo el nivel junto: material, una luz con su potencia, cámara activa, render y guardar.

## Nivel 1 interactivo en escritorio

Para el sitio educativo nuevo, el nivel 1 se pensó primero para PC con ratón y teclado. En celular sigue funcionando como antes; la versión adaptada a celular queda para después. Todo se detecta con `(pointer: fine)`, así que las pruebas de celular no cambian.

- **Ratón como en Blender.** Arrastrar con el botón central gira, Shift + botón central desplaza y la rueda acerca. El botón izquierdo también gira (para trackpads). Los textos dicen *Click* en vez de *Tap* y no aparece el botón ⇧ Shift en pantalla.
- **Pistas por escalones** (`learn/src/coach/`). En Your turn el texto del paso se queda en la meta ("Put it at the blueprint height") y el botón **Hint** sube de a un escalón: la pista con su atajo, luego **Show where** (marca el menú, el campo o el punto de la vista) y por último **Show me**. Al terminar se cuenta cómo: "7 on your own · 1 with a hint · 1 shown", también en la tarjeta del inicio.
- **Errores que explican.** Un clic equivocado ya no dice solo "Not this one yet": dice qué hace lo que tocaste y qué tan cerca estás ("Duplicate Linked (Alt D) … Right menu: this step needs another item in it.", "That's Pillar.002.", "Move Z is 0.3 m now. The step asks for 0.5 m.").
- **Adivinar antes de ver.** En Ver, en 2 o 3 pasos clave por lección, la app pide hacer clic donde crees que ocurrirá lo siguiente (el menú, el campo, el objeto). Luego lo muestra y al final cuenta los aciertos. Con Next se salta la pregunta.
- **Atajos reales.** G, R, S con eje, número y Enter, como en Blender; Shift D, Tab, 1/2/3 en Edit Mode, F2 para renombrar, Shift A para el menú Add. El mapa de teclas sale de `blender-ui.json`, no de una lista escrita a mano.
- **Plano del proyecto.** En *desk and stool* se ve un plano con las medidas de cada parte y el paso actual resaltado.
- **Construcción libre: un banco**, ahora dentro del **espacio de trabajo Forma** (ver abajo). Escena real con el motor Forma, en cualquier orden y con cualquier herramienta. Las metas (asiento, dos patas, respaldo inclinado, nombre "Seat") se revisan sobre la escena (`learn/src/build/goals.js`), con 2 cm y 0.5° de tolerancia, y cada una dice qué falta con números ("Closest part is 1.6 m × 0.4 m × 0.06 m, top at 0.43 m."). Cada meta tiene dos pistas. Se exporta en **.glb** para abrirlo en Blender (File ▸ Import ▸ glTF 2.0).
- **Mapa de habilidades** (`learn/src/skills.js`). Arriba del nivel 1 en el inicio: siete habilidades (mirar la escena, agregar, mover/rotar/escalar, duplicar y organizar, modos, construir desde un plano, menús y teclas de memoria) con su estado: *Not yet*, *Seen* (solo viste la lección), *With help* (practicaste con pistas) u *On your own* (al menos 80 % de los pasos sin pista; en el proyecto, también vale la construcción libre; en la memoria, 6 de 8 en *Where is it?*). Cada una trae un enlace a la siguiente lección que conviene. Solo usa el progreso guardado en el dispositivo.
- **Where is it?** (`learn/src/drill/`). Ronda de 8 preguntas sobre los menús reales del header de Object Mode y sus teclas: "Find Cylinder in the header menus" o "Press the keys for Duplicate Objects". Un error explica qué elegiste ("Alt D is Duplicate Linked"); **Show me** muestra la ruta y la pregunta vuelve más tarde en la ronda. Se guarda el mejor puntaje.

## Espacio de trabajo Forma (UI híbrida)

`learn/forma.html` es la UI híbrida de FlashCraft (cabecera tipo Workbench con hojas para el pulgar), conectada al motor Forma real (`learn/src/forma-ui/`). Se abre desde el inicio (fila **Forma workspace** del nivel 1 y enlace al pie) y la tarjeta **Free build: a park bench** la abre con la meta del banco (`forma.html?challenge=bench`). Los enlaces viejos `#/build/...` llevan ahí.

- **En PC** (`(pointer: fine)` y al menos 1000 px de ancho) se arma como Blender: menús **File / View / Add / Search** arriba; la vista 3D con la barra de herramientas, el gizmo de navegación (arrastrar para girar, clic en un eje para esa vista, lupa y mano para acercar y desplazar, perspectiva/ortográfica) y **Adjust Last Operation** flotando abajo a la izquierda; a la derecha las metas (si hay reto), el **Outliner** y **Properties** con *Item* (posición, rotación, escala y medidas del objeto activo), *Modifiers* e *History*; abajo una barra de estado con las teclas que sirven en ese momento.
- **Ratón como en Blender.** Clic selecciona (Shift suma o quita, en vacío deselecciona); arrastrar con el izquierdo hace selección por caja (Shift suma, Ctrl quita); botón central gira, Shift + central desplaza, Ctrl + central o la rueda acercan; Alt + izquierdo gira (para quien no tiene botón central); clic derecho abre el menú contextual.
- **Teclas como en Blender.** G, R, S con X/Y/Z, un número y Enter (Esc o clic derecho cancela; durante el gesto se puede cambiar de G a R o S); Shift A (Add), F3 (buscar cualquier operador del modo), Shift D, F2, X (pregunta qué borrar) y Supr, A / Alt A / Ctrl I, Tab, 1/2/3, E, I, Ctrl B, Ctrl Z / Ctrl Shift Z, teclado numérico 1/3/7 (Ctrl: lado opuesto), 5, punto y Home. F1 muestra la lista.
- **Adjust Last Operation** después de G/R/S muestra lo que muestra Blender (*Move* X/Y/Z, *Rotate* con ángulo en grados y eje, *Resize*), no los datos internos de la sesión; al cambiar un número la operación se vuelve a ejecutar.
- **Se guarda en el navegador** (`web-storage.js`: la biblioteca de proyectos de Forma sobre `localStorage`). El espacio libre y el banco son proyectos separados; recargar la página los recupera. **File ▸ New** empieza vacío. En la APK se usa el sistema de archivos de Capacitor, como antes.
- **En celular** queda la distribución del prototipo (pestañas abajo y hojas); con un reto aparece la pestaña **Goals**.

## Decisiones que tomé por ti

Tomadas con los principios del registro de decisiones. Para el modo práctica, la regla del candado la decidiste tú.

| Tema | Decisión | Principio |
| --- | --- | --- |
| Checkpoints | Tarjetas que se voltean, como en el video, más **Got it / Not yet** para que cuenten como prueba. Un checkpoint después de cada 2 capítulos. Se aprueban con el 80 %, y el nivel se salta con 8 de 10. | 3 |
| Contenido de la taza | Cilindro abierto → **Solidify** 0.08 m → **Bevel** 0.02 m, 2 segmentos → **Subdivision Surface** nivel 2. Solidify va primero para que el bevel redondee también el borde nuevo. El bevel va antes que la subdivisión porque, al revés, el bevel no hace nada o dispara la cantidad de vértices (#11). | 6 |
| Variante (bowl) | Mismas herramientas y orden. Valores: 0.06 m, 0.02 m, 3 segmentos, nivel 2. Amount está por debajo de 0.03 m porque Blender recorta el bevel ("Clamp Overlap") a media pared y un valor mayor no cambiaría nada. Una prueba automática exige que cada paso cambie el resultado. | 2, 6 |
| Objeto inicial | Cilindro sin tapa y con *Shade Smooth by Angle*. Ya viene hecho, porque crearlo es Edit Mode (otro módulo). | 3 |
| Textos, menús y valores por defecto | Se leen del propio Blender 5.3 al generar los ejemplos (`learn/public/examples/blender-ui.json`): pestañas de Properties, menú Add Modifier → Generate completo, etiquetas y valores por defecto de cada campo. Nada se escribió a mano. | 2 |
| Atajos | Solo los del keymap por defecto de Blender 5.3, leídos de su código: `Ctrl Tab` (siguiente pestaña), `Shift A` (Add Modifier sobre Properties), `Ctrl 2` (nivel 2 en el 3D Viewport). Si Blender los cambia, el pipeline falla en vez de mentir. | 2 |
| Candado | Se valida al **confirmar**: al soltar el arrastre, al tocar ◀ ▶ o al escribir un valor. Un control resuelto queda bloqueado, para que la malla mostrada siempre sea la real. | 2, 3 |
| Modificador equivocado en el menú | Se cierra el menú, no se agrega nada y aparece "Not this one yet". three.js nunca inventa un resultado que Blender no calculó. Lo que el módulo no usa (Boolean, Array…) aparece en el menú pero deshabilitado. | 2 |
| Campos que la lección no usa | Se ven con los valores por defecto de Blender, atenuados. Así se aprende dónde está cada cosa. | 4 |
| Cámara | Q6/Q7 de #8. Además, Blender guarda el ángulo de un render cuadrado; en pantallas verticales se abre el ángulo para que la pieza no se corte. | 4 |
| Nivel 1 sin candado | Solo en la construcción libre del banco: ahí no hay orden ni camino fijo, se juzga el resultado. Las lecciones Your turn siguen con el candado. Lo aprobaste para el nivel 1. | 3 |
| Rotar sin eje en el espacio Forma | R sin eje usa la sesión de transformación del motor (gira alrededor de Z). Con X, Y o Z es igual que en Blender, y Adjust Last Operation muestra el ángulo y el eje para corregirlos. | 2, 3 |
| La construcción libre usa la UI híbrida | Me pediste la UI híbrida de FlashCraft en la vista previa. Las lecciones (Ver y Your turn) siguen con su pantalla, que copia los menús reales de Blender porque eso es lo que enseñan; el modelado libre y el banco pasan al espacio Forma. Se retiró la pantalla anterior del banco (`build-mode.js`). | — |
| Exportar | .glb y no STL: conserva cada objeto separado con su nombre, como en el Outliner. | 4 |
| Sin Internet en Android | Quité el permiso `INTERNET` del APK. Las pruebas fallan si la app pide algo fuera de `/learn/`. | 1 |
| Icono y splash | Icono propio (rombo naranja con ▶). Splash oscuro liso en vez del logo de Capacitor. | Marca |
| `/workspace/` | Sigue funcionando para enlaces viejos, pero ahora sale del mismo `index.html` en el build: ya no hay dos archivos iguales. El espacio de diseño tiene una tarjeta hacia Drafty3D Learn. | 3 |
| Grabar los trazos de escultura | **No usé "computer use"**: no estaba disponible en esta conversación. Hice el equivalente reproducible: la app completa de Blender 5.3 en una pantalla virtual (Xvfb de 1920×1080) y trazos con el ratón real vía `xdotool` (botón abajo → movimientos → botón arriba). Probé antes `sculpt.brush_stroke` desde un script: Blender responde "FINISHED" pero no mueve ni un vértice. Por eso el trazo tiene que pasar por el bucle de eventos, igual que un arrastre de ratón. Cada lección se graba en su propio proceso de Blender, porque los ajustes de pincel persisten dentro de una sesión. | 2 |
| Qué guarda un trazo | El recorrido en 3D (puntos sobre la superficie, ~24), el radio del pincel en metros y cuántos vértices movió Blender. El pipeline falla si un trazo no mueve nada. La malla de antes y la de después tienen los mismos vértices en el mismo orden (lo comprueba el pipeline después de Draco). Así la app reproduce el trazo como una transición vértice a vértice entre dos mallas reales de Blender. three.js no esculpe nada. | 2 |
| Animación del trazo | Grab se mueve de forma uniforme. Los demás pinceles se revelan según el punto del recorrido más cercano a cada vértice, con el mismo tiempo para el vértice espejo en X. El resultado final siempre es exactamente la malla de Blender. | 2, 4 |
| Contenido de escultura | Guijarro (ico sphere de 10 242 vértices, escala 1 × 0.9 × 0.85). Ver: Grab a 300 px, Draw 60 px con Strength 1.0, Subtract y espejo X para ojos (dos vueltas) y media sonrisa, y Smooth a 200 px en tres círculos sobre la punta. Your turn: Grab hacia la izquierda, Draw 50 px, ojos cerrados (línea curva) y boca redonda (un círculo), y Smooth en dos círculos. La primera versión de Smooth (una pasada encima de la cabeza) casi no cambiaba nada; la prueba Blender vs three.js lo detectó y lo cambié. | 6 |
| Cámara de escultura | Frontal y centrada en X, para que la simetría X se vea como espejo. Se usa la misma cámara para grabar en Blender y para mostrar en la app, así la línea punteada cae donde Blender pintó. | 4 |
| Tolerancia del trazo | El trazo vale si cubre ≥ 80 % de la guía, ≥ 75 % de tu recorrido está cerca, mide al menos la mitad de la guía y empieza más cerca del inicio que del final (no se pide en círculos). "Cerca" es el mayor entre 28 px y 1.2 × el radio del aro del pincel en pantalla. Pensado para dedo, no para precisión de ratón. | 3, 4 |
| Repisa de pinceles | Los 70+ pinceles de Blender 5.3, con las pestañas y grupos leídos de sus catálogos. Todos se pueden tocar (para aprender dónde están), pero solo el correcto avanza. Los puntos de color por grupo son propios, no los iconos de Blender. | 2, 4 |
| + / − en Smooth | Blender no muestra + / − para Smooth (su dirección es "Smooth"), así que la app tampoco. | 2 |
| Layout de escultura | En celular, la vista 3D va arriba y el header y la repisa abajo. En PC van en la columna derecha, donde están los Properties en los modificadores. En Blender el header está encima de la vista y la repisa abajo de ella; lo reacomodé para el pulgar. | 4 |
| Inicio | Las lecciones se agrupan por módulo (Modifiers, Sculpting). Dentro de cada módulo van de la más fácil a la más nueva, cada Ver seguida de su Your turn (`WATCH_ORDER` en `build-examples.mjs`). | 4 |
| Más ejemplos de modificadores | Agregué **Simple Deform** (Twist) sobre **Bevel**. Probé también **Wireframe** (lámpara de alambre) y lo descarté: con el grosor por defecto de Blender (0.02 m) los alambres miden unos pocos píxeles y la comparación Blender vs three.js no puede distinguir un error real del antialiasing de los bordes. Aflojar la prueba la dejaba ciega para pasos que sí cambian (bowl, boulder), así que preferí quitar la lección antes que publicar algo sin verificar. | 2 |
| Botones de opción (Axis, Mode) | Los enums que Blender dibuja expandidos son una fila de botones. En Your turn solo la fila del paso actual es tocable; al acertar se queda iluminada la opción elegida. El valor se compara como texto (`"Z"`), sin `step`. | 2, 4 |
| Ángulos | Se muestran y se cambian en grados, como en Blender, y los límites también (±360°). Antes los límites venían en radianes (±6.28) y ◀ ▶ se habría detenido en 6°; la nueva prueba del cirio lo cubre. | 2 |
| Pinceles de arrastre | Snake Hook (y Grab, Elastic, Thumb, Pose, Rotate, Boundary) se graban sobre el plano de profundidad inicial y se animan de forma uniforme; el timeline lo marca con `stroke.drag`. | 2 |
| Trazos de ida y vuelta | Crease Polish, Scrape/Fill y Draw Sharp casi no cambiaban nada con una pasada y la fuerza por defecto; la prueba Blender vs three.js lo detectó ("must look different"). Ahora suben Strength a 1.0 y repasan la línea. | 2, 6 |
| Máscara visible | La máscara de Blender viaja en cada malla (`_MASK`) y la app la oscurece solo en Sculpt Mode, como Blender. Un trazo de Mask no cambia la forma, así que no se le pide "verse distinto"; una prueba unitaria exige en cambio que su malla tenga más máscara que la anterior. Pinté la máscara antes de Multires: comprobé que Blender la pasa a los niveles subdivididos. | 2 |
| Remesh y Multires en la app | Rehacen la malla entera, así que la app cambia de malla en vez de interpolar. La comprobación de topología compartida ahora solo mira los pares de trazo. Multires Subdivide sobre una superficie lisa casi no cambia lo que se ve: no se le pide "verse distinto", y una prueba unitaria exige que la malla gane el nivel nuevo de Blender. | 2 |
| Un editor por paso | En Blender, el workspace Sculpting muestra Properties junto a la vista 3D. En un celular solo cabe un panel, así que una lección de escultura con Multires muestra Properties en los pasos de modificador y el header y la repisa en los demás. | 4 |
| Triángulos fijos | El exportador de glTF corta cada cuadrado por su diagonal más corta; un trazo podía voltear algunas y romper la animación vértice a vértice. Ahora se triangula con diagonal fija antes de exportar y de renderizar la referencia. | 2 |
| Textos que dicen lo que pasa | Cuando Blender no hizo lo que el texto prometía, cambié el texto: Blob solo forma una bolita en la antena; Subdivide acorta un poco las puntas delgadas (las orejas del troll, los cuernos del imp); el jalón de arriba del imp hace un pico, no una cabeza alta. | 6 |
| Releases | Un release fijo `learn-preview` que se reemplaza en cada build. El `versionCode` es el número de ejecución del workflow, así cada APK es más nuevo que el anterior. | 5 |
| Niveles 1 y 2: escena completa | Cada paso guarda el estado que Blender reporta después: objetos, collections, activo y seleccionados, modo, modo de selección, Proportional Editing, el panel Adjust Last Operation y, en Edit Mode, los puntos, aristas, caras y la selección. La app dibuja eso; las mallas son las que Blender exportó en ese paso. | 2 |
| Menús del 3D Viewport | Se leen de Blender 5.3 con sus etiquetas, submenús y atajos (`view3d` en `blender-ui.json`). Los elementos que la lección no usa se ven deshabilitados; uno que la lección usa más adelante responde "Not this one yet". | 2, 4 |
| Move, Rotate y Scale | Sin flechas de arrastre (gizmo): se enseñan con el menú y el número exacto en Adjust Last Operation. En un celular, arrastrar con precisión de 0.1 m no es realista; el número sí. | 3, 4 |
| Clics en la vista 3D | Cuentan si caen sobre el objeto, la cara, o cerca (26–32 px, pensado para el dedo) del punto o la arista que Blender seleccionó. Un toque corto (menos de 8 px y medio segundo) selecciona; uno largo gira la vista. | 3, 4 |
| Loop Cut | Cualquier arista del anillo hace el mismo corte en Blender, así que cualquiera vale. | 2 |
| Knife | Blender recibe los puntos del corte; la app los muestra numerados y pide tocarlos en orden y confirmar con ⏎ Enter, como en Blender. | 2, 4 |
| Teclas en pantalla | ⇧ Shift y ⏎ Enter solo aparecen en las lecciones que los usan. | 4 |
| Valores exactos | Cada número de Adjust Last Operation cae en el paso más grueso posible (0.1, 0.05, 0.01…) para que ◀ ▶ llegue a él; el grabador falla si un valor no cae en su paso. | 2 |
| Objetos ocultos | El render de Blender ignora el ojo del Outliner; el grabador quita del render lo que la vista oculta, igual que del glb. La prueba Blender vs three.js lo encontró. | 2 |
| Cámara en Ver | Si el usuario gira, mueve o acerca la vista, se queda así con Next, Autoplay y la barra: puede mirar un cambio desde otro ángulo. ⟲ Reset view (arriba a la derecha) vuelve a la vista de Blender. Los pasos que enseñan la cámara (Orbit, Zoom, Pan, View ▸ Viewpoint, Frame All) sí la mueven, porque ahí la cámara es la lección. | 1, 4 |
| Botón Proportional Editing | Blender solo muestra un ícono; la app agrega el nombre y On/Off, y solo lo muestra en las lecciones que lo enseñan. Antes aparecía gris en todas y no se entendía. | 4 |
| Zona segura de Android | El contenido queda dentro de `env(safe-area-inset-*)`. Los menús del header respetan también los lados (muesca en horizontal); una prueba simula los márgenes. El APK se revisa en el workflow: si pide INTERNET, la compilación falla. La llave de firma se borra del runner al terminar. | 4 |

## Cómo se verifica

- `npm test`: comprueba el contrato pipeline ↔ UI. Cada ID de los timelines existe en lo que se leyó de Blender (también modo, pinceles y campos del header de escultura), cada malla existe, los valores caen en su paso fijo, cada trazo movió vértices de verdad y cada Your turn usa las mismas herramientas que su Ver. También prueba la lógica del candado y la regla del trazo. Una prueba exige que **ningún paso llegue ya resuelto**, en Ver y en Your turn: así encontré que Blender arrastraba Strength y Subtract de la primera lección a la segunda, y que Draw Sharp ya empieza en Subtract. Cada Ver debe tener exactamente un Your turn, y cada valor debe poder alcanzarse con ◀ ▶ dentro de los límites de Blender.
- `tests/learn-coach.test.mjs` y `tests/learn-build.test.mjs`: las pistas y preguntas apuntan a pasos reales de los timelines, los mensajes de error, el mapa de teclas, las metas del banco (armado de dos formas distintas, y casi bien con el número que falta) y la ronda de *Where is it?*.
- `npm run test:browser` (después de `npm run build`):
  - **Blender vs three.js por paso** (`tests/browser/learn-verify.spec.mjs`). Blender renderiza las normales del objeto como colores; three.js dibuja lo mismo con el cargador y la cámara de la app. Umbrales: IoU ≥ 0.99, diferencia media ≤ 0.006, píxeles malos ≤ 1 %. Los pasos correctos dan ≤ 0.004 y la malla del paso anterior da ≥ 0.009, así que la prueba sí puede fallar. Esta prueba encontró dos errores reales que ya están corregidos: los niveles Render vs Viewport de Subdivision y el Amount del bowl que no cambiaba nada.
    La prueba recorre todas las lecciones de `index.json`. Las de escultura pasan con los mismos umbrales en todos sus pasos, incluida la condición de que cada trazo cambie lo que se ve.
    En los niveles 1 y 2 la escena completa se compara igual. Los pasos que solo mueven la vista (girar, View ▸ Viewpoint) llevan un render de Blender desde la cámara nueva, que comprueba la cámara de la app. Los que cambian algo que la imagen no muestra (un nombre, ocultar y mostrar, un Inset sobre una cara plana, los cortes de Loop Cut o Knife) deben cambiar la lista de objetos, sus vértices o dónde están.
    En el nivel 5 hay además una prueba de **color**: en cada paso que cambia un material o la malla, Blender renderiza el color base de cada cara sin luz (una emisión por material, vista Raw) y three.js dibuja lo mismo con los materiales que la app calculó. Un cambio de Base Color en un material que alguna cara muestra debe verse distinto; Roughness, o un material que todavía no tiene caras, no.
    Las piezas delgadas (patas, tablas) son casi puro borde, y mover la cámara medio píxel ya bajaba el IoU de 0.994 a 0.98. Por eso la comparación perdona un píxel de suavizado en el contorno y en la línea entre dos caras cuando las dos imágenes la tienen. Con eso, los pasos correctos usan como máximo el 70 % de un umbral y la malla del paso anterior pasa al menos uno (la más cercana, la grieta del boulder, por 1 %).
  - Nivel 1 en escritorio (`tests/browser/learn-desktop.spec.mjs`, 1440×900 con ratón): textos de escritorio, errores que explican, escalones de pistas, plano, adivinanzas en Ver, atajos de Blender, el banco completo con teclas y Adjust Last Operation (incluida la exportación .glb y deshacer) y una ronda de *Where is it?*.
  - Recorridos completos de Ver y Your turn en tamaño celular, sin peticiones fuera de `/learn/` y sin errores de página. En escultura, la prueba dibuja cada trazo con el ratón sobre la guía proyectada, incluidos un trazo fuera de la línea y uno al revés. En los niveles 1 y 2 toca objetos, caras, el anillo de Loop Cut y los puntos de la Knife donde la cámara de la app los proyecta, gira y hace zoom con el ratón, usa los menús, escribe valores y renombra en el Outliner.

## Regenerar los ejemplos

Solo hace falta si cambian los scripts de `learn/pipeline/`. Se hace en el entorno del agente, no en tu PC:

```bash
python3.13 -m venv learn/pipeline/.venv && learn/pipeline/.venv/bin/pip install -r learn/pipeline/requirements.txt
```

```bash
npm run learn:examples
```

Esto graba cada lección con `bpy==5.3.0`, comprime las mallas con Draco (`gltf-transform`, verificando que de verdad se aplicó) y actualiza los renders de referencia de `tests/fixtures/learn/`. El contrato de datos está en [PIPELINE_CONTRACT.md](PIPELINE_CONTRACT.md).

Escultura necesita además la app completa de Blender (no `bpy`), Xvfb y xdotool:

```bash
sudo apt-get install -y xvfb xdotool
```

```bash
learn/pipeline/get-blender.sh
```

```bash
npm run learn:examples -- --only=sculpt
```

Los niveles 1 y 2 también se graban en la app completa de Blender (`--only=scene`): girar, hacer zoom, la Knife y los clics de selección pasan por el ratón real (xdotool), con la selección del propio Blender en el píxel que la app muestra después, y el panel Adjust Last Operation se lee de la ventana. Los scripts son `learn/pipeline/blender/scene.py` (grabador) y `build_scene.py` (lecciones); `LEARN_SCENE_ONLY=fence` graba solo esa lección.

`get-blender.sh` descarga Blender 5.3.0 de download.blender.org a `learn/pipeline/.blender/` (ignorado por git) y verifica su sha256. `--only=modifiers`, `--only=sculpt` o `--only=scene` graba un solo módulo; `--skip-blender` solo vuelve a empaquetar lo que ya está en `.out`. Con `LEARN_DEBUG=1` el grabador guarda una captura de la ventana de Blender después de cada trazo. Los scripts son `learn/pipeline/blender/sculpt.py` (grabador) y `build_sculpt.py` (lecciones). Cada nombre de la tupla `LESSONS` de `build_sculpt.py` se graba en su propio proceso de Blender; `LEARN_SCULPT_ONLY=rock` graba solo esa y conserva las demás que ya están en `.out/sculpt`. No corras `--only=modifiers` al mismo tiempo que una grabación de escultura: los dos reescriben `learn/public/examples/`.

## Limitaciones conocidas

- **Orden de los campos en los paneles de modificadores.** Blender los dibuja en C y ese código no viene en `bpy`. El orden y unos pocos textos ("Amount", "Levels Viewport", "Render", "Rim / Fill") salen de ese código fuente, no de una extracción automática. Lo mismo pasa con el orden de las pestañas de Properties; omití la pestaña nueva "Compositor & Effects" porque no pude confirmar su posición. Vale la pena compararlos con Blender 5.3 real.
- **Vista 3D.** Sombreado tipo *Solid* con contorno de selección y, en Edit Mode, puntos y aristas encima. No hay wireframe completo ni la rejilla de colores de los ejes.
- **Niveles 1 y 2.** No hay flechas para arrastrar (gizmo). Los atajos reales (G, R, S, Tab…) funcionan en PC en el nivel 1; en el nivel 2 solo se muestran. Crear collections nuevas (**Move to Collection**) y **Lattice** quedan para después. Los menús muestran todo lo de Blender, pero solo responde lo que usan las lecciones.
- **Tamaño.** El build pesa unos 2.2 MB. Vite incluye las tres variantes del decodificador Draco que referencia three.js (~1 MB que no se usa).
- **Android 7.x.** En esas versiones aún se ve el icono por defecto de Capacitor; desde Android 8 sale el icono propio.
- **Escultura: posición del pincel.** El trazo se graba en una ventana de 1920×1080. Size está en píxeles de pantalla, como en Blender, así que el mismo número en otra pantalla daría otro radio en metros. La app muestra el radio grabado, no lo recalcula.
- **Escultura: más pinceles.** Tienen lección Grab, Draw, Smooth, Snake Hook, Inflate/Deflate, Crease Polish, Crease Sharp, Clay Strips, Scrape/Fill, Draw Sharp, Mask, Blob, Pose y Elastic Grab. Los demás se pueden tocar en la repisa, pero no hacen nada fuera de la lección.
- **Escultura: popover de Remesh y panel de Multires.** Solo los controles que usa la lección hacen algo; los demás (Fix Poles, Unsubdivide, Delete Higher…) se ven pero están desactivados.
- **Escultura: la rejilla.** El guijarro está centrado en el origen, así que la rejilla del suelo lo corta por la mitad, igual que en Blender.
- **Escritorio y celular.** El nivel 1 está pensado primero para PC. Los niveles 2 a 4 siguen pensados para celular y en PC funcionan, pero están menos pulidos. *Where is it?* se puede abrir en celular, pero pide ratón y teclado. El espacio Forma funciona en ambos.
- **Espacio Forma.** No hay ajuste a la rejilla (snap) ni Ctrl para pasos fijos; los números exactos se escriben. El Outliner aún no oculta objetos (no hay ojo). E extruye una distancia fija que se corrige en Adjust Last Operation, en vez de seguir al ratón. Siguen abiertos los huecos del motor que anota `engine-gaps.js` (jaula de Edit Mode, pila de modificadores e historial leídos del documento).
- **Builds de Vercel.** Las tres ramas `research/*` del mapa salieron de un commit sin `ignoreCommand` y gastaron tres builds de preview. Desde entonces, toda rama nueva lo incluye.
