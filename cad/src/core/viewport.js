// Touch-first 3D viewport for engine display meshes. Z is up and units are millimetres, as in the
// engine. It knows nothing about commands: it draws bodies, turns taps into picks (a world point
// on a face or an edge, which is what the engine's `faces` / `edges` / `position` take) and shows
// what is selected.
import * as THREE from 'three';

const CREASE_DEG = 25;          // mesh edges sharper than this are drawn and pickable
const EDGE_PICK_PX = 18;        // a tap this close to a drawn edge picks the edge
const TAP_MOVE_PX = 10;
const TAP_MS = 350;

const COLORS = {
  body: 0xb9c2cc, edge: 0x1d2329, face: 0x2f8cff, edgeSel: 0xff7a1a, hover: 0x56a8ff,
  grid: 0xc9d1d9, gridMain: 0x9aa6b2, sketch: 0x2f8cff,
};

export class Viewport extends EventTarget {
  constructor(canvas) {
    super();
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000);
    this.camera.up.set(0, 0, 1);
    this.target = new THREE.Vector3(0, 0, 0);
    this.spherical = { radius: 180, theta: -Math.PI / 4, phi: Math.PI / 3 }; // theta around Z, phi from +Z

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a939c, 1.6));
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.6);
    this.camera.add(this.keyLight);
    this.keyLight.position.set(0.4, 0.8, 1);
    this.scene.add(this.camera);

    this.grid = makeGrid(200, 10);
    this.scene.add(this.grid);
    this.bodies = new THREE.Group();
    this.overlay = new THREE.Group();
    this.sketchLayer = new THREE.Group();
    this.scene.add(this.bodies, this.overlay, this.sketchLayer);

    this.raycaster = new THREE.Raycaster();
    this.selection = [];
    this.#bindInput();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  // ---------- meshes ----------

  setMeshes(meshes) {
    // Triangle and segment numbers belong to the old meshes: find the picks again by their point.
    for (const pick of this.selection) { delete pick.triangle; delete pick.segments; }
    for (const child of [...this.bodies.children]) { child.geometry?.dispose(); child.children.forEach(c => c.geometry?.dispose()); }
    this.bodies.clear();
    for (const mesh of meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      geometry.computeBoundingSphere();
      const material = new THREE.MeshStandardMaterial({ color: COLORS.body, roughness: 0.55, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      const object = new THREE.Mesh(geometry, material);
      object.name = mesh.name;
      object.userData.body = mesh.name;
      const edges = new THREE.EdgesGeometry(geometry, CREASE_DEG);
      const lines = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: COLORS.edge }));
      lines.raycast = () => {};
      object.add(lines);
      object.userData.edges = edges;
      this.bodies.add(object);
    }
    this.#refreshSelection();
    this.requestRender();
  }

  bounds() {
    const box = new THREE.Box3();
    for (const object of this.bodies.children) box.expandByObject(object);
    return box;
  }

  fit(animate = true) {
    const box = this.bounds();
    if (box.isEmpty()) box.set(new THREE.Vector3(-40, -40, 0), new THREE.Vector3(40, 40, 20));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // A phone held upright has the narrower angle across: fit to whichever is smaller.
    const halfV = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const halfH = Math.atan(Math.tan(halfV) * this.camera.aspect);
    const radius = Math.max(sphere.radius, 5) / Math.sin(Math.min(halfV, halfH)) * 1.1;
    this.#animateTo(sphere.center, radius, animate);
  }

  /** Look straight at a plane: 'top' | 'front' | 'right' | 'iso' or a normal [x,y,z]. */
  view(name) {
    const views = { top: [-Math.PI / 2, 0.0001], front: [-Math.PI / 2, Math.PI / 2], right: [0, Math.PI / 2], iso: [-Math.PI / 4, Math.PI / 3] };
    let [theta, phi] = views[name] ?? [];
    if (Array.isArray(name)) {
      const n = new THREE.Vector3(...name).normalize();
      phi = Math.max(0.0001, Math.acos(THREE.MathUtils.clamp(n.z, -1, 1)));
      // Straight down or up: keep +X to the right and +Y up on screen.
      theta = Math.abs(n.z) > 0.999 ? -Math.PI / 2 : Math.atan2(n.y, n.x);
      if (n.z < -0.999) phi = Math.PI - 0.0001;
    }
    if (theta === undefined) return;
    this.spherical.theta = theta;
    this.spherical.phi = phi;
    this.#updateCamera();
  }

  // ---------- picking ----------

  /**
   * Turn a tap into a pick. mode 'face' | 'edge' | 'auto' (an edge when the tap is near one,
   * otherwise the face). Returns null or { kind, body, point: [x,y,z], normal?, key }.
   */
  pick(clientX, clientY, mode = 'auto') {
    const ndc = this.#ndc(clientX, clientY);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.bodies.children, false);
    const hit = hits[0];
    if (mode !== 'face') {
      const edge = this.#nearestEdge(clientX, clientY, hit);
      if (edge) return edge;
      if (mode === 'edge') return null;
    }
    if (!hit) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    const tri = hit.faceIndex;
    return { kind: 'face', body: hit.object.userData.body, point: round3(hit.point), normal: round3(normal), key: `${hit.object.userData.body}:f:${faceRegionKey(hit.object, tri)}`, triangle: tri };
  }

  /** World point → canvas pixels { x, y, visible } (visible: in front of the camera). */
  project(point) {
    const v = new THREE.Vector3(...point).project(this.camera);
    const { clientWidth: w, clientHeight: h } = this.canvas;
    return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, visible: v.z > -1 && v.z < 1 };
  }

  /** World point where a tap meets a plane through `origin` with `normal`. */
  pickPlane(clientX, clientY, origin, normal) {
    this.raycaster.setFromCamera(this.#ndc(clientX, clientY), this.camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...normal).normalize(), new THREE.Vector3(...origin));
    const point = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    return point ? point.toArray() : null;
  }

  #nearestEdge(clientX, clientY, hit) {
    const rect = this.canvas.getBoundingClientRect();
    const tap = new THREE.Vector2(clientX - rect.left, clientY - rect.top);
    let best = null;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), sa = new THREE.Vector2(), sb = new THREE.Vector2();
    for (const object of this.bodies.children) {
      const positions = object.userData.edges.attributes.position.array;
      for (let i = 0; i < positions.length; i += 6) {
        a.fromArray(positions, i).applyMatrix4(object.matrixWorld);
        b.fromArray(positions, i + 3).applyMatrix4(object.matrixWorld);
        if (!this.#toScreen(a, sa, rect) || !this.#toScreen(b, sb, rect)) continue;
        const { distance, t } = segmentDistance(tap, sa, sb);
        if (distance > EDGE_PICK_PX || (best && distance >= best.distance)) continue;
        const point = a.clone().lerp(b, t);
        if (!this.#visible(point, hit)) continue;
        best = { distance, object, segment: i / 6, point };
      }
    }
    if (!best) return null;
    const chain = edgeChain(best.object, best.segment);
    return { kind: 'edge', body: best.object.userData.body, point: round3(best.point), key: `${best.object.userData.body}:e:${chain.key}`, segments: chain.segments };
  }

  #visible(point, hit) {
    const toPoint = point.clone().sub(this.camera.position);
    const distance = toPoint.length();
    this.raycaster.set(this.camera.position, toPoint.normalize());
    const first = this.raycaster.intersectObjects(this.bodies.children, false)[0];
    return !first || first.distance > distance - Math.max(0.5, distance * 0.004);
  }

  #toScreen(v, out, rect) {
    const p = v.clone().project(this.camera);
    if (p.z < -1 || p.z > 1) return false;
    out.set((p.x + 1) / 2 * rect.width, (1 - p.y) / 2 * rect.height);
    return true;
  }

  #ndc(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }

  // ---------- selection display ----------

  /** picks: results of pick(). Faces fill blue, edges turn orange. */
  setSelection(picks) {
    this.selection = picks;
    this.#refreshSelection();
  }

  #refreshSelection() {
    for (const child of [...this.overlay.children]) child.geometry?.dispose();
    this.overlay.clear();
    for (const pick of this.selection) {
      const object = this.bodies.getObjectByName(pick.body);
      if (!object) continue;
      if (pick.kind === 'face') {
        const tri = nearestTriangle(object, pick.point, pick.triangle);
        if (tri < 0) continue;
        const geometry = faceRegionGeometry(object, tri);
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: COLORS.face, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
        mesh.raycast = () => {};
        this.overlay.add(mesh);
      } else if (pick.kind === 'edge') {
        const segments = pick.segments ?? edgeChain(object, nearestSegment(object, pick.point)).segments;
        const positions = object.userData.edges.attributes.position.array;
        const pts = [];
        for (const s of segments) pts.push(...positions.slice(s * 6, s * 6 + 6));
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: COLORS.edgeSel, depthTest: false }));
        lines.renderOrder = 10;
        this.overlay.add(lines);
        const dot = new THREE.Mesh(new THREE.SphereGeometry(this.spherical.radius * 0.006, 12, 8), new THREE.MeshBasicMaterial({ color: COLORS.edgeSel, depthTest: false }));
        dot.position.set(...pick.point);
        dot.renderOrder = 11;
        this.overlay.add(dot);
      }
    }
    this.requestRender();
  }

  // ---------- sketch overlay ----------

  /** Show a sketch plane (origin, normal, xDir) with a grid, and 2D polylines in it. */
  showSketch(plane, polylines = []) {
    for (const child of [...this.sketchLayer.children]) child.geometry?.dispose();
    this.sketchLayer.clear();
    if (!plane) { this.grid.visible = true; this.requestRender(); return; }
    this.grid.visible = false;
    const frame = planeFrame(plane);
    const grid = makeGrid(200, 10, COLORS.sketch, 0.25);
    grid.matrixAutoUpdate = false;
    grid.matrix.copy(frame);
    this.sketchLayer.add(grid);
    for (const line of polylines) {
      const pts = line.points.map(([x, y]) => new THREE.Vector3(x, y, 0.05).applyMatrix4(frame));
      const geometry = new THREE.BufferGeometry().setFromPoints(line.closed ? [...pts, pts[0]] : pts);
      const object = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: line.color ?? COLORS.sketch, depthTest: false }));
      object.renderOrder = 12;
      this.sketchLayer.add(object);
    }
    this.requestRender();
  }

  /** World point → sketch 2D coordinates on `plane`. */
  toSketch(plane, point) {
    const inverse = planeFrame(plane).invert();
    const v = new THREE.Vector3(...point).applyMatrix4(inverse);
    return [round(v.x), round(v.y)];
  }

  // ---------- camera and input ----------

  #bindInput() {
    const pointers = new Map();
    let gesture = null;
    const el = this.canvas;
    el.style.touchAction = 'none';
    el.addEventListener('contextmenu', e => e.preventDefault());

    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), button: e.button });
      gesture = pointers.size === 1 ? { kind: 'one', moved: false } : { kind: 'two', ...twoFinger(pointers) };
    });
    el.addEventListener('pointermove', e => {
      const p = pointers.get(e.pointerId);
      if (!p) { this.dispatchEvent(new CustomEvent('hover', { detail: { x: e.clientX, y: e.clientY } })); return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (gesture?.kind === 'one') {
        if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > TAP_MOVE_PX) gesture.moved = true;
        if (!gesture.moved) return;
        // panOnly: a 2D editor (a sketch seen face on) pans with one finger instead of orbiting.
        if (this.panOnly || p.button === 2 || p.button === 1 || e.shiftKey) this.#pan(dx, dy);
        else this.#orbit(dx, dy);
      } else if (gesture?.kind === 'two' && pointers.size >= 2) {
        const now = twoFinger(pointers);
        this.#zoom(gesture.distance / now.distance);
        this.#pan(now.cx - gesture.cx, now.cy - gesture.cy);
        Object.assign(gesture, now);
      }
    });
    const end = e => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      pointers.delete(e.pointerId);
      if (gesture?.kind === 'one' && !gesture.moved && performance.now() - p.t0 < TAP_MS && e.type === 'pointerup') {
        const now = performance.now();
        const double = this.lastTap && now - this.lastTap.t < 320 && Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 30;
        this.lastTap = { t: now, x: e.clientX, y: e.clientY };
        // Every tap is a tap (a sketch takes points in quick succession); a second one close by is
        // also a double tap.
        this.dispatchEvent(new CustomEvent('tap', { detail: { x: e.clientX, y: e.clientY } }));
        if (double) this.dispatchEvent(new CustomEvent('doubletap', { detail: { x: e.clientX, y: e.clientY } }));
      }
      if (pointers.size === 1) gesture = { kind: 'one', moved: true };
      else if (pointers.size === 0) gesture = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', e => { e.preventDefault(); this.#zoom(Math.exp(e.deltaY * 0.0015)); }, { passive: false });
  }

  #orbit(dx, dy) {
    this.spherical.theta -= dx * 0.008;
    this.spherical.phi = THREE.MathUtils.clamp(this.spherical.phi - dy * 0.008, 0.0001, Math.PI - 0.0001);
    this.#updateCamera();
  }

  #pan(dx, dy) {
    const rect = this.canvas.getBoundingClientRect();
    const scale = 2 * this.spherical.radius * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / rect.height;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
    this.target.addScaledVector(right, -dx * scale).addScaledVector(up, dy * scale);
    this.#updateCamera();
  }

  #zoom(factor) {
    this.spherical.radius = THREE.MathUtils.clamp(this.spherical.radius * factor, 1, 50000);
    this.#updateCamera();
  }

  #animateTo(center, radius, animate) {
    const from = { target: this.target.clone(), radius: this.spherical.radius };
    if (!animate) { this.target.copy(center); this.spherical.radius = radius; this.#updateCamera(); return; }
    const started = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - started) / 260);
      const k = 1 - (1 - t) ** 3;
      this.target.lerpVectors(from.target, center, k);
      this.spherical.radius = from.radius + (radius - from.radius) * k;
      this.#updateCamera();
      if (t < 1) requestAnimationFrame(step);
    };
    step();
  }

  #updateCamera() {
    const { radius, theta, phi } = this.spherical;
    this.camera.position.set(
      this.target.x + radius * Math.sin(phi) * Math.cos(theta),
      this.target.y + radius * Math.sin(phi) * Math.sin(theta),
      this.target.z + radius * Math.cos(phi),
    );
    this.camera.near = Math.max(0.05, radius / 500);
    this.camera.far = radius * 50;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
    this.requestRender();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.#updateCamera();
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer.render(this.scene, this.camera);
      // Overlays drawn in screen space (labels, a view cube) follow the camera from here.
      this.dispatchEvent(new Event('render'));
    });
  }

  dispose() {
    this.resizeObserver.disconnect();
    this.renderer.dispose();
  }
}

