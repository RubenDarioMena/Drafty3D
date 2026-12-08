# Forma Script v0 · especificación

Lenguaje de guiones con el que un agente externo construye piezas en Forma (plan F3, [PLAN_AGENTES_FORMA.md](PLAN_AGENTES_FORMA.md)). Este documento es la referencia para implementarlo: gramática, traducción exacta a comandos de Forma, conversión de unidades, selectores, comprobaciones, formato de respuesta y pruebas de aceptación.

Estado: **diseño**, sin implementar. Se apoya en la rama `dev` (`973ed73`) y en el resumen de malla de F1 (`learn/src/forma-agent/diagnose.js`).

## 1. Principios

1. **Cada paso es un comando de Forma.** El compilador no fabrica mallas: llama a `engine.execute(id, params)`. El proyecto resultante tiene su historial completo y se edita en la UI como cualquier otro.
2. **Nombres de Blender.** Comandos, modificadores, propiedades y modos son los de Blender 5.3. Las únicas abreviaturas son las de la tabla de verbos.
3. **Pocas palabras.** Una pieza mecánica normal cabe en 3–15 líneas. Todo lo que no tenga verbo se alcanza con `cmd`.
4. **Fallar pronto y claro.** Un error dice la línea, el paso, lo que pasó y qué cambiar, y deja el documento como estaba antes del guion (F4).
5. **Piezas mecánicas primero.** Unidades, cajas con medidas reales, agujeros en patrón, booleanas como modificador, holguras y `expect`.

## 2. Ejemplo

```
units mm
base = box size=(60, 40, 5) z0=0
wall = box size=(5, 40, 50) at=(-27.5, 0, 0) z0=0
rib  = profile [(0, 0), (25, 0), (0, 25)] plane=xz at=(-25, 0, 5) | select faces all | extrude 4
rib | move (0, -2, 0)
holes = cylinder r=3 h=20 at=[(10, -12, 0), (10, 12, 0)]
side  = cylinder r=3 h=20 rot=(0, 90, 0) at=[(-27.5, -12, 35), (-27.5, 12, 35)]
base | +boolean union wall rib | +boolean difference holes side
expect base solid shells=1 g=4 size=(60, 40, 50)
```

## 3. Léxico y gramática

Una instrucción por línea. `#` empieza un comentario. Una línea que termina en `|` o `,`, o que deja abierto un `(` o `[`, continúa en la siguiente. Los nombres son `[A-Za-z_][A-Za-z0-9_.]*`; los que empiezan con `_` son auxiliares y se ocultan al terminar.

```ebnf
script     = { line } ;
line       = [ statement ] [ comment ] newline ;
statement  = units | let | create | pipe | join | copy | delete | material
           | open | expect | query ;
units      = "units" ( "m" | "cm" | "mm" ) ;
let        = "let" name "=" expr ;
create     = name "=" source { "|" step } ;
pipe       = name "|" step { "|" step } ;
source     = primitive { arg } | "profile" list { arg } ;
step       = verb { arg } ;
join       = "join" name name { name } ;
copy       = name "=" "copy" name { arg } ;
delete     = "delete" name { name } ;
material   = "material" name { arg } ;
open       = "open" name { name } ;
expect     = "expect" name check { check } ;
query      = "query" ( "clearance" name name | "section" name arg | "measure" name ) ;
arg        = word "=" expr | expr ;             (* posicional o con nombre *)
expr       = term { ( "+" | "-" ) term } ;
term       = factor { ( "*" | "/" ) factor } ;
factor     = number | name | "-" factor | "(" expr ")" | tuple | list | call ;
tuple      = "(" expr "," expr { "," expr } ")" ;
list       = "[" [ expr { "," expr } ] "]" | "[" expr for { for } "]" ;
for        = "for" name "in" "range" "(" expr [ "," expr [ "," expr ] ] ")" ;
call       = ( "sin" | "cos" | "tan" | "atan2" | "sqrt" | "abs" | "min" | "max" | "floor" ) "(" expr { "," expr } ")" ;
```

