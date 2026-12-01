# Brief de diseño: mockups de UI para FlashCraft Forma

Responde en español; todo el texto de la UI va en inglés.

## Contexto

- FlashCraft es una app móvil (Capacitor, Android APK). Forma es su editor de modelado poligonal, con el engine en `learn/src/forma/` (`FormaEngine`) y paridad con Blender 5.3.
- El engine ya está terminado. Para saber qué puede hacer la UI, consulta `engine.listCommands()` y `docs/learn/forma-operator-gaps.md`, que tiene todos los operadores de mesh, object, transform y UV con sus parámetros. Hay Object Mode y Edit Mode (vértice, arista y cara), modificadores, deshacer/rehacer, proporcional, UV, materiales, vertex groups y shape keys.
- No implementes nada de la UI ni toques el engine. Este trabajo es solo de diseño.

## Restricciones duras

- Sin marca: no uses el nombre, logo ni iconos de SolidCraft (lo prohíbe LICENSE-BRAND), y tampoco inventes un logo de FlashCraft. Usa marcadores neutros.
- La app es offline: nada de CDN, fuentes remotas ni analítica. Usa solo fuentes del sistema e iconos dibujados en SVG.
- Es para el móvil en vertical, usado con el pulgar (y opcionalmente en tablet en horizontal). Las zonas táctiles miden 44 pt como mínimo.
- No copies la apariencia de Blender ni de ninguna otra app concreta. Las ideas de interacción sí valen.

## Qué quiero

1. Lee lo justo del repo para entender las capacidades. No hace falta revisar el engine a fondo.
2. Usa las skills/artifacts de diseño para crear de 3 a 4 direcciones de UI claramente distintas, por ejemplo:
   - barra inferior con hojas deslizables;
   - rueda o pie menu radial;
   - paneles flotantes acoplables;
   - modo minimalista centrado en gestos.
3. Cada dirección debe mostrar estas pantallas:
   - viewport en Object Mode;
   - Edit Mode con un selector de vértice/arista/cara;
   - cómo se lanza un operador y se ajustan sus parámetros (el equivalente al panel "Adjust Last Operation");
   - la pila de modificadores;
   - cómo se ven deshacer/rehacer y la selección.
4. Para cada dirección, dame sus ventajas, sus riesgos y cuántos toques cuesta un flujo típico: añadir un cubo → entrar en Edit Mode → seleccionar una cara → extruir → ajustar la distancia → aplicar Bevel.
5. Termina con una tabla comparativa y tu recomendación, y pregúntame cuál elijo.

No hagas pushes a `main` ni abras PRs. Si guardas los mockups en el repo, hazlo en una rama propia (por ejemplo `design/forma-mockups`) y avísame.
