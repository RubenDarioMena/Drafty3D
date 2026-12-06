// Level 5 in the 3D Viewport: Blender's Solid, Material Preview and Rendered shading, approximated
// in three.js from what Blender reported (materials, lights, world). The shapes are always Blender's;
// the exact pictures are the images Blender rendered, shown in the Render window.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toThree } from './camera.js';

/**
 * Loads step meshes keeping each object's material slots: one geometry per object, a group per
 * material, and the material names Blender exported in `geometry.userData.materials`.
 */
export async function loadMaterialGeometries(loader, folderUrl, names) {
  const entries = await Promise.all([...new Set(names)].map(async name => {
    const gltf = await loader.loadAsync(new URL(name, folderUrl).href);
    gltf.scene.updateMatrixWorld(true);
    const parts = new Map();
    gltf.scene.traverse(node => {
      if (!node.isMesh) return;
      // A mesh with several materials arrives as one glTF node holding a primitive per material.
      let top = node;
      while (top.parent && top.parent !== gltf.scene) top = top.parent;
      const list = parts.get(top.name) ?? [];
      const geometry = node.geometry.clone().applyMatrix4(node.matrixWorld);
      for (const key of Object.keys(geometry.attributes)) if (!['position', 'normal'].includes(key)) geometry.deleteAttribute(key);
      list.push({ geometry, material: node.material?.name ?? '' });
      parts.set(top.name, list);
    });
    const objects = new Map();
    for (const [object, list] of parts) {
      const geometry = list.length === 1 ? list[0].geometry : mergeGeometries(list.map(part => part.geometry), true);
      if (list.length === 1) geometry.addGroup(0, geometry.index ? geometry.index.count : geometry.getAttribute('position').count, 0);
      geometry.userData.materials = list.map(part => part.material);
      objects.set(object, geometry);
    }
    return [name, objects];
  }));
  return new Map(entries);
}

// Blender's default surface when an object has no material (Principled, 0.8 gray, Roughness 0.5).
const DEFAULT_MATERIAL = { color: [0.8, 0.8, 0.8], metallic: 0, roughness: 0.5, ior: 1.5, alpha: 1, transmission: 0, specular: 0.5,
  coat: 0, coatRoughness: 0.03, sheen: 0, emission: [1, 1, 1], emissionStrength: 0 };

function physical(record) {
  // Pushed back a little, like the Solid material in Edit Mode, so edges drawn over it stay in front.
  const material = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  material.color.setRGB(...record.color, THREE.LinearSRGBColorSpace);
  material.metalness = record.metallic;
  material.roughness = record.roughness;
  material.ior = Math.min(2.333, Math.max(1, record.ior));
  material.transmission = record.transmission;
  // Blender's Specular IOR Level 0.5 is the plain IOR reflection: three's specularIntensity 1.
  material.specularIntensity = record.specular * 2;
  material.clearcoat = record.coat;
  material.clearcoatRoughness = record.coatRoughness;
  material.sheen = record.sheen;
  material.emissive.setRGB(...record.emission, THREE.LinearSRGBColorSpace).multiplyScalar(record.emissionStrength);
  material.opacity = record.alpha;
  material.transparent = record.alpha < 1;
  return material;
}

/** Blender's Euler XYZ (degrees) and location as a matrix in Blender's coordinates. */
function blenderMatrix(object) {
  const rotation = new THREE.Euler(...object.rotation.map(degrees => THREE.MathUtils.degToRad(degrees)), 'ZYX');
  return new THREE.Matrix4().compose(new THREE.Vector3(...object.location), new THREE.Quaternion().setFromEuler(rotation), new THREE.Vector3(1, 1, 1));
}

const toVector = point => new THREE.Vector3(...toThree(point.toArray ? point.toArray() : point));

/** A point in an object's own space (Blender axes) placed in three.js space. */
function placed(matrix, x, y, z) {
  return toVector(new THREE.Vector3(x, y, z).applyMatrix4(matrix));
}

function circle(matrix, radius, segments = 16, axes = 'xy') {
  const points = [];
  for (let i = 0; i < segments; i += 1) {
    for (const j of [i, i + 1]) {
      const a = (j / segments) * Math.PI * 2;
      const [u, v] = [Math.cos(a) * radius, Math.sin(a) * radius];
      points.push(axes === 'xy' ? placed(matrix, u, v, 0) : placed(matrix, u, 0, v));
    }
  }
  return points;
}

