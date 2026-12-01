# Brechas de operadores de Forma frente a Blender 5.3

La consulta local usó Blender 5.3.0 (compilación `02f0899d78e3`) con `--background --factory-startup`. Se enumeraron los cuatro espacios con `dir(bpy.ops.<grupo>)`, se leyeron los valores de `get_rna_type().properties` y se cruzaron los identificadores con `new FormaEngine().listCommands()`. El inventario cubre edición poligonal, selección, atributos, transformación, organización de objetos y UV para modelado móvil. Se omiten gestos que requieren eventos de puntero, gestión de archivos, complementos, preferencias, pintura, escultura, animación, simulación y render. Se incluyen las operaciones de proyección cuando una cámara o vista explícita puede definir el cálculo.

| Grupo | Operadores en el alcance | Registrados ahora | Faltan |
|---|---:|---:|---:|
| `mesh` | 149 | 149 | 0 |
| `object` | 122 | 122 | 0 |
| `transform` | 22 | 22 | 0 |
| `uv` | 45 | 45 | 0 |

Esta ronda registra los 75 operadores que faltaban en `object`, con etiqueta, modo y valores predeterminados de RNA de Blender 5.3. La fixture `tests/fixtures/forma-object-release-blender.json` cubre los 75 casos. `object.modifier_convert` coincide cuando recibe `particle_paths`; el muestreo automático desde el sistema de partículas queda pendiente y está marcado con `test.todo`.

## Resultado de las prioridades

| Operación | Resultado |
|---|---|
| `mesh.select_random` | Nuevo. Baraja el dominio activo con el generador de Blender y una semilla explícita. Conserva la selección previa al añadir o quitar elementos. |
| `transform.vertex_random` | Nuevo. Reproduce el radio, la dirección esférica y la interpolación hacia la normal según la semilla. |
| `mesh.merge` | Se añadió `COLLAPSE` por componente de aristas. Cada arista aporta su punto medio. Si la fusión produce una cara que ya existe, se conserva el orden de vértices de la cara superviviente. Ya existían `CENTER`, `CURSOR`, `FIRST` y `LAST`. Los dos últimos dependen del orden de selección guardado por Forma. Para `CURSOR` se corrigió la conversión del cursor mundial a coordenadas locales del objeto. |
| `object.origin_set` | Se añadieron `ORIGIN_CENTER_OF_MASS` (superficie) y `ORIGIN_CENTER_OF_VOLUME` (volumen con signo). Ya existían las variantes de geometría y cursor. |
| Selección de bucle, anillo, conectados, más/menos, similares y enésimos | Ya existían los operadores. Se corrigió la persistencia del resultado de selección al ejecutar el comando desde Forma. |
| `mesh.remove_doubles` | Se corrigió la elección del vértice superviviente mediante el árbol k-d de Blender. Se verificaron las cuatro combinaciones de centroide y uso de vértices sin seleccionar. La opción de marcas de arista ya estaba registrada. |
| Crear arista/cara, separar selección, rasgar, suavizar vértices, recalcular e invertir normales, cortar bucle con deslizamiento | Identificadores ya registrados. Forma recibe explícitamente la arista de corte o el lado del desgarro. |
| Sombreado de objeto y proyecciones UV cúbica, cilíndrica y esférica | Identificadores ya registrados. |
| `mesh.knife_project` | Los contornos cerrados recortan la superficie y se conectan al borde de cada cara. Las referencias cubren el corte visible, el corte a través de superficies ocultas por otras y la selección resultante. |

Las cinco referencias de operadores se regeneran con el siguiente comando desde la raíz. Las pruebas comparan exactamente índices, ciclos, conjuntos de selección y las coordenadas de fusión de estos casos. Para desplazamientos aleatorios y centros de masa admiten un error relativo a la escala de los operandos de hasta 2⁻²³, la precisión de float32. Los casos de Knife Project están en la referencia de topología.

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/forma-operator-gaps-blender.py
```

La auditoría base cubrió 64 operadores `mesh`, 14 `transform` y 10 `uv` en 88 fixtures: 27 coincidieron en los campos observables y 61 quedaron como TODO. La primera ronda trasladó 33 fixtures de topología desde la referencia compartida y añadió `mesh.wireframe`. La referencia compartida quedó con 55 casos y la primera fixture de topología con 34.

#### Ronda de topología

La primera fixture de topología ejercitó 34 operadores con un contexto Blender 5.3 válido y estado `FINISHED`: 19 pasaron con orden exacto, 10 quedaron como TODO y 5 operadores de orden no determinista se compararon por topología y coordenadas. `mesh.offset_edge_loops` también coincidía en topología y coordenadas y conservaba un TODO para el orden BMesh. Los snapshots de edición leen BMesh antes de salir del modo edición. La doble regeneración confirmó que `extrude_region`, `extrude_context`, `extrude_context_move`, `extrude_repeat` y `solidify` cambian el sentido de algunos pares de extremos de arista; la fixture los canonicaliza y ahora queda byte idéntica. Para `mesh.rip_move`, la referencia registra la operación geométrica explícita `mesh.rip_edge` seguida de `transform.translate`; el suboperador modal `MESH_OT_rip` no acepta eventos sintéticos en background. La tolerancia común es `2⁻²¹ × max(1, |valor Blender|)`: al reducirla a `2⁻²²`, falla `mesh.circularize`, Forma `1.0000000000000002` frente a Blender `1.000000358`, diferencia `3.58e-7` (límite `2.38418664e-7`). Para `mesh.rip_move`, `mesh.rip_edge`, `mesh.rip_edge_move`, `mesh.primitive_monkey_add` y `mesh.wireframe`, las comparaciones exactas pasan con `2⁻²⁴`; con `2⁻²⁵` falla `mesh.wireframe` en el primer vértice: Forma `-0.9971421162307448` frente a Blender `-0.997142076`, diferencia `4.02307448e-8` (límite `2.98023224e-8`).

Al incorporar las intersecciones, la referencia llegó a 75 casos, incluidos 34 de intersección Exact en modo edición. En 33 de esas intersecciones coinciden las coordenadas, la conectividad, la orientación de las caras y la selección, incluidos 4 que también coinciden por índice. El caso restante divide las caras y conserva la arista de corte, pero usa otras diagonales para conectarla al borde. Blender produjo la misma referencia byte por byte en dos regeneraciones.

La malla de Suzanne se extrajo de `bpy.ops.mesh.primitive_monkey_add` y vive en `learn/src/primitives-monkey-data.js`. Los tres comandos de rip ahora separan ambos extremos de la arista, actualizan las caras incidentes y conservan la selección de Blender. `mesh.wireframe` calcula los offsets de esquina usando las normales de la malla completa y emite sus aristas y caras en orden BMesh.

`mesh.primitive_quad_sphere_add` divide cada cara del cubo en `segments × segments` cuadriláteros y proyecta los vértices al radio pedido. Con cuatro segmentos salen 98 vértices y 96 caras. Las cinco pruebas exigen el orden exacto de la topología y comprueban `EVEN_AREA`, `EVEN_ANGLE` y las UV. La tolerancia de la prueba es 2⁻²³, relativa a la escala de la geometría para las posiciones. En la medición pasó 2⁻³¹ y falló 2⁻³² debido al redondeo a nueve decimales del archivo JSON.

`mesh.knife_project` recorta contornos cerrados en caras planas y crea dos aristas para conectar un contorno interior con el borde. Con `cut_through` desactivado corta la superficie visible y con la opción activada también corta las superficies detrás. Selecciona las caras dentro del contorno junto con sus vértices y aristas. Los ocho casos comprueban la conectividad, la orientación, la selección y las coordenadas hasta una permutación de índices. El corte visible del cubo da 14 vértices y 10 caras. La referencia registra las matrices de vista y proyección, el tamaño de la región y los planos de recorte de la vista en perspectiva que Blender usa al iniciar en segundo plano, y añade una vista ortográfica. Forma reproduce la cadena de Blender en float32: proyecta el contorno a píxeles con `ED_view3d_project_float_v2_m4`, ajusta cada clic a la malla con el rayo de `ED_view3d_win_to_segment` y `isect_ray_tri_watertight_v3`, corta los bordes con `isect_ray_plane_v3` y sitúa los puntos interiores con `isect_ray_tri_epsilon_v3`. En vista ortográfica recorta el rayo al radio de la malla más 10, como Knife. Las coordenadas pasan con una distancia euclidiana de 2⁻²³ multiplicada por `max(1, |coordenadas de entrada|)` y una falla con 2⁻²⁴. Seis de los ocho casos coinciden exactamente.

Estos comandos regeneran y comprueban la referencia de topología.

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/mesh-topology-operators-blender.py
node --test tests/mesh-topology-operators.test.mjs
```