// ---------- geometry helpers ----------

function makeGrid(size, step, color = COLORS.grid, opacity = 1) {
  const grid = new THREE.GridHelper(size, size / step, COLORS.gridMain, color);
  grid.rotation.x = Math.PI / 2; // XY plane, Z up
  grid.material.transparent = opacity < 1;
  grid.material.opacity = opacity;
  grid.material.depthWrite = false;
  grid.raycast = () => {};
  const wrapper = new THREE.Group();
  wrapper.add(grid);
  return wrapper;
}

/** plane: { origin: [x,y,z], normal: [x,y,z], xDir: [x,y,z] } → local-to-world matrix. */
export function planeFrame(plane) {
  const z = new THREE.Vector3(...plane.normal).normalize();
  const x = new THREE.Vector3(...plane.xDir).normalize();
  const y = new THREE.Vector3().crossVectors(z, x).normalize();
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(new THREE.Vector3(...plane.origin));
}

/**
 * The engine's named sketch planes (sketch.create's documentation): sketch (x, y) runs along world
 * (+X, +Y) on XY, (+X, -Z) on XZ and (+Y, +Z) on YZ. Each frame's normal is x × y.
 */
export const NAMED_PLANES = {
  XY: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] },
  XZ: { origin: [0, 0, 0], normal: [0, 1, 0], xDir: [1, 0, 0] },
  YZ: { origin: [0, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] },
};