/** Line drawings Blender puts over lights and cameras (not rendered, only in the viewport). */
function gizmoPoints(object, aspect) {
  const matrix = blenderMatrix(object);
  if (object.type === 'CAMERA') {
    // Display Size 1: the pyramid's far end is 1 m away, as wide as the lens sees, with the up triangle.
    const camera = object.camera;
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const [w, h] = aspect >= 1 ? [half, half / aspect] : [half * aspect, half];
    const d = -1;
    const corners = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => placed(matrix, x, y, d));
    const apex = placed(matrix, 0, 0, 0);
    const points = [];
    corners.forEach((corner, i) => points.push(apex, corner, corner, corners[(i + 1) % 4]));
    points.push(placed(matrix, -w * 0.6, h * 1.1, d), placed(matrix, w * 0.6, h * 1.1, d),
      placed(matrix, w * 0.6, h * 1.1, d), placed(matrix, 0, h * 1.7, d),
      placed(matrix, 0, h * 1.7, d), placed(matrix, -w * 0.6, h * 1.1, d));
    return points;
  }
  if (object.light?.type === 'SUN') {
    const points = circle(matrix, 0.18);
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      points.push(placed(matrix, Math.cos(a) * 0.26, Math.sin(a) * 0.26, 0), placed(matrix, Math.cos(a) * 0.38, Math.sin(a) * 0.38, 0));
    }
    // The direction the sun shines: its own -Z.
    points.push(placed(matrix, 0, 0, 0), placed(matrix, 0, 0, -1.6));
    return points;
  }
  // Point, spot and area lights: a small ring facing the viewer and a line down to the ground.
  const points = [...circle(matrix, 0.14), ...circle(matrix, 0.14, 16, 'xz')];
  points.push(toVector([object.location[0], object.location[1], object.location[2]]), toVector([object.location[0], object.location[1], 0]));
  return points;
}