- Constantes: `pi`. Los ángulos van en **grados**: `sin`, `cos` y `tan` los reciben y `atan2(y, x)` los devuelve.
- Las listas por comprensión admiten varios `for` (lo que Sculta no acepta): `[(10*i, 10*j, 0) for i in range(5) for j in range(5)]`.
- `let` define escalares o vectores; se pueden usar en cualquier `expr` posterior.

## 4. Unidades y ángulos

- `units mm|cm|m` fija la unidad del guion (por defecto `m`) y se guarda en el documento (F0).
- El compilador **convierte a metros todo parámetro cuyo descriptor tenga `unit: 'LENGTH'`** (en comandos y en `describeModifier`). No hay tabla de conversión a mano: la información ya está en el RNA de Blender que exponen los descriptores.
- Todo parámetro con `unit: 'ROTATION'` se escribe en **grados** y se convierte a radianes. Excepción conocida: `SIMPLE_DEFORM.angle` ya se guarda en grados en Forma (sin unidad en su descriptor) y pasa sin conversión.
- El resumen de malla, las consultas y los `expect` hablan en la unidad del guion. STL y 3MF se exportan en esa unidad; GLB siempre en metros.

## 5. Crear objetos

Toda creación corre en modo Objeto, deja el objeto nuevo activo y seleccionado, y le pone el nombre de la izquierda (`object.rename`).

| Verbo | Argumentos (alias) | Comandos de Forma |
|---|---|---|
| `box` | `size=(x,y,z)` | `mesh.primitive_cube_add {size: 1}` → `transform.resize {value: size, orient_type: 'LOCAL'}` → `object.transform_apply {scale: true, location: false, rotation: false}` |
| `cube` | `size` | `mesh.primitive_cube_add` |
| `cylinder` | `r` (`radius`), `h` (`depth`), `segments` (`vertices`, 32), `fill` (`end_fill_type`) | `mesh.primitive_cylinder_add` |
| `cone` | `r1` (`radius1`), `r2` (`radius2`), `h` (`depth`), `segments` | `mesh.primitive_cone_add` |
| `sphere` | `r`, `segments` (32), `rings` (`ring_count`, 16) | `mesh.primitive_uv_sphere_add` |
| `ico` | `r`, `subdivisions` | `mesh.primitive_ico_sphere_add` |
| `torus` | `R` (`major_radius`), `r` (`minor_radius`), `segments` (`major_segments`), `sides` (`minor_segments`) | `mesh.primitive_torus_add` |
| `plane` | `size` | `mesh.primitive_plane_add` |
| `circle` | `r`, `segments`, `fill` | `mesh.primitive_circle_add` |
| `grid` | `size`, `x` (`x_subdivisions`), `y` (`y_subdivisions`) | `mesh.primitive_grid_add` |
| `profile` | lista de puntos 2D, `plane=xy\|xz\|yz` (`xy`), `fill=true` | `forma.mesh_from_data` (F0): un polígono cerrado con cara si `fill` |

Argumentos comunes a todas las creaciones:

| Argumento | Efecto |
|---|---|
| `at=(x,y,z)` | `location` |
| `rot=(rx,ry,rz)` | `rotation`, en grados |
| `z0=z` | Después de crear, mueve el objeto en Z para que su base quede en `z` (usa la caja de la malla) |
| `at=[(…), (…)]` | Una copia por punto (`object.duplicate_move`) y `object.join` en un solo objeto con ese nombre. Así un patrón de agujeros es un solo cortador |
| `name=` | Nombre explícito (por defecto, el de la izquierda) |

`box` aplica la escala para que los modificadores (Bevel, Solidify) trabajen con medidas reales. Las demás primitivas no la necesitan porque se crean con su tamaño.

## 6. Pasos de objeto y modificadores

Un paso de una tubería (`a | paso`) actúa sobre el objeto `a`: el compilador lo activa con `object.select_set` antes del primer paso.