#### Bucles y extrusión manifold

La referencia contiene 111 casos. Los 35 casos de Offset Edge Loops, Subdivide Edge Ring, Relax Edge Loops y Space Edge Loops coinciden en orden de vértices, aristas orientadas, caras y selección. Offset Edge Loops comprueba bucles cerrados y abiertos y los remates de extremos. Subdivide Edge Ring cubre `LINEAR`, `PATH`, `SURFACE`, cuatro cantidades de cortes, tres valores de suavidad y los seis perfiles. Relax y Space cubren interpolación cúbica y lineal en bucles cerrados y cadenas abiertas, además de iteraciones, espaciado regular, influencia y bloqueo por eje.

Extrude Manifold coincide por índice en cuatro casos. El desplazamiento axial del cubo ya da los 16 vértices, 28 aristas y 16 caras de Blender. En las dos direcciones axiales se verifican los índices de vértice, sus coordenadas, su selección y la conectividad de las aristas soldadas. Quedan pendientes la orientación de una cara, la selección de aristas y el orden posterior a la soldadura en el caso base, y el reparto de caras coplanares con el desplazamiento axial inverso. En una prueba exploratoria con dos caras adyacentes, Blender cambió el orden y llegó a elegir otras divisiones entre ejecuciones.

Las tolerancias de posición se multiplican por el máximo entre 1, la mayor coordenada absoluta de entrada y la coordenada Blender comparada. La variable `FORMA_EDGE_LOOP_FLOAT32_TOLERANCE` permite repetir la medición.

| Operador | Tolerancia que pasa | Tolerancia que falla | Mayor diferencia normalizada |
| --- | ---: | ---: | ---: |
| `mesh.offset_edge_loops` | 0 | — | 0 |
| `mesh.relax_edge_loops` | 2⁻²² | 2⁻²³ | 1.1934 × 10⁻⁷ |
| `mesh.space_edge_loops_evenly` | 2⁻²² | 2⁻²³ | 2.3832 × 10⁻⁷ |
| `mesh.subdivide_edgering` | 2⁻²¹ | 2⁻²² | 2.3890 × 10⁻⁷ |
| `mesh.extrude_manifold` | 0 en coordenadas | — | 0 |

Dos regeneraciones con Blender 5.3.0 produjeron el mismo JSON byte por byte. Las entradas de quad sphere y Knife Project coinciden con las de la referencia anterior.

La ronda actual registró los 64 operadores `mesh`, 14 `transform` y 10 `uv` solicitados. Las 88 fixtures cubren cada identificador: 52 coinciden en los campos observables y 36 quedan como TODO con la etapa pendiente en la columna Estado. Los 29 casos de selección, transform y UV se comparan en `tests/transform-select-uv-operators.test.mjs`: 26 pasan y 3 conservan TODO. La tolerancia de coordenadas es `2⁻²⁵ × max(1, |valor Blender|)`; al bajarla a `2⁻²⁶`, falla `transform.push_pull`: Forma `-0.9278312163512967` frente a Blender `-0.927831233`, diferencia `1.66487033e-8` (límite `1.49011612e-8`).

La fixture de esta ronda se regenera desde la raíz con:

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/mesh-transform-uv-blender.py
```

La fixture dedicada de transformación, selección y UV se regenera con:

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tests/fixtures/transform-select-uv-operators-blender.py
```

## Inventario y parámetros

«Registrado» indica coincidencia de identificador. La paridad comprobada en esta auditoría corresponde a los casos del apartado anterior. Los valores proceden de RNA, incluidos los arreglos y suboperadores de macros. Un objeto vacío indica que RNA no declara parámetros. Una cadena vacía en un enum dinámico conserva el resultado de la consulta sin contexto.

### mesh

