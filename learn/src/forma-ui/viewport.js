import * as THREE from 'three';
import { editCage } from './engine-gaps.js';

// Draws what the engine reports, in the engine's own Z-up world and camera (contract §3.2).
// The engine's FormaView owns the camera; three.js only copies its matrices, so picking and
// drawing can never disagree.

const DEG = Math.PI / 180;
const SELECT = new THREE.Color('#ffa94d');
const SELECT_DIM = new THREE.Color('#d9822b');
const WIRE = new THREE.Color('#15161a');

function objectMatrix({ location, rotation, scale }) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...location),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation.map(v => v * DEG), 'ZYX')),
    new THREE.Vector3(...scale),
  );
}

function floor() {
  const group = new THREE.Group();
  const grid = new THREE.GridHelper(40, 40, 0x55585e, 0x45474c);
  grid.rotateX(Math.PI / 2);
  group.add(grid);
  const axes = new THREE.BufferGeometry();
  axes.setAttribute('position', new THREE.Float32BufferAttribute([-20, 0, 0, 20, 0, 0, 0, -20, 0, 0, 20, 0], 3));
  axes.setAttribute('color', new THREE.Float32BufferAttribute([0.8, 0.33, 0.3, 0.8, 0.33, 0.3, 0.45, 0.65, 0.3, 0.45, 0.65, 0.3], 3));
  group.add(new THREE.LineSegments(axes, new THREE.LineBasicMaterial({ vertexColors: true })));
  return group;
}