### Transformar y organizar

| Verbo | Comandos |
|---|---|
| `move (x,y,z)` | `transform.translate {value}` |
| `rotate (rx,ry,rz)` | Un `transform.rotate {value, orient_axis}` por eje distinto de cero, en orden X, Y, Z. El guion usa grados y el comando recibe radianes |
| `scale (sx,sy,sz)` | `transform.resize {value, orient_type: 'LOCAL'}` para escalar sobre los ejes propios del objeto |
| `apply [scale\|rotation\|location\|all]` | `object.transform_apply` (por defecto `scale`) |
| `smooth [angle=30]` / `flat` | `object.shade_smooth_by_angle` / `object.shade_flat` |
| `origin geometry\|bounds\|cursor` | `object.origin_set` |
| `hide` / `show` | `object.hide_view_set` / `object.hide_view_clear` |
| `use material_name` | Crea una ranura con `object.material_slot_add` si el objeto no tiene ninguna y vincula el material existente a la ranura activa con `forma.material_slot_set {material: material_name}` |

### Modificadores (siempre con `+`)

El `+` distingue un modificador (no destructivo, en la pila) de la operación de Edit Mode del mismo nombre. Todos compilan a `object.modifier_add {type}` seguido de un `object.modifier_set_property {modifier, property, value}` por argumento.

| Verbo | Tipo | Argumentos → propiedad |
|---|---|---|
| `+bevel` | `BEVEL` | `width`, `segments`, `angle` (`angle_limit`), `clamp` (`use_clamp_overlap`) |
| `+subsurf` | `SUBSURF` | `levels`, `corners` (`boundary_smooth: 'PRESERVE_CORNERS'`) |
| `+mirror` | `MIRROR` | ejes como palabra (`x`, `xy`, `xyz`) → `use_axis`; `merge` (`use_mirror_merge`), `threshold` (`merge_threshold`) |
| `+array` | `ARRAY` | `count`, `offset` (`relative_offset_displace`); `step=(x,y,z)` desplazamiento constante (F0, hueco G2) |
| `+solidify` | `SOLIDIFY` | `t` (`thickness`), `offset`, `rim` (`use_rim`) |
| `+boolean` | `BOOLEAN` | `difference\|union\|intersect` → `operation`; uno o más objetos → `object` (ver §8); `solver` (`EXACT`) |
| `+twist` `+bend` `+taper` `+stretch` | `SIMPLE_DEFORM` | `angle`, `axis` (`deform_axis`); el verbo fija `deform_method` |
| `+screw` | `SCREW` | `angle`, `steps`, `axis`, `offset` (`screw_offset`), `iterations` |
| `+weld` | `WELD` | `d` (`merge_threshold`), `mode` |
| `+remesh` | `REMESH` | `voxel` (`voxel_size`), `mode` |
| `+triangulate` | `TRIANGULATE` | — |
| `+mod TIPO prop=valor …` | cualquiera de los 38 | propiedades tal como las da `describeModifier(TIPO)` |
| `applymods` | — | `object.modifier_apply` de cada modificador, de arriba abajo |

## 7. Edit Mode

Un paso de Edit Mode solo puede ir después de `select` en la misma línea. La línea entra en Edit Mode (`object.mode_set {mode: 'EDIT'}`) al llegar al primer `select`, y vuelve a modo Objeto al terminar.

