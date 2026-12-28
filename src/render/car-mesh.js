import * as THREE from 'three';
import { MeshBuilder } from './geometry.js';
import { WHEEL_X, WHEEL_Y } from '../sim/car.js';
import { VEHICLE } from '../sim/config.js';

export const PLAYER_COLOR = '#ff5a36';
const RADIUS = VEHICLE.wheelRadius;
const WHEEL_WIDTH = 0.42;
const HUB_Z = 0.72; //   cara interior de la rueda, donde se ancla la suspensión
const LINK_COLORS = { arm: new THREE.Color('#5b6485'), spring: new THREE.Color('#ffd23f') };

/** Posición del centro de la rueda `w` en los ejes del modelo (Z de Three = -y de simulación). */
const wheelPosition = (w) => [WHEEL_X[w], RADIUS, -WHEEL_Y[w]];

function addBody(b) {
  // Las partes blancas toman el color del coche (color de vértice × color del material).
  b.setColor('#ffffff').box([3.0, 0.36, 1.0], [-0.2, 0.55, 0], { taperZ: 0.88 });
  b.box([1.5, 0.3, 0.7], [1.75, 0.51, 0], { taperX: 0.75, taperZ: 0.7, lean: -0.18 });
  b.box([1.9, 0.26, 0.8], [-0.75, 0.85, 0], { taperX: 0.7, taperZ: 0.7, lean: -0.15 });
  b.box([0.5, 0.07, 1.9], [2.35, 0.37, 0]); // alerón delantero
  b.box([0.55, 0.07, 1.75], [-1.95, 1.27, 0]); // alerón trasero
  b.setColor('#1b2036');
  b.box([1.15, 0.34, 0.6], [0.0, 0.89, 0], { taperX: 0.45, taperZ: 0.75, lean: -0.12 }); // cabina
  b.box([0.35, 0.5, 0.09], [-1.95, 1.0, 0.6]).box([0.35, 0.5, 0.09], [-1.95, 1.0, -0.6]);
  b.box([1.9, 0.14, 1.5], [-0.05, 0.37, 0]); // fondo plano
}

function addWheel(b, at) {
  b.setColor('#23263a').wheel(RADIUS, WHEEL_WIDTH, at);
  // Llanta con radios claros y oscuros alternos: sin ellos no se ve si la rueda gira.
  b.setColor('#c9cfdd').wheel(0.25, WHEEL_WIDTH + 0.03, at, 6);
  b.setColor('#5b6485');
  for (const side of [1, -1]) b.box([0.46, 0.09, 0.02], [at[0], at[1], at[2] + side * (WHEEL_WIDTH / 2 + 0.02)]);
}

export function createBodyGeometry() {
  const b = new MeshBuilder();
  addBody(b);
  return b.build();
}

/** Las cuatro ruedas y sus brazos en una pieza: fantasmas y entrenamiento. */
export function createWheelSetGeometry() {
  const b = new MeshBuilder();
  for (let w = 0; w < 4; w++) addWheel(b, wheelPosition(w));
  b.setColor('#5b6485');
  for (const x of [WHEEL_X[0], WHEEL_X[2]]) b.box([0.12, 0.07, HUB_Z * 2], [x, RADIUS, 0]);
  return b.build();
}

/** Coche completo (el jugador y sus rivales de carrera): carrocería sobre muelles, ruedas que giran y se orientan, y suspensión visible. */
export class PlayerCar {
  constructor(color) {
    this.group = new THREE.Group();
    const wheel = new MeshBuilder();
    addWheel(wheel, [0, 0, 0]);
    this.bodyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, color });
    this.wheelMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.body = new THREE.Mesh(createBodyGeometry(), this.bodyMaterial);
    this.body.castShadow = true;
    this.group.add(this.body);
    this.wheelGeometry = wheel.build();
    this.wheels = WHEEL_X.map((_, w) => {
      const mesh = new THREE.Mesh(this.wheelGeometry, this.wheelMaterial);
      mesh.position.set(...wheelPosition(w));
      mesh.rotation.order = 'YZX';
      mesh.castShadow = true;
      this.group.add(mesh);
      return mesh;
    });
    // Por rueda: un brazo y un muelle, estirados cada frame entre el buje y la carrocería.
    this.linkGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.linkMaterial = new THREE.MeshLambertMaterial();
    this.links = new THREE.InstancedMesh(this.linkGeometry, this.linkMaterial, 8);
    this.links.frustumCulled = false;
    for (let i = 0; i < 8; i++) this.links.setColorAt(i, i < 4 ? LINK_COLORS.arm : LINK_COLORS.spring);
    this.group.add(this.links);
    this.dummy = new THREE.Object3D();
    this.mount = new THREE.Vector3();
  }

  /**
   * @param pose pose interpolada (con `heave`, `bodyPitch` y `bodyRoll`)
   * @param car estado de las ruedas; el render solo lo lee
   */
  animate(pose, car, dt) {
    this.body.position.y = pose.heave;
    this.body.rotation.set(pose.bodyRoll, 0, pose.bodyPitch);
    this.body.updateMatrix();
    for (let w = 0; w < 4; w++) {
      const excess = car.wheelSpin[w];
      // Bloqueada: casi no gira. Patinando: gira más que el suelo.
      const factor = excess < 0 ? Math.max(1 + excess * 6, 0) : 1 + Math.min(excess * 3, 2);
      const extra = excess > 0 ? 12 * Math.min(excess * 3, 1) : 0;
      this.wheels[w].rotation.z -= ((car.forwardSpeed * factor + extra) / RADIUS) * dt;
      this.wheels[w].position.y = RADIUS + car.bump[w];
      if (w < 2) this.wheels[w].rotation.y = car.steerAngle;
      const side = -Math.sign(WHEEL_Y[w]);
      const hub = RADIUS + car.bump[w];
      this.#link(w, WHEEL_X[w], side, hub, 0.45, 0.4, 0.07);
      this.#link(w + 4, WHEEL_X[w], side, hub, 0.38, 0.78, 0.11);
    }
    this.links.instanceMatrix.needsUpdate = true;
  }

  /** Une el buje (que sigue el suelo) con un punto de la carrocería (que se mueve sobre los muelles). */
  #link(slot, x, side, hub, mountZ, mountY, thickness) {
    this.mount.set(x, mountY, side * mountZ).applyMatrix4(this.body.matrix);
    const dy = this.mount.y - hub, dz = this.mount.z - side * HUB_Z;
    this.dummy.position.set(x, hub + dy / 2, side * HUB_Z + dz / 2);
    this.dummy.rotation.x = Math.atan2(-dy, dz);
    this.dummy.scale.set(thickness, thickness, Math.hypot(dy, dz));
    this.dummy.updateMatrix();
    this.links.setMatrixAt(slot, this.dummy.matrix);
  }

  dispose() {
    this.group.removeFromParent();
    this.links.dispose();
    for (const resource of [this.body.geometry, this.wheelGeometry, this.linkGeometry,
      this.bodyMaterial, this.wheelMaterial, this.linkMaterial]) resource.dispose();
  }
}
