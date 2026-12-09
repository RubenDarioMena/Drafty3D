// Simplified, original SVG icons drawn to evoke Blender's 16 px icon sheet (shapes and the
// colour families it uses: orange objects, blue modifiers, green data, red materials).
// They are drawn from scratch for this study; Blender's own icon artwork is not copied.

const O = '#e9965a';   // object orange
const B = '#7fb0e8';   // modifier / tool blue
const G = '#5cc59a';   // object data green
const R = '#e46a6a';   // material / world red
const Y = '#e8c25a';   // light / scene yellow

const s = (d, extra = '') => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const f = (d, color = 'currentColor', extra = '') => `<path d="${d}" fill="${color}"${extra}/>`;

const ICONS = {
  chevronDown: s('M4.5 6.5 8 10l3.5-3.5'),
  chevronRight: s('M6.5 4.5 10 8l-3.5 3.5'),
  chevronLeft: s('M9.5 4.5 6 8l3.5 3.5'),
  close: s('M4.5 4.5l7 7M11.5 4.5l-7 7'),
  search: `<circle cx="7" cy="7" r="4" fill="none" stroke="currentColor" stroke-width="1.3"/>${s('M10 10l3.5 3.5', ' stroke-width="1.5"')}`,
  pin: s('M9.5 2.5l4 4-2 .6-2.6 2.6.3 2.8-1.2 1.2-2.4-2.4L3 13l2.6-2.6-2.4-2.4 1.2-1.2 2.8.3L9.8 4.5z'),
  lock: `<rect x="4" y="7.5" width="8" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/>${s('M5.8 7.5V5.6a2.2 2.2 0 0 1 4.4 0v.6')}`,
  dot: '<circle cx="8" cy="8" r="1.6" fill="currentColor"/>',
  check: s('M3.8 8.2 6.7 11l5.5-6', ' stroke-width="1.6"'),
  copy: `<rect x="5.5" y="5.5" width="8" height="8" rx="1" fill="none" stroke="currentColor"/>${s('M3 10.5V3.6c0-.4.3-.6.6-.6h6.9')}`,
  dragGrip: '<g fill="currentColor" opacity=".55"><circle cx="5" cy="6" r=".9"/><circle cx="8" cy="6" r=".9"/><circle cx="11" cy="6" r=".9"/><circle cx="5" cy="10" r=".9"/><circle cx="8" cy="10" r=".9"/><circle cx="11" cy="10" r=".9"/></g>',
  dropdown: s('M5 6.8 8 9.8l3-3'),

  // Editor types
  view3d: `${s('M8 2.5l5 2.8v5.6L8 13.5 3 10.9V5.3z')}${s('M3 5.3l5 2.8 5-2.8M8 8.1v5.4')}`,
  outliner: `${s('M3 3.5h4M5 3.5v8.5h2.5M5 8h2.5')}<rect x="8.5" y="6.5" width="4.5" height="3" rx=".6" fill="currentColor"/><rect x="8.5" y="10.5" width="4.5" height="3" rx=".6" fill="currentColor"/>`,
  properties: `<rect x="2.5" y="3" width="11" height="4" rx="2" fill="none" stroke="currentColor"/><circle cx="11.5" cy="5" r="1.2" fill="currentColor"/><rect x="2.5" y="9" width="11" height="4" rx="2" fill="currentColor" opacity=".85"/><circle cx="4.5" cy="11" r="1.2" fill="#1d1d1d"/>`,
  timeline: `<circle cx="8" cy="8.5" r="5" fill="none" stroke="currentColor" stroke-width="1.2"/>${s('M8 5.5v3l2 1.5')}${s('M6.5 2h3')}`,

  // Modes and selection modes
  objectMode: `<rect x="3.5" y="3.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="5.5" y="5.5" width="5" height="5" fill="currentColor"/>`,
  editMode: `${s('M3 12.5 8 3.5l5 9z')}<circle cx="3" cy="12.5" r="1.5" fill="currentColor"/><circle cx="8" cy="3.5" r="1.5" fill="currentColor"/><circle cx="13" cy="12.5" r="1.5" fill="currentColor"/>`,
  vertSel: `<rect x="3" y="3" width="10" height="10" fill="none" stroke="currentColor" opacity=".5"/><rect x="1.5" y="11.5" width="3" height="3" fill="currentColor"/>`,
  edgeSel: `<rect x="3" y="3" width="10" height="10" fill="none" stroke="currentColor" opacity=".5"/>${s('M3 13h10', ' stroke-width="2.2"')}`,
  faceSel: `<rect x="3" y="3" width="10" height="10" fill="currentColor" opacity=".25" stroke="currentColor"/><rect x="3" y="7.5" width="10" height="5.5" fill="currentColor"/>`,

  // Viewport header
  orientGlobal: `${s('M4 12.5V3.5M4 12.5h8.5M4 12.5 8 9')}${s('M2.8 4.8 4 3.5l1.2 1.3M11.2 11.3l1.3 1.2-1.3 1.2')}`,
  pivot: `<circle cx="6" cy="10" r="3" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="10.5" cy="5.5" r="2.4" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8.2" cy="7.8" r="1" fill="currentColor"/>`,
  snap: s('M4.5 3v5a3.5 3.5 0 0 0 7 0V3M4.5 5.5h2M9.5 5.5h2', ' stroke-width="1.6"'),
  snapIncrement: `${s('M2.5 12.5h11M4.5 12.5v-3M8 12.5V9.5M11.5 12.5v-3')}<rect x="6" y="3" width="4" height="4" fill="currentColor"/>`,
  proportional: `<circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="8" cy="8" r="2" fill="currentColor"/>`,
  falloff: s('M2 12.5c3.5 0 3.5-9 6-9s2.5 9 6 9'),
  visibility: `${s('M1.8 8.5s2.4-4 6.2-4 6.2 4 6.2 4-2.4 4-6.2 4-6.2-4-6.2-4z')}<circle cx="8" cy="8.5" r="1.9" fill="currentColor"/>${s('M10.5 1.8 12 3.3l1.5-1.5')}`,
  gizmo: `${s('M3.5 12.5 12 4M8 4h4v4')}${s('M3.5 12.5c.5-3 2.4-5.4 5-6.6', ' opacity=".7"')}`,
  overlays: `<circle cx="6" cy="9.5" r="3.6" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="10" cy="6.5" r="3.6" fill="currentColor" opacity=".9"/>`,
  xray: `<rect x="2.5" y="5" width="7.5" height="7.5" fill="none" stroke="currentColor"/><rect x="6" y="2.5" width="7.5" height="7.5" fill="currentColor" opacity=".45" stroke="currentColor"/>`,
  shadeWire: `<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor"/><ellipse cx="8" cy="8" rx="2.4" ry="5.6" fill="none" stroke="currentColor"/>${s('M2.5 8h11')}`,
  shadeSolid: '<circle cx="8" cy="8" r="5.8" fill="currentColor"/>',
  shadeMaterial: `<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor"/>${f('M8 2.4a5.6 5.6 0 0 1 0 11.2z')}<circle cx="5.6" cy="6" r="1.2" fill="currentColor" opacity=".7"/>`,
  shadeRendered: `<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor"/>${f('M8 2.4a5.6 5.6 0 0 1 4 9.6L8 8z')}${f('M8 8 4 12a5.6 5.6 0 0 0 4 1.6z', 'currentColor', ' opacity=".55"')}`,
  options: s('M3 5h10M3 11h10'),

  // Toolbar
  toolSelectBox: `<rect x="2.5" y="2.5" width="10" height="10" fill="none" stroke="${Y}" stroke-dasharray="1.6 1.4" stroke-width="1.1"/>${f('M7.2 6.2l6.3 2.6-2.8.9-.9 2.8z')}`,
  toolCursor: `<circle cx="8" cy="8" r="4.8" fill="none" stroke="#e05555" stroke-width="1.4" stroke-dasharray="2.1 1.7"/><circle cx="8" cy="8" r="4.8" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="1.7 2.1" stroke-dashoffset="2.1"/>${s('M8 1.5v3.5M8 11v3.5M1.5 8H5M11 8h3.5')}`,
  toolMove: `${s('M8 2v12M2 8h12')}${f('M8 1 10 3.6H6zM8 15l2-2.6H6zM1 8l2.6-2v4zM15 8l-2.6-2v4z')}`,
  toolRotate: `${s('M3.2 9.5A5 5 0 0 1 12.6 6')}${s('M12.8 6.5A5 5 0 0 1 3.4 10', ' opacity=".55"')}${f('M13.8 3.6 13.2 7.4 9.8 5.8z')}<rect x="6.2" y="6.2" width="3.6" height="3.6" transform="rotate(45 8 8)" fill="currentColor"/>`,
  toolScale: `<rect x="2.5" y="8" width="5.5" height="5.5" fill="currentColor"/>${s('M7 9l6.5-6.5M9.2 2.5h4.3v4.3')}<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" opacity=".45"/>`,
  toolTransform: `<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor"/><rect x="5.6" y="5.6" width="4.8" height="4.8" fill="currentColor"/>${f('M8 .8 9.6 2.6H6.4zM8 15.2l1.6-1.8H6.4zM.8 8l1.8-1.6v3.2zM15.2 8l-1.8-1.6v3.2z')}`,
  toolAnnotate: `${s('M3 13l1-3.5 7-7 2.5 2.5-7 7z')}${s('M2 14.5c3-1.5 5 .5 8-1', ` stroke="${G}"`)}`,
  toolMeasure: `${s('M2.5 13.5V2.5l11 11z')}${f('M4.5 11.5V8l3.5 3.5z', G)}${s('M2.5 5h1.5M2.5 7.5h1.5M2.5 10h1.5')}`,
  toolAddCube: `${s('M8 5.2l5 2.4v5L8 15l-5-2.4v-5z', ` stroke="${G}"`)}${s('M3 7.6 8 10l5-2.4M8 10v5', ` stroke="${G}"`)}${s('M3.5 1.5v4M1.5 3.5h4', ' stroke-width="1.4"')}`,
  toolExtrude: `${s('M2.5 10.5 8 8l5.5 2.5L8 13z')}${s('M2.5 10.5V6.5L8 4l5.5 2.5v4', ' opacity=".6"')}${f('M8 1 10 3.5H6z', B)}${s('M8 3.5V8', ` stroke="${B}"`)}`,
  toolInset: `<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor"/><rect x="5.3" y="5.3" width="5.4" height="5.4" fill="${B}" opacity=".85"/>${s('M2.5 2.5l2.8 2.8M13.5 2.5l-2.8 2.8M2.5 13.5l2.8-2.8M13.5 13.5l-2.8-2.8')}`,
  toolBevel: `${s('M2.5 13.5v-6l5-5h6v11z')}${s('M2.5 7.5l5-5', ` stroke="${B}" stroke-width="2"`)}`,
  toolLoopCut: `<rect x="2.5" y="3.5" width="11" height="9" fill="none" stroke="currentColor"/>${s('M8 2v12', ` stroke="${Y}" stroke-width="1.6"`)}`,
  toolKnife: `${s('M3 13 12.5 3.5c1 1 1 2.5 0 3.5L6 13.5z')}${s('M3 13l-1.5 1.5')}`,
  toolPolyBuild: `${s('M2.5 12.5 6 4l7.5 2-2 6.5z')}<circle cx="11.5" cy="12.5" r="1.6" fill="${B}"/>`,
  toolSpin: `${s('M8 13.5a5.5 5.5 0 1 1 5.5-5.5')}${f('M13.5 10.5l-2-3h4z')}<rect x="6.5" y="6.5" width="3" height="3" fill="currentColor"/>`,
  toolSmooth: `${s('M1.5 10c2-4 4.5-4 6.5 0s4.5 4 6.5 0', ` stroke="${B}"`)}${s('M1.5 6.5h13', ' opacity=".5" stroke-dasharray="1.5 1.5"')}`,
  toolEdgeSlide: `<rect x="2.5" y="3" width="11" height="10" fill="none" stroke="currentColor" opacity=".6"/>${s('M6 3l1.2 10', ` stroke="${Y}" stroke-width="1.6"`)}${s('M9.5 8h3.5M11.8 6.8 13 8l-1.2 1.2')}`,
  toolShrink: `<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor"/><circle cx="8" cy="8" r="2.6" fill="currentColor"/>${s('M8 1v2.5M8 15v-2.5M1 8h2.5M15 8h-2.5')}`,
  toolShear: `${s('M5 3.5h8.5l-2.5 9H2.5z')}${s('M1.5 15h7M12 1h3', ` stroke="${B}"`)}`,
  toolRip: `${s('M2.5 3.5v9h4l1.5-4.5-1.5-4.5zM13.5 3.5v9h-3.5L11.5 8 10 3.5z')}`,
  toolRandomize: `${s('M2.5 12.5 5 6l3 3.5L11 3l2.5 7')}`,
  toolToSphere: `<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor"/><rect x="5" y="5" width="6" height="6" fill="none" stroke="${B}"/>`,
  // Sculpt Mode (original drawings: a sphere with a stroke, masks in grey, trims with a cut line)
  sculptMode: `<circle cx="8" cy="8.5" r="5" fill="none" stroke="currentColor" stroke-width="1.2"/>${s('M4.5 7.5c1.5-2 5-2 7 .5', ` stroke="${O}"`)}`,
  toolSculptBrush: `<circle cx="8" cy="9" r="4.5" fill="none" stroke="currentColor"/>${s('M3.5 9c2-3 7-3 9 0', ` stroke="${B}" stroke-width="1.6"`)}`,
  toolMask: `<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor"/>${f('M3 8a5 5 0 0 0 10 0z', '#777')}`,
  toolBoxMask: `<rect x="3" y="3.5" width="10" height="9" fill="#777" stroke="currentColor"/>`,
  toolLassoMask: f('M3.5 9c-1-3 2-6 5.5-5.5s4.5 4 3 6-5 3-7 1.5z', '#777', ' stroke="currentColor"'),
  toolLineMask: `${f('M2.5 9.5h11v4h-11z', '#777')}${s('M2.5 9.5h11')}`,
  toolPolylineMask: `${f('M3 12.5 6 5l4 4 3-5v8.5z', '#777')}${s('M3 12.5 6 5l4 4 3-5')}`,
  toolBoxHide: `<rect x="3" y="3.5" width="10" height="9" fill="none" stroke="currentColor" stroke-dasharray="2 1.5"/>`,
  toolFaceSet: `<rect x="3" y="3" width="5" height="5" fill="${G}"/><rect x="8" y="8" width="5" height="5" fill="${O}"/><rect x="3" y="3" width="10" height="10" fill="none" stroke="currentColor"/>`,
  toolBoxTrim: `<rect x="3" y="3.5" width="10" height="9" fill="none" stroke="currentColor"/>${s('M3 3.5l10 9', ` stroke="${R}"`)}`,
  toolLassoTrim: `${s('M3.5 9c-1-3 2-6 5.5-5.5s4.5 4 3 6-5 3-7 1.5z')}${s('M4 12l8-8', ` stroke="${R}"`)}`,
  toolLineTrim: `${s('M3 13 8 3l5 10')}${s('M2 8.5h12', ` stroke="${R}" stroke-width="1.5"`)}`,
  toolLineProject: `${s('M3 6c2 3 3-2 5 1s3-1 5 0')}${s('M2 10.5h12', ` stroke="${B}" stroke-width="1.5"`)}`,
  toolMeshFilter: `<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor"/>${s('M8 3v10M3 8h10', ` stroke="${B}"`)}`,
  toolClothFilter: `${s('M3 4c3 2 7-2 10 0v8c-3-2-7 2-10 0z')}`,
  toolColorFilter: `<circle cx="8" cy="8" r="5" fill="${R}" opacity=".7"/><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor"/>`,
  toolEditFaceSet: `<rect x="3" y="3" width="10" height="10" fill="${G}" opacity=".7"/>${s('M3 8h10M8 3v10')}`,
  toolMaskByColor: `<circle cx="6" cy="8" r="3.5" fill="#777"/><circle cx="10" cy="8" r="3.5" fill="none" stroke="currentColor"/>`,

  // Navigation
  navZoom: `<circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/>${s('M10.3 10.3 14 14', ' stroke-width="1.8"')}${s('M5 7h4M7 5v4')}`,
  navPan: f('M5 7V3.6a1 1 0 0 1 2 0V7V2.6a1 1 0 0 1 2 0V7V3.4a1 1 0 0 1 2 0V8V5.6a1 1 0 0 1 2 0V10c0 3-2 5-4.6 5-2 0-3.2-1-4.2-2.6L2.4 9.2a1 1 0 0 1 1.6-1.1L5 9.4z'),
  navCamera: `<rect x="2" y="6.5" width="8.5" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/>${s('M10.5 8.5l3.5-2v6l-3.5-2')}<circle cx="4.5" cy="4.2" r="1.8" fill="none" stroke="currentColor"/><circle cx="8.3" cy="4.2" r="1.8" fill="none" stroke="currentColor"/>`,
  navGrid: `${s('M2.5 13.5 5 2.5h6l2.5 11zM3.8 8h8.4M8 2.5v11M2.9 11.2h10.2M4.4 5h7.2')}`,

  // Outliner
  sceneCollection: `<rect x="2.5" y="4" width="11" height="9.5" rx="1" fill="none" stroke="currentColor"/>${s('M2.5 7h11')}<rect x="4" y="2.2" width="8" height="1.6" rx=".5" fill="currentColor" opacity=".7"/>`,
  collection: `<rect x="2.5" y="4" width="11" height="9.5" rx="1" fill="none" stroke="currentColor"/>${s('M2.5 7h11')}<rect x="6" y="8.6" width="4" height="1.4" rx=".5" fill="currentColor"/>`,
  objectMesh: `${f('M2.5 3h11L8 14z', O)}${f('M5.2 5h5.6L8 10.6z', '#3a2a1c')}`,
  meshData: `${s('M8 2.5 13.5 12.5h-11z', ` stroke="${G}" stroke-width="1.3"`)}<circle cx="8" cy="2.6" r="1.4" fill="${G}"/><circle cx="2.6" cy="12.5" r="1.4" fill="${G}"/><circle cx="13.4" cy="12.5" r="1.4" fill="${G}"/>`,
  eye: `${s('M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z', ' stroke-width="1.3"')}<circle cx="8" cy="8" r="2.2" fill="currentColor"/>`,
  eyeClosed: `${s('M1.5 7.5s2.5 3.5 6.5 3.5 6.5-3.5 6.5-3.5', ' stroke-width="1.3"')}${s('M4 10.2 3 12M8 11v2M12 10.2l1 1.8')}`,
  camera: `<rect x="2" y="5" width="12" height="8.5" rx="1.5" fill="currentColor"/><circle cx="8" cy="9.2" r="2.6" fill="#282828"/><circle cx="8" cy="9.2" r="1.3" fill="currentColor"/><rect x="5" y="3" width="4" height="2.4" rx=".6" fill="currentColor"/>`,
  checkbox: `<rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="currentColor"/>${s('M5 8.2l2 2 4-4.4', ' stroke="#222" stroke-width="1.8"')}`,
  filter: f('M2 3h12l-4.6 5.2V13l-2.8-1.6V8.2z'),
  wrench: s('M10 2.5a3.4 3.4 0 0 0-3.1 4.6L2.6 11.4a1.4 1.4 0 0 0 2 2l4.3-4.3A3.4 3.4 0 0 0 13.4 6l-2 2-1.9-.5L9 5.6z', ` stroke="${B}" stroke-width="1.3"`),
  material: `<circle cx="8" cy="8" r="5.6" fill="${R}"/><path d="M8 2.4a5.6 5.6 0 0 1 0 11.2z" fill="#a33f3f"/><circle cx="6" cy="6" r="1.3" fill="#fff" opacity=".7"/>`,

  // Properties tabs
  tabTool: `${s('M3 13l5-5', ' stroke-width="1.8"')}${s('M9.5 2.5a3 3 0 0 0-1 4l4 4a1.5 1.5 0 0 0 2-2l-4-4')}${s('M2.5 3.5l2-1 2 2-1 2z')}`,
  tabRender: `<rect x="2" y="4" width="12" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/>${f('M5 2.5h6l1 1.5H4z')}<circle cx="8" cy="8.5" r="2.3" fill="none" stroke="currentColor" stroke-width="1.2"/>`,
  tabOutput: `<rect x="2" y="6" width="12" height="5.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/>${s('M4.5 6V2.5h7V6M4.5 9.5h7v4h-7z')}`,
  tabViewLayer: `<rect x="2" y="2" width="9" height="7" fill="none" stroke="currentColor"/><rect x="5" y="5" width="9" height="7" fill="currentColor" opacity=".35" stroke="currentColor"/><rect x="5" y="9" width="9" height="5" fill="currentColor"/>`,
  tabScene: `${f('M5 2.5 8 9H2z', '#c8c8c8')}<circle cx="11" cy="10.5" r="3" fill="#c8c8c8"/><circle cx="4.5" cy="12" r="2" fill="${R}"/>`,
  tabWorld: `<circle cx="8" cy="8" r="5.8" fill="${R}" opacity=".9"/>${s('M2.5 8h11M8 2.2c-2.4 2.8-2.4 8.8 0 11.6M8 2.2c2.4 2.8 2.4 8.8 0 11.6', ' stroke="#3a1e1e"')}`,
  tabCollection: `<rect x="2.5" y="4" width="11" height="9.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/>${s('M2.5 7h11')}<rect x="6" y="8.6" width="4" height="1.4" rx=".5" fill="currentColor"/>`,
  tabObject: `<rect x="3" y="3" width="10" height="10" fill="none" stroke="${O}" stroke-width="1.4"/><rect x="5.5" y="5.5" width="5" height="5" fill="${O}"/>`,
  tabModifiers: s('M10 2.5a3.4 3.4 0 0 0-3.1 4.6L2.6 11.4a1.4 1.4 0 0 0 2 2l4.3-4.3A3.4 3.4 0 0 0 13.4 6l-2 2-1.9-.5L9 5.6z', ` stroke="${B}" stroke-width="1.5"`),
  tabParticles: `<circle cx="4" cy="11" r="1.6" fill="${B}"/><circle cx="8" cy="6" r="1.6" fill="${B}"/><circle cx="12" cy="10" r="1.6" fill="${B}"/>${s('M4 11c1-3 2-4.5 4-5M8 6c2 .5 3.5 2 4 4', ` stroke="${B}" opacity=".6"`)}`,
  tabPhysics: `<circle cx="8" cy="8" r="2" fill="${B}"/><ellipse cx="8" cy="8" rx="6" ry="2.6" fill="none" stroke="${B}" stroke-width="1.2" transform="rotate(-25 8 8)"/>`,
  tabConstraints: `${s('M6.2 9.8 9.8 6.2', ` stroke="${B}" stroke-width="1.6"`)}<rect x="1.8" y="8.2" width="6" height="6" rx="1.8" transform="rotate(-45 4.8 11.2)" fill="none" stroke="${B}" stroke-width="1.4"/><rect x="8.2" y="1.8" width="6" height="6" rx="1.8" transform="rotate(-45 11.2 4.8)" fill="none" stroke="${B}" stroke-width="1.4"/>`,
  tabData: `${s('M8 2.5 13.5 12.5h-11z', ` stroke="${G}" stroke-width="1.4"`)}<circle cx="8" cy="2.6" r="1.5" fill="${G}"/><circle cx="2.6" cy="12.5" r="1.5" fill="${G}"/><circle cx="13.4" cy="12.5" r="1.5" fill="${G}"/>`,
  tabMaterial: `<circle cx="8" cy="8" r="5.8" fill="${R}"/><path d="M8 2.2a5.8 5.8 0 0 1 0 11.6z" fill="#9c3a3a"/><circle cx="5.8" cy="5.8" r="1.4" fill="#fff" opacity=".75"/>`,
  tabTexture: `<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="${R}" stroke-width="1.2"/><rect x="2.5" y="2.5" width="5.5" height="5.5" fill="${R}"/><rect x="8" y="8" width="5.5" height="5.5" fill="${R}"/>`,

  // Timeline transport
  jumpStart: `${f('M4 3h1.6v10H4z')}${f('M13 3v10L6.5 8z')}`,
  keyPrev: `${f('M3 8l3-3 3 3-3 3z')}${f('M13.5 4v8L9.5 8z')}`,
  playReverse: f('M12.5 3v10L4.5 8z'),
  play: f('M4 3v10l8-5z'),
  keyNext: `${f('M13 8l-3-3-3 3 3 3z')}${f('M2.5 4v8l4-4z')}`,
  jumpEnd: `${f('M12 3h-1.6v10H12z')}${f('M3 3v10l6.5-5z')}`,
  record: '<circle cx="8" cy="8" r="4.2" fill="none" stroke="currentColor" stroke-width="1.4"/>',
  keyframe: f('M8 2.5 13.5 8 8 13.5 2.5 8z', '#e8b33a'),
  stopwatch: `<circle cx="8" cy="9" r="5" fill="none" stroke="currentColor" stroke-width="1.2"/>${s('M8 6v3.2l2 1.2M6.5 2.5h3M8 2.5V4')}`,
  autoKey: s('M3 12.5c1.4-6 3.6-9 5-9s3.6 3 5 9M5.4 9h5.2', ' stroke-width="1.4"'),
  snapPlay: s('M4.5 3v5a3.5 3.5 0 0 0 7 0V3', ' stroke-width="1.6"'),
  info: `<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor"/>${s('M8 7.2v4M8 4.8v.2', ' stroke-width="1.6"')}`,
  undo: s('M6 4.5 3 7.5l3 3M3 7.5h6.5a3.5 3.5 0 0 1 0 7H8'),
  redo: s('M10 4.5l3 3-3 3M13 7.5H6.5a3.5 3.5 0 0 0 0 7H8'),
  add: s('M8 3v10M3 8h10', ' stroke-width="1.4"'),
  mouseLeft: `<rect x="4" y="2" width="8" height="12" rx="4" fill="none" stroke="currentColor"/>${f('M8 2v5H4V6a4 4 0 0 1 4-4z')}`,
  mouseMiddle: `<rect x="4" y="2" width="8" height="12" rx="4" fill="none" stroke="currentColor"/><rect x="7.2" y="3.6" width="1.6" height="3" rx=".8" fill="currentColor"/>`,
  mouseRight: `<rect x="4" y="2" width="8" height="12" rx="4" fill="none" stroke="currentColor"/>${f('M8 2v5h4V6a4 4 0 0 0-4-4z')}`,
};

export const iconNames = Object.keys(ICONS);

/** `<svg>` markup for an icon (16 × 16 view box). Unknown names render an empty box. */
export function icon(name, className = 'bl-icon') {
  return `<svg class="${className}" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
}