| Verbo | Comandos |
|---|---|
| `select faces\|edges\|verts <selector>` | `mesh.select_mode {type}` + `forma.select {domain, ids, operation: 'SET'}` con los índices que calcula el selector (§9) |
| `select … add` / `select … sub` | Igual, con `operation: 'EXTEND'` o `'SUBTRACT'` |
| `extrude d` | `mesh.extrude_region_shrink_fatten {'TRANSFORM_OT_shrink_fatten.value': d}` (a lo largo de la normal; negativo hacia dentro) |
| `extrude_move (x,y,z)` | `mesh.extrude_region_move` con `TRANSFORM_OT_translate.value` |
| `inset t [depth=d]` | `mesh.inset {thickness, depth}` |
| `bevel w [segments=n] [clamp=true]` | `mesh.bevel {offset, segments, clamp_overlap}` |
| `loopcut [cuts=n] near=(x,y,z)` | `mesh.loopcut_slide {edge, 'MESH_OT_loopcut.number_cuts'}`; `edge` es la arista más cercana al punto |
| `subdivide [cuts=n]` | `mesh.subdivide {number_cuts}` |
| `spin [angle=360] [steps=32] [axis=z] [center=(…)]` | `mesh.spin` |
| `bridge` / `fill` | `mesh.bridge_edge_loops` / `mesh.fill` |
| `merge [center\|collapse\|first\|last]` | `mesh.merge {type}` |
| `dissolve` | `mesh.dissolve_faces`, `_edges` o `_verts` según el dominio seleccionado |
| `delete [faces\|edges\|verts\|only_faces]` | `mesh.delete` |
| `move (x,y,z)` / `scale (…)` / `rotate (…)` | `transform.translate` / `resize` / `rotate` sobre la selección |
| `symmetrize -x\|+x\|-y\|…` | `mesh.symmetrize {direction}` |
| `bisect co=(…) no=(…) [fill] [clear_inner] [clear_outer]` | `mesh.bisect` |
| `solidify t` | `mesh.solidify {thickness}` |
| `normals out` / `normals flip` | `mesh.normals_make_consistent` / `mesh.flip_normals` |
| `tag nombre` | `mesh.attribute_set` sobre un atributo booleano de cara `tag_<nombre>` (F2) |

`profile … | select faces all | extrude 4` es la forma de extruir un perfil 2D. Al extruir una cara aislada, la cara original se conserva invertida y cierra la base. `profile … fill=false | select edges all | spin` es la forma de revolver el perfil.

## 8. Booleanas

- **`+boolean union` fusiona los sólidos que se cruzan.** `join` reúne las mallas de piezas disjuntas en un solo objeto. Si se usa con dos cajas que se cruzan, quedan dos piezas interpenetradas (`shells=2`).
- El ejecutor recorre los cortadores en el orden del guion y añade un modificador BOOLEAN por grupo consecutivo. Comprueba las cajas envolventes y, si se solapan o se tocan, usa `clearance` sobre las mallas evaluadas en espacio de mundo. Cuando un cortador se cruza o se toca con otro del grupo actual, inicia el grupo siguiente.
- Un grupo de un solo cortador apunta directamente a ese objeto. Para un grupo de varios cortadores, el ejecutor copia las mallas, aplica los modificadores habilitados en las copias y las une con `object.join` en un auxiliar `_cut_a_N`. Veinticinco agujeros disjuntos siguen usando un solo modificador, tanto con objetos separados como con el patrón `at=[…]`.
- Los cortadores y los auxiliares quedan ocultos (`object.hide_view_set`) y siguen en la escena. La booleana usa la malla evaluada del cortador directo, así que los cambios en su pila se reflejan en la pieza. En un grupo con varios cortadores, el operando editable en la UI es el auxiliar.
- `expect` y el resumen leen la malla evaluada (con modificadores).
- `applymods` las vuelve destructivas cuando el agente lo pide.
- **Rendimiento:** con G4 (filtro de flotantes y BVH) la booleana EXACT resta un cilindro de 32 lados a un cubo en ~60 ms (antes ~13 s), y una placa con 25 agujeros en un solo cortador en ~0,5 s.

## 9. Selectores

Se evalúan en el momento del `select`, sobre la jaula de edición en coordenadas de mundo y en la unidad del guion.

