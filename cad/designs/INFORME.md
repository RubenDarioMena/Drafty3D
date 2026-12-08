# Editor CAD táctil de FlashCraft: 5 direcciones de interfaz

- Prototipo (los 5 diseños, selector arriba, estado compartido): https://claude.ai/artifact/18bQ4q3geqQWBWA6HPdoPq — `#dock`, `#ring`, `#sequence`, `#bare`, `#atlas`
- Lienzo de diseño con la ficha comparativa: https://claude.ai/artifact/AC4mygT2SUqeCyGkJtEa51
- Copias locales: `index.html` (con selector) y `01-dock.html` … `05-atlas.html` (abren en su diseño). Todo offline: sin CDN, fuentes del sistema, iconos SVG propios, sin marca.

## Flujo medido (toques desde diseño vacío)
Nuevo croquis XY → rectángulo 60×40 → terminar → extruir 10 → fillet r3 en 4 aristas verticales → agujero Ø5 arriba → W=80 → exportar STL.
Cuenta cada contacto dentro del prototipo, incluidas las 9 pulsaciones del teclado (6, 0, OK · 4, 0, OK · 8, 0, OK). Los valores por defecto (10, 3, 5) coinciden con el flujo; con otros valores suma 2–3 toques por operación.

| Diseño | Total | Croquis+rect | Terminar | Extruir | Fillet | Agujero | W=80 | STL |
|---|---|---|---|---|---|---|---|---|
| 1 Dock | 24 | 8 | 1 | 3 | 3 | 2 | 5 | 2 |
| 2 Ring | 29 | 9 | 1 | 3 | 4 | 3 | 6 | 3 |
| 3 Sequence | 25 | 9 | 1 | 3 | 3 | 3 | 4 | 2 |
| 4 Bare | 28 | 9 | 1 | 2 | 4 | 3 | 6 | 3 |
| 5 Atlas Pocket | 24 (22 en tablet) | 8 | 1 | 2 | 3 | 2 | 5 | 3 |

## Verificación
Chrome headless (DevTools Protocol, eventos táctiles reales) a 390×844 y Atlas también a 1024×768: flujo completo en los 5, 0 errores de consola, 0 desbordamiento horizontal. Además: editar Extrude1 con `W/4`, suprimir Fillet1, retroceder el marcador, deshacer/rehacer, croquis en cara + círculo + corte, errores de expresión y de radio, órbita y pellizco. Scripts en `tests/`.
El navegador integrado no se pudo usar: pide aprobación en el ordenador y la sesión iba por Remote Control.

## Límites del prototipo
Geometría ilustrativa (canvas 2D propio, ortográfico), no OpenCascade. Croquis solo en XY o cara superior; rectángulo y círculo; fillet/chamfer solo en aristas verticales; corte solo circular; exportar simula el guardado (el sandbox bloquea descargas). El panel `{ }` muestra la llamada `CadEngine.execute` equivalente a cada acción (aproximada en nombres de campos).
Modelo de datos: cada cota y cada valor de operación se convierte en parámetro con nombre (W, L, T, R, D), igual que `sketch.draw.dimensioned` con `name = expr`.
