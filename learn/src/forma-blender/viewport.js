import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { editCage } from '../forma-ui/engine-gaps.js';

// Blender-look viewport for the Forma engine. Like the hybrid prototype's viewport, it only
// draws what the engine reports and copies the engine's FormaView matrices (Z-up world), so
// picking and drawing never disagree. On top of that it adds what makes Blender's 3D Viewport
// recognisable: the infinite floor grid with red/green axes, the silhouette outline of selected
// objects (active lighter than selected), the four shading modes, X-ray and the Edit Mode cage
// colours of the default theme.

const DEG = Math.PI / 180;
export const THEME = {
  background: 0x3f3f3f,
  grid: new THREE.Color('#5a5a5a'),
  axisX: new THREE.Color('#ff3352'),
  axisY: new THREE.Color('#8bdc00'),
  active: new THREE.Color('#ffaa40'),
  selected: new THREE.Color('#f15800'),
  wire: new THREE.Color('#000000'),
  wireObject: new THREE.Color('#1a1a1a'),
  vertSelect: new THREE.Color('#ff8500'),
  edgeSelect: new THREE.Color('#ffa000'),
  faceSelect: new THREE.Color('#ffa500'),
};

function objectMatrix({ location, rotation, scale }) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...location),
    // Rotation is stored in radians in the document; meshes() reports it the same way.
    // meshes() gives Euler XYZ in degrees (Forma's storage unit); Blender's XYZ order is Rz·Ry·Rx = three.js 'ZYX'.
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation.map(degrees => degrees * Math.PI / 180), 'ZYX')),
    new THREE.Vector3(...scale),
  );
}

// Infinite floor grid on Z = 0, with Blender's red X and green Y axis lines. The spacing
// follows the camera distance in powers of ten and fades towards the horizon.
function gridMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      uGrid: { value: THEME.grid }, uAxisX: { value: THEME.axisX }, uAxisY: { value: THEME.axisY },
      uCamera: { value: new THREE.Vector3() }, uScale: { value: 1 }, uFade: { value: 60 }, uShowAxes: { value: 1 }, uShowGrid: { value: 1 },
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uGrid, uAxisX, uAxisY, uCamera;
      uniform float uScale, uFade, uShowAxes, uShowGrid;
      varying vec3 vWorld;
      float lines(vec2 p, float spacing) {
        vec2 c = p / spacing;
        vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
        return 1.0 - min(min(g.x, g.y), 1.0);
      }
      void main() {
        vec2 p = vWorld.xy;
        float dist = length(vWorld - uCamera);
        float fade = 1.0 - smoothstep(uFade * 0.25, uFade, dist);
        float minor = lines(p, uScale) * 0.55;
        float major = lines(p, uScale * 10.0) * 0.85;
        float grid = max(minor, major) * uShowGrid;
        vec4 color = vec4(uGrid, grid * fade);
        vec2 w = fwidth(p) * 1.1;
        float ax = (1.0 - smoothstep(0.0, w.y, abs(p.y))) * uShowAxes;   // X axis: y == 0
        float ay = (1.0 - smoothstep(0.0, w.x, abs(p.x))) * uShowAxes;   // Y axis: x == 0
        float axisFade = 1.0 - smoothstep(uFade * 0.5, uFade * 2.0, dist);
        if (ax > 0.01) color = mix(color, vec4(uAxisX, 0.85 * axisFade), ax);
        if (ay > 0.01) color = mix(color, vec4(uAxisY, 0.85 * axisFade), ay);
        if (color.a < 0.004) discard;
        gl_FragColor = color;
      }`,
  });
}

// Full-screen pass that turns the selection mask into Blender's object outline.
function outlineMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uMask: { value: null }, uTexel: { value: new THREE.Vector2() }, uWidth: { value: 1.5 },
      uActive: { value: THEME.active }, uSelected: { value: THEME.selected } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D uMask; uniform vec2 uTexel; uniform float uWidth; uniform vec3 uActive, uSelected;
      varying vec2 vUv;
      void main() {
        float here = texture2D(uMask, vUv).r;
        float best = 0.0;
        for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
          vec2 o = vec2(float(x), float(y));
          if (length(o) > uWidth + 0.01) continue;
          best = max(best, texture2D(uMask, vUv + o * uTexel).r);
        }
        if (best <= here + 0.2) discard;          // inside, or no selected neighbour
        vec3 color = best > 0.75 ? uActive : uSelected;
        gl_FragColor = vec4(color, 1.0);
      }`,
  });
}