| Dominio | Selector | Significado |
|---|---|---|
| caras | `all` | Todas |
| caras | `top` `bottom` `front` `back` `left` `right` | Normal a menos de 10° de +Z, −Z, −Y, +Y, −X, +X |
| caras | `sides` | Normal a menos de 10° del plano XY |
| caras | `normal(x,y,z) [tol=10]` | Normal a menos de `tol` grados de la dirección |
| caras | `max z` `min x` … | Centro a menos de 1e-4 × diagonal del máximo o mínimo en ese eje |
| caras | `z>v` `x<v` … | Comparación sobre el centro |
| caras | `area>v` `sides=n` | Área o número de lados |
| caras | `near (x,y,z)` | La cara cuyo centro está más cerca |
| aristas | `vertical` `horizontal` | Dirección a menos de 10° de Z / del plano XY |
| aristas | `sharp(a)` | Ángulo diedro mayor que `a` grados |
| aristas | `boundary` | Con una sola cara |
| aristas | `top_rim` `bottom_rim` | Compartidas por una cara `top` (`bottom`) y una que no lo es |
| aristas | `between(A, B)` | Compartidas por una cara de A y una de B |
| aristas | `loop near (x,y,z)` `ring near (x,y,z)` | Bucle o anillo de la arista más cercana |
| vértices | `all` `boundary` `z>v` … `near (x,y,z) [r=d]` | Igual que arriba, sobre la posición |
| todos | `tag:nombre` | Atributo de cara `tag_<nombre>` (aristas y vértices: los de esas caras) |
| todos | `and` `or` `not` `( … )` | Combinaciones |

Un selector vacío es un **error**, con lo que sí hay: `select faces top: 0 caras; normales: +Z(0) -Z(1) laterales(32)`.

## 10. Comprobaciones

### `expect`

Un `expect` fallido hace fallar la evaluación (F4 revierte), con el valor medido.

| Comprobación | Pasa si |
|---|---|
| `solid` | `diagnose().solid` |
| `open` | Malla válida con bordes permitidos (sin `NM`, `NMV`, `nan`) |
| `g=n` `shells=n` | Genus y piezas sueltas exactos |
| `size=(x,y,z) [tol=d]` | Medidas de la caja con tolerancia (por defecto 1e-3 × la mayor medida) |
| `vol=v [tol=2%]` | Volumen con tolerancia relativa o absoluta. Sin `tol`, solo se admite el redondeo numérico |
| `faces<=n` | Límite de caras evaluadas |
| `a clear b >= d` | Distancia mínima entre las dos piezas (F5) |
| `a touches b` | Contacto sin interpenetración (F5) |

### `query`

`query clearance a b`, `query section a z=v` (contornos, área, perímetro) y `query measure a` (resumen completo). No fallan: solo informan.

### Sólidos por defecto

Los objetos creados con primitivas cerradas (`box`, `cube`, `cylinder`, `cone`, `sphere`, `ico`, `torus`) deben terminar `solid`; si no, la evaluación falla y revierte. En una sesión también se comprueban los sólidos ocultos. `open a` libera al objeto en la evaluación actual y en las siguientes. `plane`, `circle`, `grid` y `profile` nacen abiertos.

## 11. Respuesta

Mismo texto en la CLI y en MCP; `--json` devuelve los mismos datos estructurados.

```
OK 84ms rev=14 unit=mm objects=2 (+1 hidden)
- base: V=292 T=596 WT=ok NM=0 B=0 g=4 shells=1 vol=21668 size=[60,40,50] bbox=[-30,-20,0]..[30,20,50]
- holes: hidden cutter
expect base solid shells=1 g=4 size=(60,40,50): PASS
```

```
ERR line 3 `base | +bevel width=2 segments=2`: object.modifier_set_property: width=2 folds faces through each other near (-19.3, -7.2, 9.1). Try width<=1.2, angle=40 or bevel before adding detail. Rolled back to rev=8.
```

```
FAIL line 9 expect base g=2: measured g=1. The branch bore may not reach the main bore: check that the cutter crosses the wall.
```