export class RenderLook {
  constructor(viewer) {
    this.viewer = viewer;
    this.materials = new Map();
    this.gray = viewer.mesh.material;
    this.lights = new THREE.Group();
    this.gizmos = new THREE.Group();
    viewer.scene.add(this.lights, this.gizmos);
    // The world's color behind everything in Rendered, tone mapped like the image.
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(80, 32, 16), new THREE.MeshBasicMaterial({ side: THREE.BackSide, depthWrite: false }));
    this.sky.visible = false;
    viewer.scene.add(this.sky);
    this.ambient = new THREE.AmbientLight(0xffffff, 0);
    viewer.scene.add(this.ambient);
    this.gizmoMaterial = new THREE.LineBasicMaterial({ color: 0x111111 });
    this.selectedMaterial = new THREE.LineBasicMaterial({ color: 0xf15800 });
    this.activeMaterial = new THREE.LineBasicMaterial({ color: 0xffaa40 });
  }

  /** Blender's default Material Preview light (forest.exr), prefiltered once for three's PBR. */
  loadStudio(url) {
    this.studioLoad ??= new HDRLoader().loadAsync(url).then(texture => {
      texture.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.viewer.renderer);
      this.studio = pmrem.fromEquirectangular(texture).texture;
      texture.dispose();
      pmrem.dispose();
      if (this.look) this.apply(this.look);
    }).catch(() => {});
    return this.studioLoad;
  }

  /** Back to Levels 1 to 4: Solid shading, no scene lights, gizmos or camera frame. */
  reset() {
    this.apply({ shading: 'SOLID', scene: { objects: [], selected: [] } });
    this.look = null;
  }

  material(name, record) {
    const key = `${name}|${JSON.stringify(record)}`;
    if (!this.materials.has(key)) this.materials.set(key, physical(record));
    return this.materials.get(key);
  }

  /**
   * Shows a lesson state: `look` holds Blender's shading mode, materials, world, the scene's lights and
   * cameras, and (in Material Preview) the studio environment.
   */
  apply(look) {
    this.look = look;
    const { viewer } = this;
    const shading = look.shading ?? 'SOLID';
    const lit = shading === 'MATERIAL' || shading === 'RENDERED';
    const renderer = viewer.renderer;
    // Blender's AgX view transform for Material Preview and Rendered; Solid is drawn flat.
    renderer.toneMapping = lit ? THREE.AgXToneMapping : THREE.NoToneMapping;
    for (const light of viewer.studioLights) light.visible = !lit;
    for (const mesh of viewer.objects.children) {
      const names = mesh.geometry.userData.materials ?? [''];
      mesh.material = lit
        ? names.map(name => this.material(name, look.materials?.[name] ?? DEFAULT_MATERIAL))
        : this.gray;
      mesh.castShadow = mesh.receiveShadow = shading === 'RENDERED';
    }
    viewer.scene.environment = shading === 'MATERIAL' ? this.studio ?? null : null;
    viewer.scene.environmentRotation.set(0, Math.PI, 0);
    this.showLights(shading === 'RENDERED' ? look.scene.objects : []);
    const world = look.world ?? { color: [0.05, 0.05, 0.05], strength: 1 };
    this.ambient.intensity = shading === 'RENDERED' ? world.strength : 0;
    this.ambient.color.setRGB(...world.color, THREE.LinearSRGBColorSpace);
    this.sky.visible = shading === 'RENDERED';
    this.sky.material.color.setRGB(...world.color.map(c => c * world.strength), THREE.LinearSRGBColorSpace);
    renderer.shadowMap.enabled = shading === 'RENDERED';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.showGizmos(look.scene, look.aspect ?? 16 / 9, look.hideCamera);
    for (const material of this.materials.values()) material.needsUpdate = true;
    this.frame = look.frame ?? null;
    viewer.frameFit = this.frame;
    viewer.perspective.fov = viewer.viewFov(viewer.perspective.aspect);
    viewer.perspective.updateProjectionMatrix();
    viewer.afterRender = () => this.updateFrame();
    viewer.needsRender = true;
  }

  /**
   * Looking through the scene camera, Blender dims everything outside the picture it will render.
   * The frame's height follows the recorded vertical angle against the view's own; orbiting away
   * leaves the camera view, as in Blender.
   */
  updateFrame() {
    const { viewer } = this;
    const canvas = viewer.canvas;
    if (!this.frameNode) {
      this.frameNode = document.createElement('div');
      this.frameNode.className = 'camera-frame';
      this.frameNode.setAttribute('aria-hidden', 'true');
      canvas.parentElement.append(this.frameNode);
    }
    const frame = this.frame;
    const show = Boolean(frame) && !viewer.userView && viewer.camera === viewer.perspective;
    this.frameNode.hidden = !show;
    if (!show) return;
    const rad = degrees => THREE.MathUtils.degToRad(degrees);
    const height = Math.tan(rad(frame.fov) / 2) / Math.tan(rad(viewer.perspective.fov) / 2) * canvas.clientHeight;
    const width = height * frame.aspect;
    Object.assign(this.frameNode.style, {
      width: `${width}px`, height: `${height}px`,
      left: `${canvas.offsetLeft + (canvas.clientWidth - width) / 2}px`, top: `${canvas.offsetTop + (canvas.clientHeight - height) / 2}px`,
    });
  }

  /** Lights as Blender's glTF exporter converts them: point W / 4π (candela), sun strength (lux). */
  showLights(objects) {
    this.lights.clear();
    for (const object of objects) {
      if (object.type !== 'LIGHT' || object.hidden) continue;
      const data = object.light;
      const power = data.energy * 2 ** (data.exposure ?? 0);
      const color = new THREE.Color().setRGB(...data.color, THREE.LinearSRGBColorSpace);
      const matrix = blenderMatrix(object);
      const position = placed(matrix, 0, 0, 0);
      let light;
      if (data.type === 'SUN') {
        light = new THREE.DirectionalLight(color, power);
        light.position.copy(position.clone().sub(placed(matrix, 0, 0, -1)).multiplyScalar(12));
        light.target.position.set(0, 0, 0);
        this.lights.add(light.target);
        Object.assign(light.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.5, far: 40 });
      } else if (data.type === 'SPOT') {
        light = new THREE.SpotLight(color, power / (4 * Math.PI), 0, (data.spotSize ?? Math.PI / 4) / 2, data.spotBlend ?? 0.15, 2);
        light.position.copy(position);
        light.target.position.copy(placed(matrix, 0, 0, -1));
        this.lights.add(light.target);
      } else {
        light = new THREE.PointLight(color, power / (4 * Math.PI), 0, 2);
        light.position.copy(position);
      }
      light.castShadow = data.shadow !== false;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.bias = -0.0005;
      this.lights.add(light);
    }
  }

  showGizmos(scene, aspect, hideCamera) {
    this.gizmos.traverse(node => node.geometry?.dispose());
    this.gizmos.clear();
    for (const object of scene?.objects ?? []) {
      if ((object.type !== 'LIGHT' && object.type !== 'CAMERA') || object.hidden) continue;
      // Looking through a camera hides that camera's own drawing.
      if (object.type === 'CAMERA' && object.name === hideCamera) continue;
      const material = scene.active === object.name ? this.activeMaterial
        : scene.selected.includes(object.name) ? this.selectedMaterial : this.gizmoMaterial;
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gizmoPoints(object, aspect)), material);
      lines.name = object.name;
      this.gizmos.add(lines);
    }
  }
}
