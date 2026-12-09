# Drafty3D Learn: ruta de principiante a intermedio en Blender

## El horizonte

Al terminar la ruta, una persona que nunca abrió Blender puede **hacer de principio a fin un objeto o un personaje sencillo**:

1. modelarlo (con piezas, editando su forma, con modificadores o esculpiendo),
2. darle materiales y colores,
3. iluminarlo, encuadrarlo con una cámara y sacar una imagen final (render),
4. animarlo un poco (que gire, rebote o se mueva),
5. guardarlo y exportarlo (por ejemplo, para imprimir en 3D o mostrarlo en la web).

Eso es lo que llamamos **intermedio**. **Principiante completo** es llegar hasta el punto 3 con objetos sencillos. Lo que queda fuera de la ruta está al final: simulaciones, pelo, rigging de personajes completo, programación y otros temas avanzados.

## Cómo leer este documento

- La ruta tiene **9 niveles**. Cada nivel tiene una meta ("al terminar puedes…"), sus **lecciones** y un **proyecto final** que junta todo lo del nivel.
- Cada lección de la lista es una **pareja**: una lección **Ver** (la app lo hace paso a paso) y su **Your turn** (la persona lo repite con otros valores). Así son las que ya existen.
- Marcadores: ✅ ya está en la app y verificada contra Blender · 🟡 parcial · ⬜ falta.
- Los nombres de Blender van en inglés y en negritas, porque así aparecen en el programa. Al lado hay una explicación en palabras simples.

## Progreso

| Nivel | Tema | Etapa | Lecciones | Hechas |
| --- | --- | --- | --- | --- |
| 1 | Moverse y crear | Principiante | 6 | 6 |
| 2 | Dar forma (modelado) | Principiante | 8 | 8 |
| 3 | Modificadores | Principiante | 8 | 8 |
| 4 | Escultura | Principiante | 8 | 8 |
| 5 | Materiales, luz y render | Principiante | 8 | 8 |
| | **Principiante completo** | | **38** | **38** |
| 6 | Texturas | Intermedio | 6 | 0 |
| 7 | Animación | Intermedio | 5 | 0 |
| 8 | Curvas, texto y nodos | Intermedio | 5 | 0 |
| 9 | Articular objetos (rigging básico) | Intermedio | 4 | 0 |
| | **Intermedio (horizonte)** | | **58** | **37 (≈ 64 %)** |

Los niveles 1 a 5 ya están completos. Para los niveles 1 y 2 la app aprendió a mostrar escenas con varios objetos, el header del 3D Viewport con sus menús, el panel **Adjust Last Operation**, el **Outliner** y Edit Mode (puntos, aristas y caras sobre la malla, Knife y Loop Cut). El orden de **aprendizaje** empieza en el nivel 1; el orden en que conviene **construir** está en "Qué sigue" al final.

### El curso sobre el motor Forma (escritorio)

En escritorio, los niveles 1 a 3 se abren en la UI tipo Blender con la escena viva del motor Forma: cada paso grabado se ejecuta en el motor, y en *Your turn* se compara lo que hace el estudiante con la reproducción de referencia. En el teléfono sigue la UI adaptada. Los detalles y las diferencias del motor están en [forma-course.md](forma-course.md).

| Nivel | Tema | En Forma | Estado |
| --- | --- | --- | --- |
| 1 | Moverse y crear | ✅ | Hecho |
| 2 | Dar forma (modelado) | ✅ | Hecho. En *Your turn*, los pasos de Loop Cut y Knife se hacen con *Show me*: Forma aún no tiene esas herramientas interactivas. |
| 3 | Modificadores | ✅ | Hecho (Boolean deja dos vértices de más, misma forma) |
| 4 | Escultura | ⏳ | **Pendiente de actualizar.** Sigue con las lecciones pregrabadas. Forma ya tiene Sculpt Mode, 15 pinceles, máscaras, Trim y Voxel Remesh ([forma-sculpt.md](forma-sculpt.md)), pero no Snake Hook, Pose, Elastic Grab ni Multiresolution. |
| 5 | Materiales, luz y render | ⏳ | **Pendiente de actualizar.** Sigue con las lecciones pregrabadas: Forma no tiene renderizador. |

---

## Etapa principiante

### Nivel 1 · Moverse y crear