- La primera línea: estado, tiempo, revisión del documento, unidad y cuántos objetos.
- Una línea de F1 por objeto visible que cambió; los que no cambiaron se resumen (`= 3 unchanged`).
- Después, `expect`, `query` y lint (F5), uno por línea. Un modelo sano sin consultas no añade nada más.
- Códigos de salida de la CLI: `0` OK, `1` error de sintaxis, `2` error de un comando, `3` resultado roto o `expect` fallido.

En una sesión, el encabezado aparece también en `ERR` y `FAIL`. Cuenta todos los objetos, incluidos los ocultos, y en caso de reversión describe el documento restaurado. El diagnóstico del paso conserva la medición del intento y termina con `Rolled back to rev=N.`. F1 muestra `F=` para las caras poligonales de la malla evaluada.

- Una huella por objeto combina la topología evaluada en espacio de mundo, la transformación, los modificadores y la visibilidad. El recuento `= N unchanged` corresponde a los objetos visibles. Los borrados aparecen como `- name: deleted`, y los que pasan a estar ocultos como `- name: hidden` o `- name: hidden cutter`.
- Si un render o una exportación ha caducado, se añade una línea como `sync: rev=12 render=r10(stale) export=r12`. Una salida pendiente de generar figura como `none`.

### Catálogo de errores

| Caso | Mensaje (resumen) |
|---|---|
| Sintaxis | `ERR line n col c: expected ')' after (60, 40` |
| Verbo desconocido | `unknown step 'bevle'; did you mean 'bevel' or '+bevel'?` |
| Paso de Edit Mode sin `select` | `'extrude' needs a selection: add 'select faces …' before it on this line` |
| Selector vacío | Ver §9 |
| Parámetro inválido (`FormaParameterError`) | `paramId`, `reason` y el rango del descriptor: `segments=0 is below 1` |
| Comando que falla (`FormaCommandError`) | El mensaje de la causa y, si existe, una sugerencia del catálogo del verbo |
| Resultado no sólido | El campo que falla en la línea de F1 y dónde: `WT=no B=4: open edges near (…); a cutter may graze a face: make it longer` |
| Tiempo excedido | `boolean on base took over 3 s with 361 cutters; split the pattern or reduce segments` |

Cuando un parámetro está fuera de rango, el motor lo recorta al límite del descriptor. Si el motor lanza `FormaParameterError`, la respuesta conserva el identificador y el motivo y muestra el rango o los valores admitidos cuando el descriptor los expone.

## 12. Árbol JSON

Cada línea tiene una forma JSON equivalente, para clientes que prefieran datos estructurados y para guardar el guion:

```json
{ "line": 3, "target": "base", "create": null,
  "steps": [ { "verb": "+bevel", "args": { "width": 2, "segments": 2, "angle": 40 } } ] }
```

El compilador produce además la lista exacta de llamadas (`[{ "id": "object.modifier_add", "params": { "type": "BEVEL" } }, …]`), útil para depurar y para las pruebas.

## 13. Guardado y repetición

- Una evaluación exitosa devuelve en `design` el archivo generado por `saveDesign({ formaScript })`, con el texto original del guion en los metadatos. El cliente escribe ese archivo al guardar el proyecto.
- En una sesión, `design` y `session.save()` incluyen en `formaScript` el texto de todas las evaluaciones confirmadas de la rama actual, en orden. También guardan las variables y las marcas de sólidos y `open`. `session.load(design)` abre ese documento con revisión 0 y permite seguir evaluando con ese contexto. La unidad procede del documento.
- Mismo guion y mismo documento inicial producen el mismo `saveDesign()` (garantía de determinismo del contrato §7).
- Volver a ejecutar con otros `let` reconstruye la pieza desde cero en un documento nuevo; la UI conserva la versión anterior en el historial de la biblioteca.

## 14. Texto de `spec` (máximo 600 tokens)

Esto es lo que imprime `forma-agent spec` y lo único que necesita leer un agente. Una prueba de F7 vigila el tope.