| Operador | Estado | Parámetros predeterminados de Blender |
|---|---|---|
| `mesh.attribute_set` | Registrado · paridad comprobada | `{"value_float":0.0,"value_float_vector_2d":[0.0,0.0],"value_float_vector_3d":[0.0,0.0,0.0],"value_float_vector_4d":[0.0,0.0,0.0,0.0],"value_int":0,"value_int_vector_2d":[0,0],"value_color":[1.0,1.0,1.0,1.0],"value_bool":false}` |
| `mesh.average_normals` | Registrado | `{"average_type":"CUSTOM_NORMAL","weight":50,"threshold":0.009999999776482582}` |
| `mesh.beautify_fill` | Registrado | `{"angle_limit":3.1415927410125732}` |
| `mesh.bevel` | Registrado | `{"offset_type":"OFFSET","offset":0.0,"profile_type":"SUPERELLIPSE","offset_pct":0.0,"segments":1,"profile":0.5,"affect":"EDGES","clamp_overlap":false,"loop_slide":true,"mark_seam":false,"mark_sharp":false,"material":-1,"harden_normals":false,"face_strength_mode":"NONE","miter_outer":"SHARP","miter_inner":"SHARP","spread":0.10000000149011612,"vmesh_method":"ADJ","release_confirm":false}` |
| `mesh.bisect` | Registrado | `{"plane_co":[0.0,0.0,0.0],"plane_no":[0.0,0.0,0.0],"use_fill":false,"clear_inner":false,"clear_outer":false,"threshold":9.999999747378752e-05,"xstart":0,"xend":0,"ystart":0,"yend":0,"flip":false,"cursor":5}` |
| `mesh.blend_from_shape` | Registrado | `{"shape":"","blend":1.0,"add":true}` |
| `mesh.bridge_edge_loops` | Registrado | `{"type":"SINGLE","use_merge":false,"merge_factor":0.5,"twist_offset":0,"number_cuts":0,"interpolation":"PATH","smoothness":1.0,"profile_shape_factor":0.0,"profile_shape":"SMOOTH"}` |
| `mesh.circularize` | Registrado · paridad comprobada | `{"factor":1.0,"fit_method":"LEAST_SQUARE","angle":0.0,"use_custom_radius":false,"custom_radius":1.0,"regular":true,"flatten":1.0,"lock":[false,false,false]}` |
| `mesh.colors_reverse` | Registrado · paridad comprobada | `{}` |
| `mesh.colors_rotate` | Registrado · paridad comprobada | `{"use_ccw":false}` |
| `mesh.convex_hull` | Registrado | `{"delete_unused":true,"use_existing_faces":true,"make_holes":false,"join_triangles":true,"face_threshold":0.6981316804885864,"shape_threshold":0.6981316804885864,"topology_influence":0.0,"uvs":false,"vcols":false,"seam":false,"sharp":false,"materials":false,"deselect_joined":false}` |
| `mesh.curve_edge_loops_between_selected` | Registrado · paridad comprobada | `{"factor":1.0,"clamp_elevation":"NONE","extend_loop":false,"regular":true,"lock":[false,false,false],"interpolation":"CUBIC"}` |
| `mesh.customdata_custom_splitnormals_add` | Registrado · paridad comprobada | `{}` |
| `mesh.customdata_custom_splitnormals_clear` | Registrado | `{}` |
| `mesh.customdata_skin_add` | Registrado · paridad comprobada | `{}` |
| `mesh.customdata_skin_clear` | Registrado · paridad comprobada | `{}` |
| `mesh.decimate` | Registrado · pendiente: orden de aristas y caras que deja cada colapso BMesh | `{"ratio":1.0,"use_vertex_group":false,"vertex_group_factor":1.0,"invert_vertex_group":false,"use_symmetry":false,"symmetry_axis":"Y"}` |
| `mesh.delete` | Registrado | `{"type":"VERT"}` |
| `mesh.delete_edgeloop` | Registrado · paridad comprobada | `{"use_face_split":true}` |
| `mesh.delete_loose` | Registrado | `{"use_verts":true,"use_edges":true,"use_faces":false}` |
| `mesh.dissolve_degenerate` | Registrado | `{"threshold":9.999999747378752e-05}` |
| `mesh.dissolve_edges` | Registrado | `{"use_verts":true,"angle_threshold":3.1415927410125732,"use_face_split":false,"use_preserve_quads":true}` |
| `mesh.dissolve_faces` | Registrado | `{"use_verts":false}` |
| `mesh.dissolve_limited` | Registrado | `{"angle_limit":0.0872664600610733,"use_dissolve_boundaries":false,"delimit":["NORMAL"]}` |
| `mesh.dissolve_mode` | Registrado · paridad comprobada | `{"use_verts":false,"angle_threshold":3.1415927410125732,"use_preserve_quads":true,"use_face_split":false,"use_boundary_tear":false}` |
| `mesh.dissolve_verts` | Registrado | `{"use_face_split":false,"use_boundary_tear":false}` |
| `mesh.duplicate` | Registrado | `{"mode":1}` |
| `mesh.duplicate_move` | Registrado · paridad comprobada | `{"MESH_OT_duplicate":{"mode":1},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.edge_collapse` | Registrado | `{}` |
| `mesh.edge_face_add` | Registrado | `{}` |
| `mesh.edge_rotate` | Registrado | `{"use_ccw":false}` |
| `mesh.edge_split` | Registrado | `{"type":"EDGE"}` |
| `mesh.edges_select_sharp` | Registrado · paridad comprobada | `{"sharpness":0.5235987901687622}` |
| `mesh.extrude_context` | Registrado · pendiente: orden BMesh de aristas y caras del cascarón extruido | `{"use_normal_flip":false,"use_dissolve_ortho_edges":false,"mirror":false}` |
| `mesh.extrude_context_move` | Registrado · pendiente: orden BMesh de aristas y caras después del macro de traslación | `{"MESH_OT_extrude_context":{"use_normal_flip":false,"use_dissolve_ortho_edges":false,"mirror":false},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.extrude_edges_indiv` | Registrado · paridad comprobada | `{"use_normal_flip":false,"mirror":false}` |
| `mesh.extrude_edges_move` | Registrado | `{"MESH_OT_extrude_edges_indiv":{"use_normal_flip":false,"mirror":false},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.extrude_faces_indiv` | Registrado · paridad comprobada | `{"mirror":false}` |
| `mesh.extrude_faces_move` | Registrado | `{"MESH_OT_extrude_faces_indiv":{"mirror":false},"TRANSFORM_OT_shrink_fatten":{"value":0.0,"use_even_offset":false,"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"release_confirm":false,"use_accurate":false}}` |
| `mesh.extrude_manifold` | Registrado · 4 casos exactos · pendientes tras la soldadura axial | `{"MESH_OT_extrude_region":{"use_normal_flip":false,"use_dissolve_ortho_edges":false,"mirror":false},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.extrude_region` | Registrado · pendiente: orden BMesh de aristas y caras del cascarón extruido | `{"use_normal_flip":false,"use_dissolve_ortho_edges":false,"mirror":false}` |
| `mesh.extrude_region_move` | Registrado | `{"MESH_OT_extrude_region":{"use_normal_flip":false,"use_dissolve_ortho_edges":false,"mirror":false},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.extrude_region_shrink_fatten` | Registrado | `{"MESH_OT_extrude_region":{"use_normal_flip":false,"use_dissolve_ortho_edges":false,"mirror":false},"TRANSFORM_OT_shrink_fatten":{"value":0.0,"use_even_offset":false,"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"release_confirm":false,"use_accurate":false}}` |
| `mesh.extrude_repeat` | Registrado · pendiente: orden BMesh de aristas y caras entre repeticiones | `{"steps":10,"offset":[0.0,0.0,0.0],"scale_offset":1.0}` |
| `mesh.extrude_vertices_move` | Registrado | `{"MESH_OT_extrude_verts_indiv":{"mirror":false},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.extrude_verts_indiv` | Registrado · paridad comprobada | `{"mirror":false}` |
| `mesh.face_make_planar` | Registrado | `{"factor":1.0,"repeat":1}` |
| `mesh.face_split_by_edges` | Registrado · paridad comprobada | `{}` |
| `mesh.faces_select_linked_flat` | Registrado · paridad comprobada | `{"sharpness":0.01745329238474369}` |
| `mesh.faces_shade_flat` | Registrado | `{}` |
| `mesh.faces_shade_smooth` | Registrado | `{}` |
| `mesh.fill` | Registrado | `{"use_beauty":true}` |
| `mesh.fill_grid` | Registrado | `{"span":1,"offset":0,"use_interp_simple":false}` |
| `mesh.fill_holes` | Registrado | `{"sides":4}` |
| `mesh.flatten` | Registrado · paridad comprobada | `{"factor":1.0,"method":"BEST_FIT","lock":[false,false,false]}` |
| `mesh.flip_normals` | Registrado | `{"only_clnors":false}` |
| `mesh.flip_quad_tessellation` | Registrado · paridad exacta con Blender 5.3 comprobada | `{}` |
| `mesh.hide` | Registrado · paridad comprobada | `{"unselected":false}` |
| `mesh.inset` | Registrado | `{"use_boundary":true,"use_even_offset":true,"use_relative_offset":false,"use_edge_rail":false,"thickness":0.0,"depth":0.0,"use_outset":false,"use_select_inset":false,"use_individual":false,"use_interpolate":true,"release_confirm":false}` |
| `mesh.intersect` | Registrado · topología y selección comprobadas para ambos modos y las tres separaciones en cruces coplanares y transversales · pendientes el orden BMesh y las diagonales que conectan un corte interior al borde de la cara | `{"mode":"SELECT_UNSELECT","separate_mode":"CUT","threshold":9.999999974752427e-07,"solver":"EXACT"}` |
| `mesh.intersect_boolean` | Registrado · topología y selección comprobadas para las tres operaciones Exact con las variantes de `use_self` y `use_swap` · pendientes el orden de creación de elementos BMesh y el vértice inicial de algunos bucles de cara | `{"operation":"DIFFERENCE","use_swap":false,"use_self":false,"threshold":9.999999974752427e-07,"solver":"EXACT"}` |
| `mesh.knife_project` | Registrado · conectividad y selección comprobadas para contornos cerrados con ambas variantes de `cut_through` | `{"cut_through":false}` |
| `mesh.knife_tool` | Registrado | `{"use_occlude_geometry":true,"only_selected":false,"xray":true,"visible_measurements":"NONE","angle_snapping":"NONE","angle_snapping_increment":0.5235987901687622,"wait_for_input":true}` |
| `mesh.loop_to_region` | Registrado | `{"select_bigger":false}` |
| `mesh.loopcut` | Registrado · paridad comprobada | `{"number_cuts":1,"smoothness":0.0,"falloff":"INVERSE_SQUARE","object_index":-1,"edge_index":-1,"mesh_select_mode_init":[false,false,false]}` |
| `mesh.loopcut_slide` | Registrado | `{"MESH_OT_loopcut":{"number_cuts":1,"smoothness":0.0,"falloff":"INVERSE_SQUARE","object_index":-1,"edge_index":-1,"mesh_select_mode_init":[false,false,false]},"TRANSFORM_OT_edge_slide":{"value":0.0,"single_side":false,"use_even":false,"flipped":false,"use_clamp":true,"mirror":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"correct_uv":true,"release_confirm":false,"use_accurate":false}}` |
| `mesh.mark_seam` | Registrado | `{"clear":false}` |
| `mesh.mark_sharp` | Registrado | `{"clear":false,"use_verts":false}` |
| `mesh.merge` | Ampliado | `{"type":"CENTER","uvs":false}` |
| `mesh.merge_normals` | Registrado · paridad comprobada | `{}` |
| `mesh.mod_weighted_strength` | Registrado · paridad comprobada | `{"set":false,"face_strength":"MEDIUM"}` |
| `mesh.normals_make_consistent` | Registrado | `{"inside":false}` |
| `mesh.offset_edge_loops` | Registrado · 5 casos exactos | `{"use_cap_endpoint":false}` |
| `mesh.offset_edge_loops_slide` | Registrado | `{"MESH_OT_offset_edge_loops":{"use_cap_endpoint":false},"TRANSFORM_OT_edge_slide":{"value":0.0,"single_side":false,"use_even":false,"flipped":false,"use_clamp":true,"mirror":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"correct_uv":true,"release_confirm":false,"use_accurate":false}}` |
| `mesh.poke` | Registrado | `{"offset":0.0,"use_relative_offset":false,"center_mode":"MEDIAN_WEIGHTED"}` |
| `mesh.primitive_circle_add` | Registrado | `{"vertices":32,"radius":1.0,"fill_type":"NOTHING","calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_cone_add` | Registrado | `{"vertices":32,"radius1":1.0,"radius2":0.0,"depth":2.0,"end_fill_type":"NGON","calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_cube_add` | Registrado | `{"size":2.0,"calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_cylinder_add` | Registrado | `{"vertices":32,"radius":1.0,"depth":2.0,"end_fill_type":"NGON","calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_grid_add` | Registrado | `{"x_subdivisions":10,"y_subdivisions":10,"size":2.0,"calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_ico_sphere_add` | Registrado | `{"subdivisions":2,"radius":1.0,"calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_monkey_add` | Registrado · paridad comprobada; Suzanne tiene 507 vértices, 1005 aristas y 500 caras | `{"size":2.0,"calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_plane_add` | Registrado | `{"size":2.0,"calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_quad_sphere_add` | Registrado · orden exacto y coordenadas comprobados para `EVEN_AREA` y `EVEN_ANGLE` | `{"segments":4,"method":"EVEN_AREA","radius":1.0,"calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.primitive_torus_add` | Registrado | `{"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"major_segments":48,"minor_segments":12,"mode":"MAJOR_MINOR","major_radius":1.0,"minor_radius":0.25,"abso_major_rad":1.25,"abso_minor_rad":0.75,"generate_uvs":true}` |
| `mesh.primitive_uv_sphere_add` | Registrado | `{"segments":32,"ring_count":16,"radius":1.0,"calc_uvs":true,"enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `mesh.quads_convert_to_tris` | Registrado | `{"quad_method":"BEAUTY","ngon_method":"BEAUTY"}` |
| `mesh.region_to_loop` | Registrado | `{}` |
| `mesh.relax_edge_loops` | Registrado · 9 casos exactos | `{"iterations":1,"even_spacing":true,"interpolation":"CUBIC"}` |
| `mesh.remove_doubles` | Corregido | `{"threshold":9.999999747378752e-05,"use_centroid":true,"use_unselected":false,"use_sharp_edge_from_normals":false}` |
| `mesh.reorder_vertices_spatial` | Registrado · paridad comprobada | `{}` |
| `mesh.reveal` | Registrado · paridad comprobada | `{"select":true}` |
| `mesh.rip` | Registrado | `{"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"release_confirm":false,"use_accurate":false,"use_fill":false}` |
| `mesh.rip_edge` | Registrado · paridad comprobada | `{"location":[0.0,0.0,0.0],"direction":[0.0,0.0,0.0]}` |
| `mesh.rip_edge_move` | Registrado · paridad comprobada | `{"MESH_OT_rip_edge":{"location":[0.0,0.0,0.0],"direction":[0.0,0.0,0.0]},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.rip_move` | Registrado · paridad comprobada | `{"MESH_OT_rip":{"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"release_confirm":false,"use_accurate":false,"use_fill":false},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `mesh.screw` | Registrado · paridad comprobada | `{"steps":9,"turns":1,"center":[0.0,0.0,0.0],"axis":[0.0,0.0,0.0]}` |
| `mesh.select_all` | Registrado | `{"action":"TOGGLE"}` |
| `mesh.select_axis` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"orientation":"LOCAL","sign":"POS","axis":"X","threshold":9.999999747378752e-05}` |
| `mesh.select_boundary_loop_multi` | Registrado · paridad comprobada | `{"extend":true,"delimit_edge_loop":[]}` |
| `mesh.select_by_attribute` | Registrado · paridad comprobada | `{}` |
| `mesh.select_by_pole_count` | Registrado · paridad comprobada | `{"pole_count":4,"type":"NOTEQUAL","extend":false,"exclude_nonmanifold":true}` |
| `mesh.select_edge_loop_multi` | Registrado | `{"delimit_edge_loop":["NGONS","OUTER_CORNERS"]}` |
| `mesh.select_edge_ring_multi` | Registrado | `{"delimit_edge_ring":["NGONS"]}` |
| `mesh.select_face_by_sides` | Registrado | `{"number":4,"type":"EQUAL","extend":true}` |
| `mesh.select_interior_faces` | Registrado | `{}` |
| `mesh.select_less` | Registrado | `{"use_face_step":true}` |
| `mesh.select_linked` | Registrado | `{"delimit":["SEAM"]}` |
| `mesh.select_loose` | Registrado | `{"extend":false}` |
| `mesh.select_mirror` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"axis":["X"],"extend":false}` |
| `mesh.select_mode` | Registrado | `{"use_extend":false,"use_expand":false,"type":"VERT","action":"TOGGLE"}` |
| `mesh.select_more` | Registrado | `{"use_face_step":true}` |
| `mesh.select_next_item` | Registrado · paridad exacta con Blender 5.3 comprobada | `{}` |
| `mesh.select_non_manifold` | Registrado | `{"extend":true,"use_wire":true,"use_boundary":true,"use_multi_face":true,"use_non_contiguous":true,"use_verts":true}` |
| `mesh.select_nth` | Registrado | `{"skip":1,"nth":1,"offset":0}` |
| `mesh.select_prev_item` | Registrado · paridad exacta con Blender 5.3 comprobada | `{}` |
| `mesh.select_random` | Nuevo | `{"ratio":0.5,"seed":0,"action":"SELECT"}` |
| `mesh.select_similar` | Registrado | `{"type":"VERT_NORMAL","compare":"EQUAL","threshold":0.0}` |
| `mesh.select_similar_region` | Registrado · TODO: comparación de regiones por topología y geometría | `{}` |
| `mesh.select_ungrouped` | Registrado · paridad comprobada | `{"extend":false}` |
| `mesh.separate` | Registrado | `{"type":"SELECTED"}` |
| `mesh.set_normals_from_faces` | Registrado | `{"keep_sharp":false}` |
| `mesh.set_sharpness_by_angle` | Registrado · paridad comprobada | `{"angle":0.5235987901687622,"extend":false}` |
| `mesh.shape_propagate_to_all` | Registrado | `{}` |
| `mesh.shortest_path_select` | Registrado | `{"edge_mode":"SELECT","use_face_step":false,"use_topology_distance":false,"use_fill":false,"skip":0,"nth":1,"offset":0}` |
| `mesh.smooth_normals` | Registrado · paridad comprobada | `{"factor":0.5}` |
| `mesh.solidify` | Registrado · pendiente: orden BMesh de caras interiores, paredes y aristas del espesor | `{"thickness":0.009999999776482582}` |
| `mesh.sort_elements` | Registrado | `{"type":"VIEW_ZAXIS","elements":["VERT"],"reverse":false,"seed":0}` |
| `mesh.space_edge_loops_evenly` | Registrado · 7 casos exactos | `{"factor":1.0,"interpolation":"CUBIC","lock":[false,false,false]}` |
| `mesh.spin` | Registrado | `{"steps":12,"dupli":false,"angle":1.5707963705062866,"use_auto_merge":true,"use_normal_flip":false,"center":[0.0,0.0,0.0],"axis":[0.0,0.0,0.0]}` |
| `mesh.split` | Registrado | `{}` |
| `mesh.split_normals` | Registrado · paridad exacta con Blender 5.3 comprobada | `{}` |
| `mesh.subdivide` | Registrado | `{"number_cuts":1,"smoothness":0.0,"ngon":true,"quadcorner":"STRAIGHT_CUT","fractal":0.0,"fractal_along_normal":0.0,"seed":0}` |
| `mesh.subdivide_edgering` | Registrado · 14 casos exactos | `{"number_cuts":10,"interpolation":"PATH","smoothness":1.0,"profile_shape_factor":0.0,"profile_shape":"SMOOTH"}` |
| `mesh.symmetrize` | Registrado | `{"direction":"NEGATIVE_X","threshold":9.999999747378752e-05}` |
| `mesh.symmetry_snap` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"direction":"NEGATIVE_X","threshold":0.05000000074505806,"factor":0.5,"use_center":true,"use_topology":false}` |
| `mesh.tris_convert_to_quads` | Registrado | `{"face_threshold":0.6981316804885864,"shape_threshold":0.6981316804885864,"topology_influence":0.0,"uvs":false,"vcols":false,"seam":false,"sharp":false,"materials":false,"deselect_joined":false}` |
| `mesh.unsubdivide` | Registrado | `{"iterations":2}` |
| `mesh.uv_texture_add` | Registrado · paridad comprobada | `{}` |
| `mesh.uv_texture_remove` | Registrado · paridad comprobada | `{}` |
| `mesh.uvs_reverse` | Registrado · paridad comprobada | `{}` |
| `mesh.uvs_rotate` | Registrado · paridad comprobada | `{"use_ccw":false}` |
| `mesh.vert_connect` | Registrado | `{}` |
| `mesh.vert_connect_concave` | Registrado · paridad comprobada | `{}` |
| `mesh.vert_connect_nonplanar` | Registrado · paridad comprobada | `{"angle_limit":0.0872664600610733}` |
| `mesh.vert_connect_path` | Registrado | `{}` |
| `mesh.vertices_smooth` | Registrado | `{"factor":0.0,"repeat":1,"xaxis":true,"yaxis":true,"zaxis":true,"wait_for_input":true}` |
| `mesh.vertices_smooth_laplacian` | Registrado | `{"repeat":1,"lambda_factor":1.0,"lambda_border":4.999999873689376e-05,"use_x":true,"use_y":true,"use_z":true,"preserve_volume":true}` |
| `mesh.wireframe` | Registrado · paridad comprobada | `{"use_boundary":true,"use_even_offset":true,"use_relative_offset":false,"use_replace":true,"thickness":0.009999999776482582,"offset":0.009999999776482582,"use_crease":false,"crease_weight":0.009999999776482582}` |