function segmentDistance(p, a, b) {
  const ab = b.clone().sub(a);
  const len2 = ab.lengthSq();
  const t = len2 ? THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / len2, 0, 1) : 0;
  return { distance: a.clone().addScaledVector(ab, t).distanceTo(p), t };
}

function twoFinger(pointers) {
  const [a, b] = [...pointers.values()];
  return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
}

const round = v => Math.round(v * 1000) / 1000;
const round3 = v => [round(v.x), round(v.y), round(v.z)];

// Welded topology of a display mesh, built once per body: triangle neighbours across smooth
// edges (a crease stops them), so a flood fill finds the region of one B-rep face.
function topology(object) {
  if (object.userData.topology) return object.userData.topology;
  const position = object.geometry.attributes.position.array;
  const index = object.geometry.index.array;
  const weld = new Map(), ids = new Uint32Array(position.length / 3);
  for (let v = 0; v < ids.length; v++) {
    const key = `${Math.round(position[v * 3] * 1e3)},${Math.round(position[v * 3 + 1] * 1e3)},${Math.round(position[v * 3 + 2] * 1e3)}`;
    if (!weld.has(key)) weld.set(key, weld.size);
    ids[v] = weld.get(key);
  }
  const triangles = index.length / 3;
  const normals = new Float32Array(triangles * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < triangles; t++) {
    a.fromArray(position, index[t * 3] * 3); b.fromArray(position, index[t * 3 + 1] * 3); c.fromArray(position, index[t * 3 + 2] * 3);
    const n = b.sub(a).cross(c.sub(a)).normalize();
    normals.set([n.x, n.y, n.z], t * 3);
  }
  const edgeTris = new Map();
  for (let t = 0; t < triangles; t++) {
    for (let k = 0; k < 3; k++) {
      const i = ids[index[t * 3 + k]], j = ids[index[t * 3 + (k + 1) % 3]];
      const key = i < j ? `${i}_${j}` : `${j}_${i}`;
      (edgeTris.get(key) ?? edgeTris.set(key, []).get(key)).push(t);
    }
  }
  const cos = Math.cos(THREE.MathUtils.degToRad(CREASE_DEG));
  const neighbours = Array.from({ length: triangles }, () => []);
  for (const list of edgeTris.values()) {
    if (list.length !== 2) continue;
    const [s, t] = list;
    const dot = normals[s * 3] * normals[t * 3] + normals[s * 3 + 1] * normals[t * 3 + 1] + normals[s * 3 + 2] * normals[t * 3 + 2];
    if (dot >= cos) { neighbours[s].push(t); neighbours[t].push(s); }
  }
  return (object.userData.topology = { neighbours, regions: new Int32Array(triangles).fill(-1) });
}