```
Forma Script (Blender 5.3 semantics, Z up). One statement per line, # comments.
units mm|cm|m (default m). Angles in degrees. let r = 3. Math: + - * / sin cos tan atan2 sqrt abs min max floor pi.
Lists: [(10*i, 0, 0) for i in range(4)]; nested for allowed.
Create: name = box size=(x,y,z) | cylinder r= h= segments=32 | cone r1= r2= h= | sphere r= | ico r= | torus R= r= | plane size= | circle r= | grid | profile [(x,y),...] plane=xy|xz|yz fill=true
  common: at=(x,y,z) rot=(rx,ry,rz) z0=base_z; at=[(...),(...)] makes one joined object (patterns).
Object steps: name | move (x,y,z) | rotate (rx,ry,rz) | scale (sx,sy,sz) | apply [scale] | smooth | flat | hide | use material
Modifiers (+ = non-destructive): +bevel width= segments= angle= | +subsurf levels= | +mirror x|xy|xyz | +array count= offset=(x,y,z) | +solidify t= | +boolean difference|union|intersect obj... | +twist|+bend|+taper angle= axis= | +screw angle= steps= | +weld | +remesh voxel= | +mod TYPE prop=v | applymods
Edit Mode (needs select first on the same line):
  select faces|edges|verts SEL [add|sub]
  faces: all top bottom front back left right sides normal(x,y,z) max z|min x... z>v x<v area>v sides=n near (x,y,z) tag:n
  edges: vertical horizontal sharp(30) boundary top_rim bottom_rim between(A,B) loop near (x,y,z) ring near (x,y,z)
  combine with and or not ( )
  extrude d | extrude_move (x,y,z) | inset t depth= | bevel w segments= | loopcut cuts= near=(x,y,z) | subdivide cuts= | spin angle=360 steps= axis=z | bridge | fill | merge | dissolve | delete | move/scale/rotate | symmetrize -x | bisect co= no= | solidify t | tag name
Scene: join a b c | b = copy a at=(...) | delete a | material steel color=(r,g,b) metallic= roughness= | open a
Any Forma command: cmd mesh.poke offset=0.1
Checks: expect a solid|open g=n shells=n size=(x,y,z) tol= vol=v faces<=n | expect a clear b >= d | query clearance a b | query section a z=v | query measure a
Closed primitives must stay solid (else rollback). Derive expects from the request; put them after the objects they check.
Booleans: fuse overlapping solids with +boolean union (join does not fuse). Cutters stay hidden; many cutters = one at=[...] object. Make through-cutters longer than the wall.
Reply: OK|ERR|FAIL line n ...; per object: V T WT NM B g shells vol size (WT=ok NM=0 B=0 means watertight).
```

## 15. Huecos de Forma encontrados al especificar

| Id | Hueco | Fase |
|---|---|---|
| G1 | Crear un objeto desde puntos y caras (`forma.mesh_from_data`) para `profile` | ✅ F0 |
| G2 | ARRAY solo tiene desplazamiento relativo; falta el constante (`use_constant_offset`, `constant_offset_displace`) | ✅ F0 |
| G3 | Unidades del documento, y exportar STL | ✅ F0 |
| G4 | La booleana EXACT tardaba ~13 s con un cubo y un cilindro de 32 lados; ni FLOAT ni MANIFOLD están implementados | ✅ Resuelto: filtro de flotantes + BVH, ~60 ms con salida idéntica |
| G5 | `transform.resize` debe respetar la orientación del escalado. El compilador usa LOCAL | ✅ F3b |
| G6 | `SIMPLE_DEFORM.angle` en grados sin unidad en el descriptor | Documentado (§4) |

## 16. Pruebas de aceptación para F3

Implementación en `learn/src/forma-agent/script/` con pruebas `node:test` en `tests/forma-agent-script.test.mjs`:

