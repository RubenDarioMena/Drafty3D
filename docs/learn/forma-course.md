# El curso sobre el motor Forma

En escritorio, las lecciones de los niveles 1 a 3 (Moverse y crear, Dar forma, Modificadores) se abren en la UI tipo Blender (`learn/forma-blender.html#/lesson/<módulo>/<ejemplo>`). La escena es un documento vivo de Forma: cada paso grabado en Blender se traduce a comandos de Forma y se ejecuta en el motor, no se reproduce un vídeo ni un glb. En el teléfono el curso sigue en el reproductor adaptado de siempre.

Los niveles 4 (Escultura) y 5 (Materiales, luz y render) siguen con el reproductor pregrabado en todas las pantallas. Forma ya tiene un Sculpt Mode básico ([forma-sculpt.md](forma-sculpt.md)), pero le faltan pinceles que usan esas lecciones (Snake Hook, Pose, Elastic Grab) y Multiresolution, y no tiene un renderizador. Están anotados como pendientes en [ROADMAP.md](ROADMAP.md#qué-sigue).

## Cómo se traduce una lección

| Pieza | Archivo | Qué hace |
|---|---|---|
| Escena inicial | `learn/src/forma-course/scene.js` | Arma el documento de Forma desde el `step-00.glb` y la grabación: objetos, transformaciones, colecciones, objeto activo, selección, modo. La malla editable sale de la jaula de Edit Mode grabada cuando existe; si no, se reconstruyen los polígonos desde los triángulos del glb (`rebuild.js`). |
| Objetos de los modificadores | `learn/src/forma-course/seeds.js` | Port de `lesson.py`/`build.py`: el resultado de un modificador depende de la jaula (cuadriláteros frente a triángulos), así que no se reconstruye del glb. |
| Paso → comandos | `learn/src/forma-course/steps.js` | `stepPlan(engine, timeline, índice)` devuelve los comandos de Forma, los valores de *Adjust Last Operation* y lo que la UI tiene que enseñar (menú, cámara, panel, modo modal). `applyPlan` lo ejecuta. |
| Comparación | `learn/src/forma-course/compare.js` | Compara el motor con el estado grabado de Blender (pruebas) o con la reproducción de referencia (modo *Your turn*). |
| Lecciones en Forma | `learn/src/forma-course/lessons.js` | Qué módulos van en Forma y la dirección de cada lección. |

`tests/browser/forma-course.spec.mjs` prueba en el navegador el enrutado de escritorio, una lección *Watch* entera y un *Your turn* hecho a mano en los menús y en *Adjust Last Operation*.

`tests/forma-course.test.mjs` reproduce las 44 lecciones de los niveles 1 a 3 (414 pasos) y compara, después de cada paso, objetos, transformaciones, visibilidad, colecciones, selección, modo, la jaula de Edit Mode y la malla evaluada con los modificadores contra lo que exportó Blender.

## La lección en la UI tipo Blender

| Pieza | Archivo | Qué hace |
|---|---|---|
| Enrutado | `learn/src/main.js` | En `index.html#/lesson/<módulo>/<ejemplo>`, una lección de los niveles 1 a 3 abierta en un navegador de escritorio (ventana de 1024 px o más y puntero fino, fuera de la app de Android) salta a `forma-blender.html`. `?player=simple` guarda la preferencia por el reproductor de siempre; el botón *Blender-style UI ›* de ese reproductor la borra. |
| Reproducción | `learn/src/forma-course/replay.js` | Reproduce la lección entera en un motor aparte al abrirla y guarda el documento antes de cada paso. Así se puede saltar a cualquier paso, y *Your turn* compara contra la referencia. |
| Cámara | `learn/src/forma-course/camera.js` | Pasa las cámaras grabadas de Blender (posición, objetivo, arriba, fov u ortho) al visor de Forma y las interpola. |
| Lección | `learn/src/forma-blender/lesson.js` | El panel de la lección (en el lugar de la línea de tiempo), el cursor, la narración y los dos modos. |

**Watch.** Cada paso mueve el cursor a los controles reales de la UI (menús, *Adjust Last Operation*, Outliner, pestañas y paneles de modificadores, modo, selección) y ejecuta los comandos en el motor. Después de cada paso compara el motor con la referencia; si difieren, vuelve a cargar el estado de referencia y lo avisa en la consola. Si un control no aparece en la UI, el paso se hace igual y queda en `lesson.misses`.

**Your turn.** El alumno trabaja en la UI con el motor vivo. El paso se da por hecho cuando el documento coincide con la referencia (objetos, transformaciones, selección, modo, jaula y modificadores). Hay reglas propias para los pasos que no cambian el documento: navegar (girar más de 20°, acercar o desplazar la vista), vistas y encuadres (eventos de la UI), edición proporcional, pestañas de propiedades y nombres. Un paso de menú seguido de un ajuste en *Adjust Last Operation* se acepta en cuanto se ejecuta el operador, y el ajuste se comprueba en el paso siguiente. El panel de la lección muestra la ruta del menú y el atajo de cada paso; *Hint* añade la pista grabada y señala el menú, y *Show me* hace el paso (cuenta como ayuda en el mapa del curso).

**Pasos guiados.** Forma no tiene Loop Cut ni Knife interactivos, así que esos pasos se completan con *Show me*. Las lecciones de los niveles 1 a 3 que entran en Sculpt Mode lo muestran en el selector de modo (con una nota en el visor) y el motor sigue en Object Mode, porque sus referencias se grabaron así. Fuera de esas lecciones, Sculpt Mode es real.

El progreso se guarda con las mismas funciones que el reproductor de siempre (`learn/src/progress.js`), así que el mapa del curso marca igual las lecciones hechas en cualquiera de las dos UI, y la lección se abre donde se dejó. El documento de la lección no se guarda en la biblioteca de Forma.

## Diferencias del motor

El motor (`learn/src/forma`) se desarrolla en FlashCraft, así que estas diferencias se resuelven en la capa del curso y quedan anotadas aquí para el equipo de Forma.

| Diferencia | Efecto | Cómo lo resuelve el curso |
|---|---|---|
| `object.duplicate_move` lee el desplazamiento de `value`; `TRANSFORM_OT_translate.value` está declarado pero oculto y no se usa. | El *Adjust Last Operation* de Duplicate Objects no mostraba campos de Move y los valores grabados no movían la copia. | `PARAM_ALIASES` en `steps.js`. La UI muestra `value` como *Move* en ese panel. |
| `mesh.extrude_region_move` ignora `orient_type`: el desplazamiento siempre va en el espacio del objeto. | Extruir una cara lateral con orientación Normal subía en Z en vez de salir de la cara. | Igual que la tecla E de la UI: extrusión con desplazamiento cero y luego `forma.modal_transform` con `orient_type: 'NORMAL'`. |
| `object.modifier_move_to_index` y `object.modifier_copy` buscan el modificador solo por nombre; otros comandos aceptan nombre o tipo. | *Move to First* no hacía nada si se pasaba el tipo. | El curso y el panel de propiedades pasan el nombre. |
| Sculpt Mode básico, sin Snake Hook, Pose, Elastic Grab ni Multiresolution. | Faltan pinceles y modificadores del nivel 4. | El nivel 4 sigue pregrabado. Si una lección de los niveles 1 a 3 entra en Sculpt Mode, el modo se muestra en la UI y el motor sigue en Object Mode. |
| Boolean exacto deja dos vértices colineales de más en el corte. | En `boolean-birdhouse` la malla evaluada difiere ~13 mm en esos vértices; la forma es la misma. | Tolerancia propia para esa lección en la prueba. |
| Knife: Blender redondea los clics a píxeles enteros; Forma corta en el punto exacto si `view.regionHeight` es 0. | Los cortes quedan ~3 mm desplazados respecto a Blender. | La prueba admite 4 mm después de un corte con Knife. |
| `view3d.view_axis` y `view3d.view_all` no son comandos del motor. | Las vistas forman parte de la UI. | El plan devuelve la vista y la UI mueve la cámara. |
| Los modificadores no tienen descriptores (gap C2); `forma-ui` deduce los campos de los valores guardados y omite los de texto. | El panel no mostraba los menús ni los campos de objeto: Boolean (Object, Operation, Solver), Simple Deform (Mode, Axis), Curve (Curve Object, Deform Axis). En *Your turn* no se podían hacer a mano. | `learn/src/forma-blender/modifier-choices.js` añade esos campos con las opciones y etiquetas de Blender 5.3 (`blender-ui.json`). |
| `forma.modal_transform` guarda la cantidad en un `value` genérico. | El *Adjust Last Operation* de una extrusión (E) decía *Value* en vez de *Move*. | La UI lo etiqueta *Move*, *Angle* o *Scale* según el tipo (G, R, S). |