export class BlenderViewport {
  constructor(canvas, engine, view) {
    this.engine = engine;
    this.view = view;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor(THEME.background);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera();
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;
    this.settings = { shading: 'SOLID', xray: false, overlays: true, grid: true, axes: true, outline: true, wireframeOverlay: false };

    // Solid mode "studio" lighting: a soft hemisphere plus a key light that follows the camera.
    this.sky = new THREE.HemisphereLight(0xffffff, 0x4a4a4a, 1.3);
    this.sky.position.set(0, 0, 1);
    this.key = new THREE.DirectionalLight(0xffffff, 0.7);
    this.scene.add(this.sky, this.key, this.key.target);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.materials = {
      SOLID: new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.85, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
      MATERIAL: new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.45, metalness: 0, envMapIntensity: 1,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
      WIREFRAME: new THREE.MeshBasicMaterial({ color: THEME.background, transparent: true, opacity: 0.0, depthWrite: true,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    };
    this.materials.RENDERED = this.materials.MATERIAL;

    this.grid = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), gridMaterial());
    this.grid.renderOrder = -1;
    this.grid.frustumCulled = false;
    this.scene.add(this.grid);

    this.objects = new Map();
    this.overlay = new THREE.Group();
    this.overlay.matrixAutoUpdate = false;
    this.scene.add(this.overlay);

    // Outline pass resources.
    this.maskTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.maskMaterials = { none: new THREE.MeshBasicMaterial({ color: 0x000000 }),
      selected: new THREE.MeshBasicMaterial({ color: 0x808080 }), active: new THREE.MeshBasicMaterial({ color: 0xffffff }) };
    this.outlineQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), outlineMaterial());
    this.outlineQuad.frustumCulled = false;
    this.outlineScene = new THREE.Scene();
    this.outlineScene.add(this.outlineQuad);
    this.outlineCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.pixelRatio = 1;
    this.frame = 0;
    this.afterRender = null;
  }

  resize(width, height, pixelRatio) {
    this.pixelRatio = pixelRatio;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.view.updateViewport(width, height, pixelRatio);
    this.maskTarget.setSize(Math.round(width * pixelRatio), Math.round(height * pixelRatio));
    this.outlineQuad.material.uniforms.uTexel.value.set(1 / (width * pixelRatio), 1 / (height * pixelRatio));
    this.outlineQuad.material.uniforms.uWidth.value = Math.max(2, Math.round(pixelRatio * 2));
    this.requestRender();
  }

  configure(settings) {
    Object.assign(this.settings, settings);
    this.applyShading();
    this.syncOverlay();
    this.requestRender();
  }

  applyShading() {
    const { shading, xray } = this.settings;
    const material = this.materials[shading];
    for (const material of Object.values(this.materials)) {
      material.transparent = shading === 'WIREFRAME' || xray;
      if (material !== this.materials.WIREFRAME) {
        material.opacity = xray ? 0.45 : 1;
        material.depthWrite = !xray;
      }
    }
    this.scene.environment = shading === 'MATERIAL' || shading === 'RENDERED' ? this.environment : null;
    this.sky.intensity = shading === 'SOLID' ? 1.3 : 0.35;
    this.key.intensity = shading === 'SOLID' ? 0.7 : 0.6;
    this.renderer.toneMapping = shading === 'MATERIAL' || shading === 'RENDERED' ? THREE.AgXToneMapping : THREE.NoToneMapping;
    for (const entry of this.objects.values()) {
      entry.mesh.material = material;
      if (entry.wire) entry.wire.visible = shading === 'WIREFRAME' || this.settings.wireframeOverlay;
    }
  }

  /** Re-read only what `changes` says changed (engine contract §4). */
  sync(changes) {
    const all = !changes;
    if (all || changes.has('geometry') || changes.has('transform') || changes.has('objects')) this.syncMeshes({ editGeometry: all || changes.has('geometry') });
    if (all || ['selection', 'mode', 'geometry', 'transform', 'objects'].some(change => changes.has(change))) this.syncOverlay();
    this.requestRender();
  }

  syncMeshes({ editGeometry = false } = {}) {
    const seen = new Set();
    // A TransformSession in Edit Mode rewrites meshes()[i].positions in place and keeps the same
    // array, so comparing references misses it (finding in docs/ui/forma-blender-ui.md). Re-upload
    // the objects being edited whenever geometry changed in Edit Mode.
    // Sculpt strokes also move vertices in place (only vertex arrays change), so the same applies.
    const editing = editGeometry && ['EDIT', 'SCULPT'].includes(this.engine.snapshot().mode);
    const shading = this.settings.shading;
    for (const item of this.engine.meshes()) {
      seen.add(item.name);
      let entry = this.objects.get(item.name);
      if (!entry) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.materials[shading]);
        mesh.matrixAutoUpdate = false;
        this.scene.add(mesh);
        entry = { mesh, wire: null };
        this.objects.set(item.name, entry);
      }
      // Arrays are reused by reference while an object is unchanged: upload only new ones.
      if ((editing && item.selected) || entry.positions !== item.positions || entry.indices !== item.indices || entry.normals !== item.normals) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(item.positions), 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(item.normals), 3));
        geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(item.indices), 1));
        geometry.computeBoundingSphere();
        entry.mesh.geometry.dispose();
        entry.mesh.geometry = geometry;
        Object.assign(entry, { positions: item.positions, indices: item.indices, normals: item.normals });
        if (entry.wire) { entry.mesh.remove(entry.wire); entry.wire.geometry.dispose(); }
        // Wireframe shading shows mesh edges, not the triangulation: drop coplanar diagonals.
        entry.wire = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 1), new THREE.LineBasicMaterial({ color: THEME.wireObject }));
        entry.wire.visible = shading === 'WIREFRAME' || this.settings.wireframeOverlay;
        entry.mesh.add(entry.wire);
      }
      entry.mesh.matrix.copy(objectMatrix(item));
      entry.mesh.matrixWorldNeedsUpdate = true;
      entry.selected = item.selected;
      entry.active = item.active;
      entry.location = item.location;
      entry.wire.material.color.copy(shading === 'WIREFRAME' && item.selected ? (item.active ? THEME.active : THEME.selected) : THEME.wireObject);
    }
    for (const [name, entry] of this.objects) if (!seen.has(name)) {
      this.scene.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      entry.wire?.geometry.dispose();
      this.objects.delete(name);
    }
  }

  syncOverlay() {
    for (const child of [...this.overlay.children]) { this.overlay.remove(child); child.geometry.dispose(); child.material.dispose(); }
    if (!this.settings.overlays) return;
    if (this.engine.snapshot().mode === 'SCULPT') { this.syncMaskOverlay(); return; }
    const cage = editCage(this.engine);
    const selection = this.engine.editOverlay();
    const owner = cage && this.objects.get(cage.object);
    if (!cage || !selection || !owner) return;
    this.overlay.matrix.copy(owner.mesh.matrix);
    this.overlay.matrixWorldNeedsUpdate = true;
    const xray = this.settings.xray || this.settings.shading === 'WIREFRAME';

    const verts = new Set(selection.vertices), edges = new Set(selection.edges), faces = new Set(selection.faces);
    const point = index => cage.verts[index];

    // Selected faces: translucent orange fill (fan triangulation).
    const fill = [];
    cage.faces.forEach((cycle, index) => {
      if (!faces.has(index)) return;
      for (let i = 1; i < cycle.length - 1; i++) fill.push(...point(cycle[0]), ...point(cycle[i]), ...point(cycle[i + 1]));
    });
    if (fill.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(fill, 3));
      this.overlay.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: THEME.faceSelect, transparent: true,
        opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, depthTest: !xray,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
    }

    // Edges: black, selected ones orange. In vertex mode Blender blends the colour along the edge.
    const edgePositions = [], edgeColors = [];
    cage.edges.forEach(([a, b], index) => {
      const color = edges.has(index) ? THEME.edgeSelect : THEME.wire;
      const colorA = selection.selectMode === 'VERT' && verts.has(a) ? THEME.edgeSelect : color;
      const colorB = selection.selectMode === 'VERT' && verts.has(b) ? THEME.edgeSelect : color;
      edgePositions.push(...point(a), ...point(b));
      edgeColors.push(colorA.r, colorA.g, colorA.b, colorB.r, colorB.g, colorB.b);
    });
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
    edgeGeometry.setAttribute('color', new THREE.Float32BufferAttribute(edgeColors, 3));
    const edgeLines = new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: !xray }));
    edgeLines.renderOrder = 2;
    this.overlay.add(edgeLines);

    const points = (positions, colors, size) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      const node = new THREE.Points(geometry, new THREE.PointsMaterial({ size: size * this.pixelRatio, sizeAttenuation: false, vertexColors: true, depthTest: !xray }));
      node.renderOrder = 3;
      this.overlay.add(node);
    };
    if (selection.selectMode === 'VERT') {
      const positions = [], colors = [];
      cage.verts.forEach((position, index) => {
        const color = verts.has(index) ? THEME.vertSelect : THEME.wire;
        positions.push(...position);
        colors.push(color.r, color.g, color.b);
      });
      points(positions, colors, 5);
    } else if (selection.selectMode === 'FACE') {
      // Face dots at face centres, like Blender's face select mode.
      const positions = [], colors = [];
      cage.faces.forEach((cycle, index) => {
        const center = [0, 0, 0];
        for (const v of cycle) for (let k = 0; k < 3; k++) center[k] += point(v)[k] / cycle.length;
        const color = faces.has(index) ? THEME.vertSelect : THEME.wire;
        positions.push(...center);
        colors.push(color.r, color.g, color.b);
      });
      points(positions, colors, 4);
    }
  }

  /** Sculpt Mode: masked areas are drawn darker, like Blender's mask overlay (opacity 0.75). */
  syncMaskOverlay() {
    const data = this.engine.sculptOverlay();
    if (!data || !data.mask.some(value => value > 0)) return;
    this.overlay.matrix.identity(); // sculptOverlay() is in world space
    this.overlay.matrixWorldNeedsUpdate = true;
    const colors = new Float32Array(data.mask.length * 4);
    data.mask.forEach((value, index) => { colors[index * 4 + 3] = Math.min(1, Math.max(0, value)) * 0.75; });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    mesh.renderOrder = 1;
    this.overlay.add(mesh);
  }

  syncCamera() {
    const viewMatrix = this.view.getViewMatrix();
    this.camera.matrixWorldInverse.copy(viewMatrix);
    this.camera.matrixWorld.copy(viewMatrix).invert();
    this.camera.projectionMatrix.copy(this.view.getProjectionMatrix());
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    const eye = new THREE.Vector3().setFromMatrixPosition(this.camera.matrixWorld);
    // Key light from above-left of the camera, as in Blender's default studio light.
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.key.position.copy(eye).addScaledVector(right, -this.view.state.distance * 0.5).add(new THREE.Vector3(0, 0, this.view.state.distance));
    this.key.target.position.copy(new THREE.Vector3(...this.view.state.pivot));
    this.key.target.updateMatrixWorld();
    const uniforms = this.grid.material.uniforms;
    uniforms.uCamera.value.copy(eye);
    const reach = this.view.state.projection === 'ORTHO' ? this.view.state.orthoScale : this.view.state.distance;
    uniforms.uScale.value = 10 ** Math.floor(Math.log10(Math.max(reach, 0.1) / 3));
    uniforms.uFade.value = Math.max(30, reach * 8);
    // Like Blender, the floor is hidden in side orthographic views (only the axis line stays).
    const sideOrtho = this.view.state.projection === 'ORTHO' && Math.abs(this.view.state.elevation) < 1;
    uniforms.uShowGrid.value = this.settings.overlays && this.settings.grid && !sideOrtho ? 1 : 0;
    uniforms.uShowAxes.value = this.settings.overlays && this.settings.axes ? 1 : 0;
  }

  renderOutline() {
    // Edit and Sculpt Mode don't outline the object being edited.
    const edit = ['EDIT', 'SCULPT'].includes(this.engine.snapshot().mode);
    const selected = [...this.objects.values()].filter(entry => entry.selected && !(edit && entry.active));
    if (!selected.length || !this.settings.overlays || !this.settings.outline) return;
    const saved = new Map();
    for (const entry of this.objects.values()) {
      saved.set(entry, entry.mesh.material);
      entry.mesh.material = !entry.selected || (edit && entry.active) ? this.maskMaterials.none
        : entry.active ? this.maskMaterials.active : this.maskMaterials.selected;
      if (entry.wire) { entry.wireVisible = entry.wire.visible; entry.wire.visible = false; }
    }
    const hidden = [this.grid, this.overlay, this.sky, this.key];
    const visibility = hidden.map(node => node.visible);
    for (const node of hidden) node.visible = false;
    const clear = this.renderer.getClearColor(new THREE.Color());
    const background = this.scene.background, environment = this.scene.environment, tone = this.renderer.toneMapping;
    this.scene.environment = null;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setRenderTarget(this.maskTarget);
    this.renderer.setClearColor(0x000000);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(clear);
    this.scene.background = background;
    this.scene.environment = environment;
    this.renderer.toneMapping = tone;
    hidden.forEach((node, index) => { node.visible = visibility[index]; });
    for (const [entry, material] of saved) {
      entry.mesh.material = material;
      if (entry.wire) entry.wire.visible = entry.wireVisible;
    }
    this.outlineQuad.material.uniforms.uMask.value = this.maskTarget.texture;
    const autoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.render(this.outlineScene, this.outlineCamera);
    this.renderer.autoClear = autoClear;
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.syncCamera();
      this.renderer.render(this.scene, this.camera);
      if (this.settings.shading !== 'WIREFRAME') this.renderOutline();
      this.afterRender?.();
    });
  }

  /** Screen positions of object origins, for the 2D overlay. */
  origins() {
    return [...this.objects.entries()].map(([name, entry]) => ({ name, location: entry.location, selected: entry.selected, active: entry.active }));
  }
}

export const radiansToDegrees = value => value / DEG;