**Al terminar puedes:** moverte por una escena 3D, crear objetos básicos (cubos, esferas, cilindros) y acomodarlos con medidas exactas para armar algo simple.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ✅ | 1.1 Mirar la escena | Girar, acercar y mover la vista; ver de frente, de arriba y de lado (**View ▸ Viewpoint**) y **Frame All**. *Look around* → *Your turn: tower tour*. En Your turn giras, haces zoom y mueves la vista tú mismo. |
| ✅ | 1.2 Crear objetos | **Add → Mesh**: crear un cubo, una esfera o un cilindro y ajustar su tamaño, número de lados y posición en **Adjust Last Operation**. *Add objects* → *Your turn: add shapes*. |
| ✅ | 1.3 Mover, girar y escalar | **Move / Rotate / Scale** (G, R, S) desde **Object ▸ Transform**, en un solo eje y con números exactos. *Move, rotate and scale* → *Your turn: arrange blocks*. |
| ✅ | 1.4 Duplicar y ordenar | **Duplicate**, el **Outliner** (seleccionar, renombrar y ocultar con el ojo) y una **Collection** que se oculta completa. *Duplicate and organize* → *Your turn: pillars*. Crear collections nuevas (**Move to Collection**) queda para después. |
| ✅ | 1.5 Los modos de Blender | **Object Mode** (mover objetos completos), **Edit Mode** (cambiar su forma) y **Sculpt Mode** (esculpir). *Object, Edit and Sculpt Mode* → *Your turn: modes*. |
| ✅ | **Proyecto 1: una mesa y un banco hechos de bloques** | Todo junto: crear cajas y cilindros, medirlos, duplicarlos y acomodarlos. *Project: table and stool* → *Your turn: desk and stool*. |

### Nivel 2 · Dar forma (modelado)

**Al terminar puedes:** tomar un objeto simple y transformarlo en otro editando sus partes: puntos (vértices), líneas (aristas) y caras. Es la forma más común de modelar objetos.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ✅ | 2.1 Puntos, líneas y caras | Seleccionar vértices, aristas y caras (con Shift para sumar), y anillos completos (**Select ▸ Select Loops ▸ Edge Loops**). *Points, lines and faces* → *Your turn: select parts*. |
| ✅ | 2.2 Sacar volumen | **Extrude**: jalar una cara hacia afuera para que salga una pieza nueva (brazos, una grúa). *Extrude* → *Your turn: extrude a crane*. |
| ✅ | 2.3 Huecos y marcos | **Inset** + **Extrude** hacia adentro: una maceta o un nicho. *Inset and extrude inward* → *Your turn: a niche*. |
| ✅ | 2.4 Más detalle donde hace falta | **Loop Cut**: tocar una arista para cortar el anillo que la cruza, subir **Number of Cuts** y escalar el corte. *Loop cut* → *Your turn: a vase*. |
| ✅ | 2.5 Bordes redondeados | **Bevel** de aristas, el mismo efecto que el modificador pero solo donde lo eliges. *Bevel edges* → *Your turn: round a corner*. |
| ✅ | 2.6 Cortar y unir | **Knife** para cortar a mano (puntos numerados y ⏎ Enter), **Merge** para juntar puntos y **Fill** (New Edge/Face, F) para tapar huecos. *Cut and join* → *Your turn: cut and patch*. |
| ✅ | 2.7 Mover suave | **Proportional Editing**: mover un punto y que los vecinos lo sigan, como tela, con su **Proportional Size**. *Proportional editing* → *Your turn: a dent*. |
| ✅ | **Proyecto 2: una taza con asa** | Cilindro → hueco con Inset y Extrude → Loop Cut → asa con Extrude y **Bridge Edge Loops** → bordes con Bevel. *Project: a mug* → *Your turn: a jug*. |

### Nivel 3 · Modificadores