1. **Lector:** cada producción de §3, errores con línea y columna, continuación de líneas, comprensiones anidadas.
2. **Compilador:** para cada verbo de §5–§7, la lista exacta de llamadas `execute` (compara el árbol JSON y las llamadas, sin ejecutar).
3. **Unidades:** `units mm` convierte solo parámetros `LENGTH`; los ángulos `ROTATION` pasan a radianes; `SIMPLE_DEFORM.angle` no se toca.
4. **Ejecución:** los guiones de §17 producen piezas que pasan sus `expect` y cuyo `saveDesign()` se repite idéntico en dos ejecuciones.
5. **Errores:** un caso por fila del catálogo de §11, con el texto esperado.
6. **Tope de `spec`:** el texto de §14 cabe en 600 tokens (aproximación: 4 caracteres por token).

## 17. Banco inicial de guiones

Son las piezas de la prueba de Sculta, escritas en Forma Script. Sirven como pruebas de aceptación de F3 y como primeras tareas del banco F8.

```
# Brida
units mm
plate = box size=(40, 20, 4)
holes = cylinder r=2.5 h=10 at=[(-14, -5, 0), (-14, 5, 0), (14, -5, 0), (14, 5, 0)]
bore  = cylinder r=5 h=10
plate | +boolean difference holes bore
expect plate solid g=5 size=(40, 20, 4)
```

```
# Carcasa con tapa
units mm
let posts = [(-33, -18, 0), (33, -18, 0), (-33, 18, 0), (33, 18, 0)]
body = box size=(80, 50, 30) z0=0 | select faces top | delete only_faces
boss  = cylinder r=3.5 h=26 at=posts z0=1
screw = cylinder r=1.25 h=30 at=posts z0=4
body | +solidify t=2 offset=-1 | +boolean union boss | +boolean difference screw
lid  = box size=(80, 50, 2) z0=30.2
lip  = box size=(75.6, 45.6, 2.4) z0=28
lid_holes = cylinder r=1.6 h=10 at=posts z0=26
lid | +boolean union lip | +boolean difference lid_holes
expect body solid shells=1
expect lid solid shells=1
expect body clear lid >= 0.1
```

El Solidify va antes de la unión con los postes: si los postes se unieran con `join` antes, el Solidify también los vaciaría.

```
# Bisagra
units mm
leaf_a    = box size=(32, 2, 40) at=(-17, 0, 0) z0=0
knuckle_a = cylinder r=3 h=12 at=[(0, 0, 0), (0, 0, 28)] z0=0
gap_a     = cylinder r=3.5 h=16.4 z0=11.8
pin_hole  = cylinder r=1.6 h=50 z0=-5
leaf_a | +boolean union knuckle_a | +boolean difference gap_a pin_hole
leaf_b    = box size=(28, 2, 40) at=(19, 0, 0) z0=0
link_b    = box size=(4, 2, 15.2) at=(3.5, 0, 0) z0=12.4
knuckle_b = cylinder r=3 h=15.2 z0=12.4
leaf_b | +boolean union link_b knuckle_b | +boolean difference pin_hole
pin = cylinder r=1.4 h=40 z0=0
expect leaf_a solid shells=1
expect leaf_b solid shells=1
expect leaf_a clear leaf_b >= 0.3
expect leaf_a clear pin >= 0.1
```

```
# T de tubería (la que Sculta dejó tapada)
units mm
main   = cylinder r=10 h=60 rot=(0, 90, 0)
branch = cylinder r=10 h=30 z0=0
bore_main   = cylinder r=8 h=64 rot=(0, 90, 0)
bore_branch = cylinder r=8 h=34 z0=0
main | +boolean union branch | +boolean difference bore_main bore_branch
expect main solid g=2 shells=1
```

```
# Taza con asa
units mm
mug    = cylinder r=40 h=95 segments=64 z0=0
handle = torus R=20 r=5 rot=(90, 0, 0) at=(52, 0, 48)
cavity = cylinder r=37 h=95 segments=64 z0=3
mug | +boolean union handle | +boolean difference cavity
expect mug solid shells=1 g=1
```

El orden de la pila importa: la unión con el asa va antes de vaciar la taza, para que la parte del toro que entra en la pared quede dentro del hueco y se elimine con él.