function faceRegion(object, tri) {
  const topo = topology(object);
  if (topo.regions[tri] >= 0) return topo.regions[tri];
  const id = tri;
  const stack = [tri];
  topo.regions[tri] = id;
  while (stack.length) {
    const t = stack.pop();
    for (const n of topo.neighbours[t]) if (topo.regions[n] < 0) { topo.regions[n] = id; stack.push(n); }
  }
  return id;
}

function faceRegionKey(object, tri) { return faceRegion(object, tri); }

function faceRegionGeometry(object, tri) {
  const region = faceRegion(object, tri);
  const { regions } = topology(object);
  const position = object.geometry.attributes.position.array;
  const index = object.geometry.index.array;
  const pts = [];
  for (let t = 0; t < regions.length; t++) {
    if (regions[t] !== region) continue;
    for (let k = 0; k < 3; k++) pts.push(position[index[t * 3 + k] * 3], position[index[t * 3 + k] * 3 + 1], position[index[t * 3 + k] * 3 + 2]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return geometry;
}

function nearestTriangle(object, point, hint) {
  const index = object.geometry.index?.array;
  if (!index) return -1;
  if (hint !== undefined && hint < index.length / 3) return hint;
  const position = object.geometry.attributes.position.array;
  const p = new THREE.Vector3(...point), tri = new THREE.Triangle(), q = new THREE.Vector3();
  let best = -1, bestD = Infinity;
  for (let t = 0; t < index.length / 3; t++) {
    tri.a.fromArray(position, index[t * 3] * 3); tri.b.fromArray(position, index[t * 3 + 1] * 3); tri.c.fromArray(position, index[t * 3 + 2] * 3);
    const d = tri.closestPointToPoint(p, q).distanceToSquared(p);
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}

function nearestSegment(object, point) {
  const positions = object.userData.edges.attributes.position.array;
  const p = new THREE.Vector3(...point), line = new THREE.Line3(), q = new THREE.Vector3();
  let best = 0, bestD = Infinity;
  for (let i = 0; i < positions.length; i += 6) {
    line.start.fromArray(positions, i); line.end.fromArray(positions, i + 3);
    const d = line.closestPointToPoint(p, true, q).distanceToSquared(p);
    if (d < bestD) { bestD = d; best = i / 6; }
  }
  return best;
}

// The run of drawn segments that makes one B-rep edge: walk through vertices shared by exactly two
// segments while the turn stays gentle (an arc), stop at corners and branch points.
function edgeChain(object, start) {
  const positions = object.userData.edges.attributes.position.array;
  const count = positions.length / 6;
  if (!object.userData.edgeGraph) {
    const keyOf = i => `${Math.round(positions[i] * 1e3)},${Math.round(positions[i + 1] * 1e3)},${Math.round(positions[i + 2] * 1e3)}`;
    const at = new Map(), ends = [];
    for (let s = 0; s < count; s++) {
      const e = [keyOf(s * 6), keyOf(s * 6 + 3)];
      ends.push(e);
      for (const k of e) (at.get(k) ?? at.set(k, []).get(k)).push(s);
    }
    object.userData.edgeGraph = { at, ends };
  }
  const { at, ends } = object.userData.edgeGraph;
  const dir = s => new THREE.Vector3().fromArray(positions, s * 6 + 3).sub(new THREE.Vector3().fromArray(positions, s * 6)).normalize();
  const seen = new Set([start]);
  const walk = (segment, vertex) => {
    let s = segment, v = vertex;
    for (;;) {
      const next = (at.get(v) ?? []).filter(n => n !== s);
      if (next.length !== 1 || seen.has(next[0])) return;
      const n = next[0];
      if (Math.abs(dir(s).dot(dir(n))) < Math.cos(THREE.MathUtils.degToRad(40))) return;
      seen.add(n);
      v = ends[n][0] === v ? ends[n][1] : ends[n][0];
      s = n;
    }
  };
  walk(start, ends[start][0]);
  walk(start, ends[start][1]);
  const segments = [...seen].sort((a, b) => a - b);
  return { segments, key: segments[0] };
}