**Al terminar puedes:** usar efectos que se apilan sobre un objeto (grosor, bordes redondos, suavizado, torcer, repetir, espejo, cortes) y cambiarlos en cualquier momento sin rehacer el modelo. Entiendes que el **orden** de la pila cambia el resultado.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ✅ | 3.1 Taza low-poly | **Solidify** (dar grosor), **Bevel** (redondear bordes), **Subdivision Surface** (suavizar), y por qué van en ese orden. *Low-poly cup* → *Your turn: bowl*. |
| ✅ | 3.2 Columna torcida | **Bevel** + **Simple Deform** (torcer) y su eje. *Twisted column* → *Your turn: twisted candle*. |
| ✅ | 3.3 Modelar solo la mitad | **Mirror**: lo que haces de un lado aparece del otro. Clave para objetos y personajes simétricos. *Table from one corner* → *Your turn: bench*. |
| ✅ | 3.4 Repetir piezas | **Array**: una escalera, una cerca o una cadena a partir de una sola pieza. *Staircase from one step* → *Your turn: floating steps*. |
| ✅ | 3.5 Cortes y agujeros | **Boolean**: restar, sumar o cruzar dos objetos (por ejemplo, el agujero de un tornillo). *Birdhouse door* → *Your turn: lantern window*. |
| ✅ | 3.6 Doblar a lo largo de una curva | **Curve**: deformar un objeto con una guía. *Garden path* → *Your turn: ring track*. **Lattice** queda para después: necesita editar puntos de la jaula, que llega con el Nivel 2. |
| ✅ | 3.7 Ordenar y aplicar | Reordenar (**Move to First**), apagar (**Realtime**) y **Apply** (volver el efecto parte fija del modelo). *Order in the stack* → *Your turn: cushion*. |
| ✅ | **Proyecto 3: una escalera de mano** | Media pieza (medio peldaño y un tramo de riel): Array la apila, Mirror la cierra y Bevel redondea todo a la vez. *Project: wooden ladder* → *Your turn: bookshelf*. |

### Nivel 4 · Escultura

**Al terminar puedes:** modelar formas orgánicas (personajes, criaturas, rocas) como si fuera barro, con pinceles, y controlar el nivel de detalle.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ✅ | 4.1 Primeros pinceles | **Grab** (jalar), **Draw** (subir o tallar), **Smooth** (suavizar), con tamaño, fuerza, + / − y espejo. *Pebble buddy* → *Your turn: sleepy buddy*. |
| ✅ | 4.2 Formas que salen | **Snake Hook** (estirar cuernos o antenas), **Inflate** (inflar), **Crease** (líneas marcadas). *Horned buddy* → *Your turn: antenna bug*. |
| ✅ | 4.3 Superficies duras | **Clay Strips** (capas de barro), **Scrape** (aplanar), **Draw Sharp** (grietas). *Craggy rock* → *Your turn: split boulder*. |
| ✅ | 4.4 Proteger zonas | **Mask**: pintar lo que no se debe tocar y esculpir solo el resto. *Belted pebble* → *Your turn: seamed pebble*. |
| ✅ | 4.5 Mover partes grandes | **Pose** y **Elastic Grab**: girar una cabeza o estirar un brazo sin deformarlo. *Leaning buddy* → *Your turn: peeking buddy*. |
| ✅ | 4.6 Más detalle donde haga falta | **Remesh** (con **Voxel Size**): rehacer la malla para tener detalle parejo después de estirar mucho. *Remesh an antenna* → *Your turn: side antenna*. |
| ✅ | 4.7 Detalle fino | **Multiresolution**: **Subdivide**, esculpir arriba con **Crease Sharp** y ver que la malla base sigue intacta (**Levels Viewport**). *Fine wrinkles* → *Your turn: scarred pebble*. |
| ✅ | **Proyecto 4: cabeza de personaje estilizado** | Forma base con Grab y Snake Hook, Mask para proteger las orejas mientras Inflate llena la cabeza, Multiresolution y al final ojos con Draw y boca con Crease. *Project: troll head* → *Your turn: imp head*. |

### Nivel 5 · Materiales, luz y render