### object

| Operador | Estado | Parámetros predeterminados de Blender |
|---|---|---|
| `object.add` | Registrado | `{"radius":1.0,"type":"EMPTY","enter_editmode":false,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `object.align` | Registrado | `{"bb_quality":true,"align_mode":"OPT_2","relative_to":"OPT_4","align_axis":[]}` |
| `object.collection_add` | Registrado | `{}` |
| `object.collection_instance_add` | Registrado | `{"name":"Collection","collection":"","align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0],"session_uid":0,"drop_x":0,"drop_y":0}` |
| `object.collection_link` | Registrado | `{"collection":""}` |
| `object.collection_objects_select` | Registrado | `{}` |
| `object.collection_remove` | Registrado | `{}` |
| `object.collection_unlink` | Registrado | `{}` |
| `object.convert` | Registrado | `{"target":"MESH","keep_original":false,"merge_customdata":true,"thickness":5,"faces":true,"offset":0.009999999776482582}` |
| `object.correctivesmooth_bind` | Registrado | `{"modifier":""}` |
| `object.data_transfer` | Registrado | `{"use_reverse_transfer":false,"use_freeze":false,"data_type":"VGROUP_WEIGHTS","use_create":true,"vert_mapping":"NEAREST","edge_mapping":"NEAREST","loop_mapping":"NEAREST_POLYNOR","poly_mapping":"NEAREST","use_auto_transform":false,"use_object_transform":true,"use_max_distance":false,"max_distance":1.0,"ray_radius":0.0,"islands_precision":0.10000000149011612,"layers_select_src":"ACTIVE","layers_select_dst":"ACTIVE","mix_mode":"REPLACE","mix_factor":1.0}` |
| `object.datalayout_transfer` | Registrado | `{"modifier":"","data_type":"","use_delete":false,"layers_select_src":"ACTIVE","layers_select_dst":"ACTIVE"}` |
| `object.delete` | Registrado | `{"use_global":false,"confirm":true}` |
| `object.duplicate` | Registrado | `{"linked":false,"mode":"TRANSLATION"}` |
| `object.duplicate_move` | Registrado | `{"OBJECT_OT_duplicate":{"linked":false,"mode":"TRANSLATION"},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `object.duplicate_move_linked` | Registrado | `{"OBJECT_OT_duplicate":{"linked":false,"mode":"TRANSLATION"},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `object.duplicates_make_real` | Registrado | `{"use_base_parent":false,"use_hierarchy":false}` |
| `object.editmode_toggle` | Registrado | `{}` |
| `object.empty_add` | Registrado | `{"type":"PLAIN_AXES","radius":1.0,"align":"WORLD","location":[0.0,0.0,0.0],"rotation":[0.0,0.0,0.0],"scale":[0.0,0.0,0.0]}` |
| `object.hide_collection` | Registrado | `{"collection_index":-1,"toggle":false,"extend":false}` |
| `object.hide_view_clear` | Registrado | `{"select":true}` |
| `object.hide_view_set` | Registrado | `{"unselected":false}` |
| `object.join` | Registrado | `{}` |
| `object.join_shapes` | Registrado | `{"use_mirror":false}` |
| `object.join_uvs` | Registrado | `{}` |
| `object.laplaciandeform_bind` | Registrado | `{"modifier":""}` |
| `object.link_to_collection` | Registrado | `{"collection_uid":-1,"is_new":false,"new_collection_name":""}` |
| `object.location_clear` | Registrado | `{"clear_delta":false}` |
| `object.make_links_data` | Registrado | `{"type":"OBDATA"}` |
| `object.make_single_user` | Registrado | `{"type":"SELECTED_OBJECTS","object":false,"obdata":false,"material":false,"animation":false,"obdata_animation":false}` |
| `object.material_slot_add` | Registrado | `{}` |
| `object.material_slot_assign` | Registrado | `{}` |
| `object.material_slot_copy` | Registrado | `{}` |
| `object.material_slot_deselect` | Registrado | `{}` |
| `object.material_slot_move` | Registrado | `{"direction":"UP"}` |
| `object.material_slot_remove` | Registrado | `{}` |
| `object.material_slot_remove_all` | Registrado | `{}` |
| `object.material_slot_remove_unused` | Registrado | `{}` |
| `object.material_slot_select` | Registrado | `{}` |
| `object.meshdeform_bind` | Registrado | `{"modifier":""}` |
| `object.mode_set` | Registrado | `{"mode":"OBJECT","toggle":false}` |
| `object.mode_set_with_submode` | Registrado | `{"mode":"OBJECT","toggle":false,"mesh_select_mode":[]}` |
| `object.modifier_add` | Registrado | `{"type":"SUBSURF","use_selected_objects":false}` |
| `object.modifier_apply` | Registrado | `{"modifier":"","report":false,"merge_customdata":true,"single_user":false,"all_keyframes":false,"use_selected_objects":false}` |
| `object.modifier_apply_as_shapekey` | Registrado | `{"keep_modifier":false,"modifier":"","report":false,"use_selected_objects":false}` |
| `object.modifier_convert` | Registrado; TODO: evaluación y muestreo automático de trayectorias de partículas | `{"modifier":""}` |
| `object.modifier_copy` | Registrado | `{"modifier":"","use_selected_objects":false}` |
| `object.modifier_copy_to_selected` | Registrado | `{"modifier":""}` |
| `object.modifier_move_down` | Registrado | `{"modifier":""}` |
| `object.modifier_move_to_index` | Registrado | `{"modifier":"","index":0,"use_selected_objects":false}` |
| `object.modifier_move_up` | Registrado | `{"modifier":""}` |
| `object.modifier_remove` | Registrado | `{"modifier":"","report":false,"use_selected_objects":false}` |
| `object.modifier_set_active` | Registrado | `{"modifier":""}` |
| `object.modifiers_clear` | Registrado | `{}` |
| `object.modifiers_copy_to_selected` | Registrado | `{}` |
| `object.move_to_collection` | Registrado | `{"collection_uid":-1,"is_new":false,"new_collection_name":""}` |
| `object.origin_clear` | Registrado | `{}` |
| `object.origin_set` | Ampliado | `{"type":"GEOMETRY_ORIGIN","center":"MEDIAN"}` |
| `object.parent_clear` | Registrado | `{"type":"CLEAR"}` |
| `object.parent_inverse_apply` | Registrado | `{}` |
| `object.parent_no_inverse_set` | Registrado | `{"keep_transform":false}` |
| `object.parent_set` | Registrado | `{"type":"OBJECT","xmirror":false,"keep_transform":false}` |
| `object.randomize_transform` | Registrado | `{"random_seed":0,"use_delta":false,"use_loc":true,"loc":[0.0,0.0,0.0],"use_rot":true,"rot":[0.0,0.0,0.0],"use_scale":true,"scale_even":false,"scale":[1.0,1.0,1.0]}` |
| `object.rotation_clear` | Registrado | `{"clear_delta":false}` |
| `object.scale_clear` | Registrado | `{"clear_delta":false}` |
| `object.select_all` | Registrado | `{"action":"TOGGLE"}` |
| `object.select_by_type` | Registrado | `{"extend":false,"type":"MESH"}` |
| `object.select_grouped` | Registrado | `{"extend":false,"type":"CHILDREN_RECURSIVE"}` |
| `object.select_hierarchy` | Registrado | `{"direction":"PARENT","extend":false}` |
| `object.select_less` | Registrado | `{}` |
| `object.select_linked` | Registrado | `{"extend":false,"type":"OBDATA"}` |
| `object.select_mirror` | Registrado | `{"extend":false}` |
| `object.select_more` | Registrado | `{}` |
| `object.select_pattern` | Registrado | `{"pattern":"*","case_sensitive":false,"extend":true}` |
| `object.select_random` | Registrado | `{"ratio":0.5,"seed":0,"action":"SELECT"}` |
| `object.select_same_collection` | Registrado | `{"collection":""}` |
| `object.shade_auto_smooth` | Registrado | `{"use_auto_smooth":true,"angle":0.5235987901687622}` |
| `object.shade_flat` | Registrado | `{"keep_sharp_edges":true}` |
| `object.shade_smooth` | Registrado | `{"keep_sharp_edges":true}` |
| `object.shade_smooth_by_angle` | Registrado | `{"angle":0.5235987901687622,"keep_sharp_edges":true}` |
| `object.shape_key_add` | Registrado | `{"from_mix":true}` |
| `object.shape_key_apply_to_basis` | Registrado | `{}` |
| `object.shape_key_clear` | Registrado | `{}` |
| `object.shape_key_copy` | Registrado | `{}` |
| `object.shape_key_lock` | Registrado | `{"action":"LOCK"}` |
| `object.shape_key_make_basis` | Registrado | `{}` |
| `object.shape_key_mirror` | Registrado | `{"use_topology":false}` |
| `object.shape_key_move` | Registrado | `{"type":"TOP"}` |
| `object.shape_key_remove` | Registrado | `{"all":false,"apply_mix":false}` |
| `object.shape_key_retime` | Registrado | `{}` |
| `object.shape_key_transfer` | Registrado | `{"mode":"OFFSET","use_clamp":false}` |
| `object.skin_loose_mark_clear` | Registrado | `{"action":"MARK"}` |
| `object.skin_radii_equalize` | Registrado | `{}` |
| `object.skin_root_mark` | Registrado | `{}` |
| `object.subdivision_set` | Registrado | `{"level":1,"relative":false,"ensure_modifier":true}` |
| `object.surfacedeform_bind` | Registrado | `{"modifier":""}` |
| `object.transform_apply` | Registrado | `{"location":true,"rotation":true,"scale":true,"properties":true,"corrective_flip_normals":true,"isolate_users":false}` |
| `object.vertex_group_add` | Registrado | `{}` |
| `object.vertex_group_assign` | Registrado | `{}` |
| `object.vertex_group_assign_new` | Registrado | `{}` |
| `object.vertex_group_clean` | Registrado | `{"group_select_mode":"","limit":0.0,"keep_single":false}` |
| `object.vertex_group_copy` | Registrado | `{}` |
| `object.vertex_group_copy_to_selected` | Registrado | `{}` |
| `object.vertex_group_deselect` | Registrado | `{}` |
| `object.vertex_group_invert` | Registrado | `{"group_select_mode":"","auto_assign":true,"auto_remove":true}` |
| `object.vertex_group_levels` | Registrado | `{"group_select_mode":"","offset":0.0,"gain":1.0}` |
| `object.vertex_group_limit_total` | Registrado | `{"group_select_mode":"","limit":4}` |
| `object.vertex_group_lock` | Registrado | `{"action":"TOGGLE","mask":"ALL"}` |
| `object.vertex_group_mirror` | Registrado | `{"mirror_weights":true,"flip_group_names":true,"all_groups":false,"use_topology":false}` |
| `object.vertex_group_move` | Registrado | `{"direction":"UP"}` |
| `object.vertex_group_normalize` | Registrado | `{}` |
| `object.vertex_group_normalize_all` | Registrado | `{"group_select_mode":"","lock_active":true}` |
| `object.vertex_group_quantize` | Registrado | `{"group_select_mode":"","steps":4}` |
| `object.vertex_group_remove` | Registrado | `{"all":false,"all_unlocked":false}` |
| `object.vertex_group_remove_from` | Registrado | `{"use_all_groups":false,"use_all_verts":false}` |
| `object.vertex_group_select` | Registrado | `{}` |
| `object.vertex_group_set_active` | Registrado | `{"group":""}` |
| `object.vertex_group_smooth` | Registrado | `{"group_select_mode":"","factor":0.5,"repeat":1,"expand":0.0}` |
| `object.vertex_group_sort` | Registrado | `{"sort_type":"NAME"}` |
| `object.vertex_parent_set` | Registrado | `{}` |
| `object.visual_geometry_to_objects` | Registrado | `{}` |
| `object.visual_transform_apply` | Registrado | `{}` |

### transform

| Operador | Estado | Parámetros predeterminados de Blender |
|---|---|---|
| `transform.bend` | Registrado · TODO: despacho modal y eventos TRANSFORM_OT_bend; Blender 5.3 devuelve PASS_THROUGH en EXEC/INVOKE con VIEW_3D válido y no aplica el valor | `{"value":[0.0],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"gpencil_strokes":false,"center_override":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false}` |
| `transform.create_orientation` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"name":"","use_view":false,"use":false,"overwrite":false}` |
| `transform.delete_orientation` | Registrado · paridad exacta con Blender 5.3 comprobada | `{}` |
| `transform.edge_bevelweight` | Registrado · paridad comprobada | `{"value":0.0,"snap":false,"release_confirm":false,"use_accurate":false}` |
| `transform.edge_crease` | Registrado · paridad comprobada | `{"value":0.0,"snap":false,"release_confirm":false,"use_accurate":false}` |
| `transform.edge_slide` | Registrado | `{"value":0.0,"single_side":false,"use_even":false,"flipped":false,"use_clamp":true,"mirror":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"correct_uv":true,"release_confirm":false,"use_accurate":false}` |
| `transform.mirror` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"gpencil_strokes":false,"center_override":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false}` |
| `transform.push_pull` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"value":0.0,"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"center_override":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false}` |
| `transform.resize` | Registrado | `{"value":[1.0,1.0,1.0],"mouse_dir_constraint":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"gpencil_strokes":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"center_override":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false}` |
| `transform.rotate` | Registrado | `{"value":0.0,"orient_axis":"Z","orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"gpencil_strokes":false,"center_override":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false}` |
| `transform.rotate_normal` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"value":0.0,"orient_axis":"Z","orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"release_confirm":false,"use_accurate":false}` |
| `transform.select_orientation` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"orientation":"GLOBAL"}` |
| `transform.shear` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"angle":0.0,"orient_axis":"Z","orient_axis_ortho":"X","orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"gpencil_strokes":false,"release_confirm":false,"use_accurate":false}` |
| `transform.shrink_fatten` | Registrado | `{"value":0.0,"use_even_offset":false,"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"release_confirm":false,"use_accurate":false}` |
| `transform.skin_resize` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"value":[1.0,1.0,1.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false}` |
| `transform.tosphere` | Registrado | `{"value":0.0,"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"gpencil_strokes":false,"center_override":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false}` |
| `transform.transform` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"mode":"TRANSLATION","value":[0.0,0.0,0.0,0.0],"orient_axis":"Z","orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"center_override":[0.0,0.0,0.0],"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false}` |
| `transform.translate` | Registrado | `{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}` |
| `transform.vert_crease` | Registrado · paridad comprobada | `{"value":0.0,"snap":false,"release_confirm":false,"use_accurate":false}` |
| `transform.vert_slide` | Registrado | `{"value":0.0,"use_even":false,"flipped":false,"use_clamp":true,"direction":[0.0,0.0,0.0],"mirror":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"correct_uv":true,"release_confirm":false,"use_accurate":false}` |
| `transform.vertex_random` | Nuevo | `{"offset":0.0,"uniform":0.0,"normal":0.0,"seed":0,"wait_for_input":true}` |
| `transform.vertex_warp` | Registrado · TODO: transformación cilíndrica en espacio de vista y proyección de Vertex Warp | `{"warp_angle":6.2831854820251465,"offset_angle":0.0,"min":-1.0,"max":1.0,"viewmat":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"center":[0.0,0.0,0.0]}` |

### uv

| Operador | Estado | Parámetros predeterminados de Blender |
|---|---|---|
| `uv.align` | Registrado | `{"axis":"ALIGN_AUTO","position_mode":"MEAN"}` |
| `uv.align_rotation` | Registrado | `{"method":"AUTO","axis":"X","correct_aspect":false}` |
| `uv.arrange_islands` | Registrado · paridad comprobada | `{"initial_position":"BOUNDING_BOX","axis":"Y","align":"MIN","order":"LARGE_TO_SMALL","margin":0.05000000074505806}` |
| `uv.average_islands_scale` | Registrado | `{"scale_uv":false,"shear":false}` |
| `uv.copy` | Registrado | `{}` |
| `uv.copy_mirrored_faces` | Registrado · paridad comprobada | `{"mesh_axis":"POS_X","uv_axis":"X","precision":3}` |
| `uv.cube_project` | Registrado | `{"cube_size":1.0,"correct_aspect":true,"clip_to_bounds":false,"scale_to_bounds":false}` |
| `uv.cylinder_project` | Registrado | `{"direction":"VIEW_ON_EQUATOR","align":"POLAR_ZX","pole":"PINCH","seam":false,"radius":1.0,"correct_aspect":true,"clip_to_bounds":false,"scale_to_bounds":false}` |
| `uv.follow_active_quads` | Registrado | `{"mode":"LENGTH_AVERAGE"}` |
| `uv.hide` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"unselected":false}` |
| `uv.lightmap_pack` | Registrado | `{"PREF_CONTEXT":"SEL_FACES","PREF_PACK_IN_ONE":true,"PREF_NEW_UVLAYER":false,"PREF_BOX_DIV":12,"PREF_MARGIN_DIV":0.10000000149011612}` |
| `uv.mark_seam` | Registrado | `{"clear":false}` |
| `uv.minimize_stretch` | Registrado | `{"fill_holes":true,"blend":0.0,"iterations":0}` |
| `uv.move_on_axis` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"type":"UDIM","axis":"X","distance":1}` |
| `uv.pack_islands` | Registrado | `{"udim_source":"CLOSEST_UDIM","rotate":true,"rotate_method":"ANY","scale":true,"merge_overlap":false,"margin_method":"SCALED","margin":0.0010000000474974513,"pin":false,"pin_method":"LOCKED","shape_method":"CONCAVE"}` |
| `uv.paste` | Registrado | `{}` |
| `uv.pin` | Registrado | `{"clear":false,"invert":false}` |
| `uv.project_from_view` | Registrado | `{"orthographic":false,"camera_bounds":true,"correct_aspect":true,"clip_to_bounds":false,"scale_to_bounds":false}` |
| `uv.randomize_uv_transform` | Registrado | `{"random_seed":0,"use_loc":true,"loc":[0.0,0.0],"use_rot":true,"rot":0.0,"use_scale":true,"scale_even":false,"scale":[1.0,1.0]}` |
| `uv.remove_doubles` | Registrado | `{"threshold":0.019999999552965164,"use_unselected":false,"use_shared_vertex":false}` |
| `uv.reset` | Registrado | `{}` |
| `uv.reveal` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"select":true}` |
| `uv.rip` | Registrado | `{"mirror":false,"release_confirm":false,"use_accurate":false,"location":[0.0,0.0]}` |
| `uv.rip_move` | Registrado · paridad comprobada | `{"UV_OT_rip":{"mirror":false,"release_confirm":false,"use_accurate":false,"location":[0.0,0.0]},"TRANSFORM_OT_translate":{"value":[0.0,0.0,0.0],"orient_type":"GLOBAL","orient_matrix":[0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0],"orient_matrix_type":"GLOBAL","constraint_axis":[false,false,false],"mirror":false,"use_proportional_edit":false,"proportional_edit_falloff":"SMOOTH","proportional_size":1.0,"use_proportional_connected":false,"use_proportional_projected":false,"snap":false,"snap_elements":["INCREMENT"],"use_snap_project":false,"snap_target":"CLOSEST","use_snap_self":true,"use_snap_edit":true,"use_snap_nonedit":true,"use_snap_selectable":false,"snap_point":[0.0,0.0,0.0],"snap_align":false,"snap_normal":[0.0,0.0,0.0],"gpencil_strokes":false,"cursor_transform":false,"texture_space":false,"remove_on_cancel":false,"use_duplicated_keyframes":false,"view2d_edge_pan":false,"release_confirm":false,"use_accurate":false,"use_automerge_and_split":false,"translate_origin":false}}` |
| `uv.seams_from_islands` | Registrado | `{"mark_seams":true,"mark_sharp":false}` |
| `uv.select_all` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"action":"TOGGLE"}` |
| `uv.select_by_winding` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"winding":"NEGATIVE","extend":false}` |
| `uv.select_edge_ring` | Registrado | `{"extend":false,"location":[0.0,0.0]}` |
| `uv.select_less` | Registrado | `{}` |
| `uv.select_linked` | Registrado | `{"delimit":[]}` |
| `uv.select_loop` | Registrado | `{"extend":false,"location":[0.0,0.0]}` |
| `uv.select_mode` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"type":"VERTEX"}` |
| `uv.select_more` | Registrado | `{}` |
| `uv.select_overlap` | Registrado | `{"extend":false}` |
| `uv.select_pinned` | Registrado | `{}` |
| `uv.select_similar` | Registrado | `{"type":"PIN","compare":"EQUAL","threshold":0.0}` |
| `uv.select_split` | Registrado | `{}` |
| `uv.shortest_path_select` | Registrado · paridad exacta con Blender 5.3 comprobada | `{"use_face_step":false,"use_topology_distance":false,"use_fill":false,"skip":0,"nth":1,"offset":0}` |
| `uv.smart_project` | Registrado | `{"angle_limit":1.1519173383712769,"margin_method":"SCALED","rotate_method":"AXIS_ALIGNED_Y","island_margin":0.0,"area_weight":0.0,"correct_aspect":true,"scale_to_bounds":false}` |
| `uv.snap_cursor` | Registrado | `{"target":"PIXELS"}` |
| `uv.snap_selected` | Registrado | `{"target":"PIXELS"}` |
| `uv.sphere_project` | Registrado | `{"direction":"VIEW_ON_EQUATOR","align":"POLAR_ZX","pole":"PINCH","seam":false,"correct_aspect":true,"clip_to_bounds":false,"scale_to_bounds":false}` |
| `uv.stitch` | Registrado | `{"use_limit":false,"snap_islands":true,"limit":0.009999999776482582,"static_island":0,"active_object_index":0,"midpoint_snap":false,"clear_seams":true,"mode":"VERTEX","stored_mode":"VERTEX","selection":[],"objects_selection_count":[0,0,0,0,0,0]}` |
| `uv.unwrap` | Registrado | `{"method":"CONFORMAL","fill_holes":false,"correct_aspect":true,"use_subsurf_data":false,"use_original_bounds":false,"margin_method":"SCALED","margin":0.0010000000474974513,"no_flip":false,"iterations":10,"use_weights":false,"weight_group":"uv_importance","weight_factor":1.0}` |
| `uv.weld` | Registrado | `{}` |
