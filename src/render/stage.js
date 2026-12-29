import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TrackScenery } from './track-mesh.js';

const SHADOW_RANGE = 55;

/** Renderer, luces, cielo y circuito actual. Los modos añaden aquí sus coches. */
export class Stage {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.maxPixelRatio = Math.min(devicePixelRatio, 2);
    this.renderer.setPixelRatio(this.maxPixelRatio);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog('#ffffff', 260, 1100);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.3, 2400);
    this.camera.position.set(0, 60, 120);

    this.hemisphere = new THREE.HemisphereLight('#ffffff', '#ffffff', 1.7);
    this.sun = new THREE.DirectionalLight('#fff3dc', 2.3);
    this.sunOffset = new THREE.Vector3(60, 95, 45);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    const box = this.sun.shadow.camera;
    box.left = box.bottom = -SHADOW_RANGE;
    box.right = box.top = SHADOW_RANGE;
    box.near = 10;
    box.far = 260;
    this.scene.add(this.hemisphere, this.sun, this.sun.target);

    this.sky = this.#createSky();
    this.scene.add(this.sky);

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enabled = false;
    this.orbit.maxPolarAngle = 1.45;
    this.orbit.minDistance = 10;
    this.orbit.maxDistance = 900;

    this.scenery = null;
    this.slowFrames = 0;
    this.inset = 0;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  #createSky() {
    const geometry = new THREE.SphereGeometry(2000, 24, 12);
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 3), 3));
    const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
    const sky = new THREE.Mesh(geometry, material);
    sky.renderOrder = -1;
    sky.frustumCulled = false;
    return sky;
  }

  setTrack(track) {
    if (this.scenery?.track.id === track.id) return this.scenery; // cambiar de coche no cambia el escenario
    this.scenery?.dispose();
    this.scenery = new TrackScenery(track);
    this.scene.add(this.scenery.group);
    this.range = 0; // lo que alcanza la vista depende del circuito
    this.setRange(1);

    const theme = track.def.theme;
    const top = new THREE.Color(theme.sky), haze = new THREE.Color(theme.haze), c = new THREE.Color();
    this.scene.fog.color.copy(haze);
    this.hemisphere.color.copy(top).lerp(new THREE.Color('#ffffff'), 0.6);
    this.hemisphere.groundColor.set(theme.ground);
    const { position, color } = this.sky.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const height = Math.min(Math.max(position.getY(i) / 2000, 0) * 1.8, 1);
      c.copy(haze).lerp(top, Math.sqrt(height));
      color.setXYZ(i, c.r, c.g, c.b);
    }
    color.needsUpdate = true;
    return this.scenery;
  }

  /** Centra las sombras; se ajusta a una rejilla para que no parpadeen al moverse. */
  focusShadows(x, y, z) {
    const snap = 2;
    this.sun.target.position.set(Math.round(x / snap) * snap, y, Math.round(z / snap) * snap);
    this.sun.position.copy(this.sun.target.position).add(this.sunOffset);
  }

  /** Hasta dónde se ve: 1 = conduciendo; más, para abarcar un circuito entero desde lejos. */
  setRange(scale) {
    if (this.range === scale) return;
    this.range = scale;
    if (this.scenery?.terrain) this.scenery.terrain.forest.visible = scale < 3;
    this.scene.fog.near = 260 * scale;
    this.scene.fog.far = 1100 * scale;
    this.camera.near = 0.3 * scale;
    // Pasada la niebla no se ve nada: en un circuito con relieve hay demasiado detrás como para dibujarlo.
    this.camera.far = scale > 1 || !this.scenery?.track.def.relief ? 2400 * scale : 1250;
    this.sky.scale.setScalar(Math.min(this.camera.far / 2400, 1) || 1);
    this.camera.updateProjectionMatrix();
  }

  setFov(fov) {
    if (Math.abs(this.camera.fov - fov) < 0.05) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** Cámara libre centrada en el circuito. */
  showOverview() {
    const { x, y, radius } = this.scenery.bounds;
    this.setRange(radius > 700 ? radius / 300 : 1);
    this.orbit.maxDistance = Math.max(900, radius * 3);
    this.orbit.target.set(x, 0, -y);
    this.camera.position.set(x, radius * 1.05, -y + radius * 1.0);
    this.setFov(55);
    this.orbit.enabled = true;
    this.orbit.update();
    this.focusShadows(x, 0, -y);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement.parentElement;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, this.inset / 2, 0, w, h); // actualiza la proyección
  }

  /** Centra la vista en la zona libre de paneles (px ocupados a la derecha; negativo = izquierda). */
  setInset(pixels) {
    this.inset = pixels;
    this.resize();
  }

  render(dt) {
    this.#adaptResolution(dt);
    this.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  /** Si el equipo no llega a ~45 fps de forma sostenida, baja la resolución por pasos. */
  #adaptResolution(dt) {
    this.slowFrames = dt > 1 / 45 && dt < 0.2 ? this.slowFrames + 1 : Math.max(this.slowFrames - 2, 0);
    if (this.slowFrames < 90) return;
    this.slowFrames = 0;
    const ratio = this.renderer.getPixelRatio();
    if (ratio > 0.75) this.renderer.setPixelRatio(Math.max(ratio * 0.8, 0.75));
  }
}