**Al terminar puedes:** hacer que un modelo se vea terminado: colores y materiales (plástico, metal, vidrio), luces, una cámara bien colocada, una imagen final guardada y el archivo exportado.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ✅ | 5.1 Primer material | **Material Preview**, pestaña **Material**, **New** y el **Principled BSDF**: **Base Color** con el selector de color (Hue, Saturation, Value) y **Roughness**. *First material* → *Your turn: toy block*. |
| ✅ | 5.2 Varios materiales | Un segundo **material slot** (**+**), otro material, y en Edit Mode **Assign** a las caras seleccionadas. *Two materials, one object* → *Your turn: paint can*. |
| ✅ | 5.3 Luces | Vista **Rendered**, **Add ▸ Light ▸ Point** y **Sun**, colocarlas con Adjust Last Operation, y en la pestaña de la luz **Power**/**Strength** y **Color**. *Lights* → *Your turn: light a vase*. Spot, Area y los tres puntos quedan para después. |
| ✅ | 5.4 Cámara | **Add ▸ Camera**, colocarla y girarla, **View ▸ Cameras ▸ Set Active Object as Camera** (la vista muestra el cuadro de la cámara) y **Focal Length**. *The camera* → *Your turn: frame a robot*. |
| ✅ | 5.5 La imagen final | Pestaña **Render**: **Render Engine** (EEVEE o Cycles) y **Samples**; **Render ▸ Render Image** muestra la imagen exacta de Blender, y **Image ▸ Save As** la guarda. *The final image* → *Your turn: render a lighthouse*. |
| ✅ | 5.6 El fondo | Pestaña **World**: **Color** y **Strength** del fondo, que también ilumina. *The world* → *Your turn: sunset sky*. La foto 360° (HDRI) queda para el nivel 6 (texturas). |
| ✅ | 5.7 Guardar y exportar | **File ▸ Save As** (.blend), **File ▸ Export ▸ STL** (impresión 3D) y **glTF 2.0** (web). *Save and export* → *Your turn: save and export a car*.  |
| ✅ | **Proyecto 5: foto de producto** | Material, luz con su potencia, cámara activa, render y guardar la imagen. *Project: product photo* (una taza) → *Your turn: bottle photo*. **Aquí termina la etapa principiante.** |

---

## Etapa intermedia

### Nivel 6 · Texturas

**Al terminar puedes:** poner imágenes y patrones sobre un modelo (madera, etiquetas, desgaste) y crear materiales con nodos.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ⬜ | 6.1 Desdoblar el modelo | **UV Unwrap** con costuras (**seams**): extender el modelo en plano, como el patrón de una prenda. |
| ⬜ | 6.2 Poner una imagen | **Image Texture**: una etiqueta o una foto de madera sobre el modelo. |
| ⬜ | 6.3 Materiales con nodos | **Shader Editor**: conectar cajitas (nodos) para mezclar colores y patrones. |
| ⬜ | 6.4 Patrones sin imágenes | **Noise** y **ColorRamp**: manchas, mármol, óxido. |
| ⬜ | 6.5 Pintar sobre el modelo | **Texture Paint**: pintar directo en 3D. |
| ⬜ | **Proyecto 6: un cofre de madera** | UV, textura de madera, metal en las esquinas y desgaste. |

### Nivel 7 · Animación

**Al terminar puedes:** hacer animaciones cortas: un objeto que gira para mostrarse, una pelota que rebota, una cámara que se mueve.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ⬜ | 7.1 Fotogramas clave | **Keyframes**: marcar dónde está algo en un momento y dejar que Blender complete el movimiento. |
| ⬜ | 7.2 La línea de tiempo | **Timeline**: duración, velocidad y reproducción. |
| ⬜ | 7.3 Movimiento natural | **Graph Editor**: acelerar y frenar suave en vez de moverse como robot. |
| ⬜ | 7.4 Animar la cámara | Un giro alrededor del objeto (*turntable*) y exportarlo como video. |
| ⬜ | **Proyecto 7: pelota que rebota** | Rebote con caída, aplastamiento al tocar el suelo y salida. |

### Nivel 8 · Curvas, texto y nodos

**Al terminar puedes:** hacer cables, tubos y letras en 3D, y repartir muchos objetos automáticamente (piedras, pasto, tornillos).

| | Lección | Qué aprendes |
| --- | --- | --- |
| ⬜ | 8.1 Curvas | **Bezier**: dibujar una curva y darle grosor para hacer un cable o un tubo. |
| ⬜ | 8.2 Texto 3D | **Text**: escribir, cambiar la fuente y darle volumen. |
| ⬜ | 8.3 Nodos de geometría | **Geometry Nodes**: repartir objetos sobre una superficie con reglas. |
| ⬜ | 8.4 Variación | Tamaños y giros al azar para que no se vea repetido. |
| ⬜ | **Proyecto 8: un letrero en un jardín** | Letras 3D sobre un poste, cable de curva y piedras repartidas con nodos. |

### Nivel 9 · Articular objetos (rigging básico)

**Al terminar puedes:** ponerle "huesos" a un objeto para moverlo por partes, como una lámpara de escritorio con brazo o una cola que se dobla.

| | Lección | Qué aprendes |
| --- | --- | --- |
| ⬜ | 9.1 Huesos | **Armature**: crear una cadena de huesos. |
| ⬜ | 9.2 Unir huesos y modelo | **Parent** con pesos automáticos y **Weight Paint** para corregir qué parte sigue a qué hueso. |
| ⬜ | 9.3 Posar y animar | **Pose Mode** y keyframes sobre los huesos. |
| ⬜ | **Proyecto 9: lámpara articulada animada** | Una lámpara de escritorio con huesos, que se asoma y mira a la cámara. **Aquí termina el horizonte.** |

---

## Fuera del horizonte (avanzado)

No entran en esta ruta: rigging de personaje completo (caras, dedos), simulaciones (tela, fluidos, fuego), pelo y partículas, **Compositing**, **Grease Pencil** (dibujo 2D en 3D), retopología profesional, bake de texturas y Python. Se pueden planear después como rutas aparte.

---

## Qué tiene que aprender a hacer la app

Algunos niveles se pueden hacer solo grabando lecciones nuevas; otros piden construir piezas nuevas en la app. Esto es lo que decide el orden de trabajo.

| Nivel | Qué falta construir | Tamaño |
| --- | --- | --- |
| 3 Modificadores | Casi nada: Mirror y Array piden botones X Y Z y subpaneles abiertos; Boolean y Curve piden escenas con dos objetos. | Chico |
| 4 Escultura | ✅ Hecho: la máscara se ve sobre la malla, Remesh y Multiresolution cambian de una malla a otra, y una lección de escultura puede usar también el panel de modificadores. | — |
| 1 Moverse y crear | ✅ Hecho: varios objetos en escena con contorno de selección, el header del 3D Viewport con sus menús, Adjust Last Operation, Outliner y navegación con el dedo. Las flechas para arrastrar (gizmo) no se hicieron: Move, Rotate y Scale se enseñan con el menú y números exactos. | — |
| 5 Materiales, luz y render | ✅ Hecho: vista Material Preview y Rendered en three.js (materiales, luces, mundo y cuadro de cámara) que el alumno puede girar, el editor Properties leído de Blender (pestañas, paneles, selector de color, listas), la ventana Render con la imagen exacta de Blender y el diálogo de guardar. La verificación compara además el color base de cada cara (albedo) contra Blender. | — |
| 2 Modelado | ✅ Hecho: Edit Mode con puntos, aristas y caras sobre la malla, tocarlos para seleccionar, Knife con puntos numerados, Loop Cut con el anillo resaltado y Proportional Editing. Cada operación muestra la malla que calculó Blender. | — |
| 6 a 9 Intermedio | Editor de UV, editor de nodos, línea de tiempo y huesos. | Grande |

Pendiente aparte: el modificador **Wireframe** se probó y se quitó, porque con alambres tan delgados la verificación contra Blender no distingue un error real del suavizado de bordes. Hace falta otra forma de verificar piezas delgadas.

## Qué sigue

Propuesta de orden de construcción (no es el orden de aprendizaje):

1. ✅ **Terminar el nivel 3** (Mirror, Array, Boolean, Curve, Apply y su proyecto). Lattice quedó para después del nivel 2.
2. ✅ **Terminar el nivel 4** (Mask, Pose, Remesh, Multiresolution y su proyecto).
3. ✅ **Nivel 1** completo: la puerta de entrada de la ruta.
4. ✅ **Nivel 2** (modelado). Ya se puede retomar **Lattice** (nivel 3), que necesitaba editar puntos.
5. ✅ **Nivel 5**: con esto queda la **etapa principiante completa**.
6. ✅ **Niveles 1 a 3 sobre Forma** en la UI tipo Blender de escritorio ([forma-course.md](forma-course.md)).
7. ⏳ **Nivel 4 sobre Forma**, pendiente de actualizar: Forma ya tiene Sculpt Mode, Grab, Draw, Smooth, Inflate, Crease, Clay Strips, Scrape, Draw Sharp, Mask y Remesh por vóxeles ([forma-sculpt.md](forma-sculpt.md)). Faltan Snake Hook, Pose, Elastic Grab y Multiresolution. Mientras tanto se usan las lecciones pregrabadas.
8. ⏳ **Nivel 5 sobre Forma**, pendiente de actualizar: hace falta un renderizador con materiales, luces y cámara. Mientras tanto se usan las lecciones pregrabadas.
   - ⏳ **Loop Cut y Knife interactivos en Forma**: el motor ya corta con `mesh.loopcut_slide` y `mesh.knife_tool` (con la arista o los puntos dados), pero la UI no tiene las herramientas con el ratón, así que en *Your turn* esos pasos se hacen con *Show me*.
9. Etapa intermedia, del nivel 6 al 9.