export class Viewport {
  constructor(canvas, engine, view) {
    this.engine = engine;
    this.view = view;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor(0x393b40);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera();
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;

    const sky = new THREE.HemisphereLight(0xffffff, 0x50525a, 1.5);
    sky.position.set(0, 0, 1);
    this.key = new THREE.DirectionalLight(0xffffff, 1.4);
    this.scene.add(sky, this.key, this.key.target, floor());

    this.material = new THREE.MeshStandardMaterial({ color: 0xa3a8ae, roughness: 0.75, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    this.objects = new Map();
    this.overlay = new THREE.Group();
    this.overlay.matrixAutoUpdate = false;
    this.scene.add(this.overlay);
    this.pixelRatio = 1;
    this.frame = 0;
  }

  resize(width, height, pixelRatio) {
    this.pixelRatio = pixelRatio;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.view.updateViewport(width, height, pixelRatio);
    this.requestRender();
  }

  /** Re-read only what `changes` says changed (contract §4). */
  sync(changes) {
    const all = !changes;
    if (all || changes.has('geometry') || changes.has('transform') || changes.has('objects')) this.syncMeshes();
    if (all || changes.has('selection') || changes.has('mode') || changes.has('geometry') || changes.has('transform') || changes.has('objects')) {
      this.syncOutlines();
      this.syncOverlay();
    }
    this.requestRender();
  }

  syncMeshes() {
    const seen = new Set();
    for (const item of this.engine.meshes()) {
      seen.add(item.name);
      let entry = this.objects.get(item.name);
      if (!entry) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
        mesh.matrixAutoUpdate = false;
        this.scene.add(mesh);
        entry = { mesh, outline: null };
        this.objects.set(item.name, entry);
      }
      // Arrays are reused by reference while an object is unchanged: upload only new ones.
      if (entry.positions !== item.positions || entry.indices !== item.indices || entry.normals !== item.normals) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(item.positions), 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(item.normals), 3));
        geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(item.indices), 1));
        geometry.computeBoundingSphere();
        entry.mesh.geometry.dispose();
        entry.mesh.geometry = geometry;
        Object.assign(entry, { positions: item.positions, indices: item.indices, normals: item.normals });
        if (entry.outline) { entry.mesh.remove(entry.outline); entry.outline.geometry.dispose(); entry.outline = null; }
      }
      entry.mesh.matrix.copy(objectMatrix(item));
      entry.mesh.matrixWorldNeedsUpdate = true;
      entry.selected = item.selected;
      entry.active = item.active;
    }
    for (const [name, entry] of this.objects) if (!seen.has(name)) {
      this.scene.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      entry.outline?.geometry.dispose();
      this.objects.delete(name);
    }
  }

  syncOutlines() {
    const objectMode = this.engine.snapshot().mode === 'OBJECT';
    for (const entry of this.objects.values()) {
      const show = objectMode && entry.selected;
      if (show && !entry.outline) {
        entry.outline = new THREE.LineSegments(new THREE.EdgesGeometry(entry.mesh.geometry, 30),
          new THREE.LineBasicMaterial({ color: SELECT }));
        entry.mesh.add(entry.outline);
      }
      if (entry.outline) {
        entry.outline.visible = show;
        entry.outline.material.color.copy(entry.active ? SELECT : SELECT_DIM);
      }
    }
  }

  syncOverlay() {
    for (const child of [...this.overlay.children]) { this.overlay.remove(child); child.geometry.dispose(); child.material.dispose(); }
    const cage = editCage(this.engine);
    const selection = this.engine.editOverlay();
    const owner = cage && this.objects.get(cage.object);
    if (!cage || !selection || !owner) return;
    this.overlay.matrix.copy(owner.mesh.matrix);
    this.overlay.matrixWorldNeedsUpdate = true;

    const verts = new Set(selection.vertices), edges = new Set(selection.edges), faces = new Set(selection.faces);
    const point = index => cage.verts[index];

    // Edges, coloured per edge (a non-indexed list so endpoints don't share colours).
    const edgePositions = [], edgeColors = [];
    cage.edges.forEach(([a, b], index) => {
      const color = edges.has(index) ? SELECT : WIRE;
      edgePositions.push(...point(a), ...point(b));
      edgeColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    });
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
    edgeGeometry.setAttribute('color', new THREE.Float32BufferAttribute(edgeColors, 3));
    this.overlay.add(new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ vertexColors: true })));

    // Selected faces: a translucent fill (fan triangulation; faces are convex for these tools).
    const fill = [];
    cage.faces.forEach((cycle, index) => {
      if (!faces.has(index)) return;
      for (let i = 1; i < cycle.length - 1; i++) fill.push(...point(cycle[0]), ...point(cycle[i]), ...point(cycle[i + 1]));
    });
    if (fill.length) {
      const fillGeometry = new THREE.BufferGeometry();
      fillGeometry.setAttribute('position', new THREE.Float32BufferAttribute(fill, 3));
      this.overlay.add(new THREE.Mesh(fillGeometry, new THREE.MeshBasicMaterial({ color: SELECT, transparent: true,
        opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
    }

    // Vertices only in vertex mode, like Blender.
    if (selection.selectMode === 'VERT') {
      const positions = [], colors = [];
      cage.verts.forEach((position, index) => {
        const color = verts.has(index) ? SELECT : WIRE;
        positions.push(...position);
        colors.push(color.r, color.g, color.b);
      });
      const pointGeometry = new THREE.BufferGeometry();
      pointGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      pointGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      this.overlay.add(new THREE.Points(pointGeometry, new THREE.PointsMaterial({
        size: 7 * this.pixelRatio, sizeAttenuation: false, vertexColors: true })));
    }
  }

  syncCamera() {
    const viewMatrix = this.view.getViewMatrix();
    this.camera.matrixWorldInverse.copy(viewMatrix);
    this.camera.matrixWorld.copy(viewMatrix).invert();
    this.camera.projectionMatrix.copy(this.view.getProjectionMatrix());
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    // Key light follows the camera, slightly above it.
    this.key.position.setFromMatrixPosition(this.camera.matrixWorld).add(new THREE.Vector3(0, 0, 4));
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.syncCamera();
      this.renderer.render(this.scene, this.camera);
    });
  }
}
