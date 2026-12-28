import * as THREE from 'three';
import { MeshBuilder } from './geometry.js';

export const PLAYER_COLOR = '#ff5a36';
const LINK_COLORS = { arm: new THREE.Color('#5b6485'), spring: new THREE.Color('#ffd23f') };
const DARK = '#1b2036', GLASS = '#2a3557', RUBBER = '#23263a', METAL = '#5b6485';

/**
 * Carrocerías, una por cada `look` de `sim/vehicles.js`. Se dibujan con el origen en el punto medio entre
 * ejes; las ruedas se colocan con las medidas de la ficha. `paint` es el color del coche: blanco si lo
 * pone después el material (fantasmas y entrenamiento).
 */
const LOOKS = {
  monoplaza: {
    wheelWidth: 0.42,
    links: true, //  suspensión a la vista
    eye: { forward: 0.35, up: 1.25 }, // cámara a bordo
    body(b, paint) {
      b.setColor(paint).box([3.0, 0.36, 1.0], [-0.2, 0.55, 0], { taperZ: 0.88 });
      b.box([1.5, 0.3, 0.7], [1.75, 0.51, 0], { taperX: 0.75, taperZ: 0.7, lean: -0.18 });
      b.box([1.9, 0.26, 0.8], [-0.75, 0.85, 0], { taperX: 0.7, taperZ: 0.7, lean: -0.15 });
      b.box([0.5, 0.07, 1.9], [2.35, 0.37, 0]); // alerón delantero
      b.box([0.55, 0.07, 1.75], [-1.95, 1.27, 0]); // alerón trasero
      b.setColor(DARK);
      b.box([1.15, 0.34, 0.6], [0.0, 0.89, 0], { taperX: 0.45, taperZ: 0.75, lean: -0.12 }); // cabina
      b.box([0.35, 0.5, 0.09], [-1.95, 1.0, 0.6]).box([0.35, 0.5, 0.09], [-1.95, 1.0, -0.6]);
      b.box([1.9, 0.14, 1.5], [-0.05, 0.37, 0]); // fondo plano
    },
  },
  /** Compacto de tracción delantera: morro corto, techo largo y portón. */
  compacto: {
    wheelWidth: 0.24,
    links: false,
    eye: { forward: 1.15, up: 1.24 },
    body(b, paint) {
      addTouringShell(b, paint, 0.82);
      b.setColor(GLASS).box([2.75, 0.46, 1.62], [-0.62, 1.09, 0], { taperX: 0.64, taperZ: 0.8, lean: -0.2 });
      b.setColor(paint).box([1.8, 0.06, 1.32], [-0.84, 1.34, 0], { taperZ: 0.94 }); // techo
      b.box([0.13, 0.46, 1.64], [-0.75, 1.09, 0], { taperZ: 0.8 }); // montante
      b.box([0.42, 0.05, 1.3], [-1.82, 1.38, 0]); // visera del portón
    },
  },
  /** Berlina de tracción trasera: morro largo, maletero y alerón alto. */
  berlina: {
    wheelWidth: 0.26,
    links: false,
    eye: { forward: 1.15, up: 1.24 },
    body(b, paint) {
      addTouringShell(b, paint, 0.84);
      b.setColor(GLASS).box([2.2, 0.44, 1.6], [-0.36, 1.08, 0], { taperX: 0.52, taperZ: 0.8, lean: -0.08 });
      b.setColor(paint).box([1.2, 0.06, 1.3], [-0.45, 1.32, 0], { taperZ: 0.94 });
      b.box([0.12, 0.44, 1.62], [-0.5, 1.08, 0], { taperZ: 0.8 });
      b.setColor(DARK).box([1.15, 0.015, 0.34], [1.45, 0.905, 0]).box([0.95, 0.015, 0.34], [-0.45, 1.355, 0]); // franja central
      for (const side of [1, -1]) b.box([0.12, 0.34, 0.05], [-1.92, 1.06, side * 0.6]);
      b.setColor(paint).box([0.42, 0.05, 1.7], [-1.95, 1.25, 0]); // alerón
    },
  },
};

/** Lo que comparten los turismos: bajos, parachoques, pasos de rueda, capó y luces. */
function addTouringShell(b, paint, nose) {
  b.setColor(DARK).box([4.1, 0.36, 1.26], [0, 0.42, 0]); // interior de los pasos de rueda
  b.box([0.3, 0.05, 1.8], [2.1, 0.2, 0]); // faldón delantero
  b.setColor(paint).box([1.84, 0.4, 1.84], [0, 0.44, 0], { taperZ: 0.97 }); // puertas
  b.box([0.46, 0.42, 1.82], [1.95, 0.44, 0], { taperX: 0.8, lean: -0.05 });
  b.box([0.46, 0.42, 1.82], [-1.95, 0.44, 0], { taperX: 0.85, lean: 0.03 });
  b.box([4.3, 0.2, 1.86], [0, 0.75, 0], { taperX: 0.97, taperZ: 0.95 }); // cintura, por encima de las ruedas
  b.box([1.35, 0.06, 1.6], [1.38, nose + 0.05, 0], { taperZ: 0.92 }); // capó
  b.setColor(DARK).box([0.04, 0.16, 0.9], [2.17, 0.5, 0]); // parrilla
  for (const side of [1, -1]) {
    b.setColor('#fff3c4').box([0.05, 0.12, 0.36], [2.13, 0.74, side * 0.68]);
    b.setColor('#e5263c').box([0.05, 0.12, 0.4], [-2.13, 0.76, side * 0.66]);
    b.setColor(paint).box([0.14, 0.1, 0.16], [0.62, 0.94, side * 0.95]); // retrovisor
  }
}

const lookOf = (vehicle) => LOOKS[vehicle.look];
/** Dónde va la cámara a bordo, en metros por delante del centro de gravedad y sobre la pista. */
export const eyeOf = (vehicle) => ({ forward: lookOf(vehicle).eye.forward + vehicle.middle, up: lookOf(vehicle).eye.up });

/** Posición del centro de la rueda `w` en los ejes del modelo (Z de Three = -y de simulación). */
const wheelPosition = ({ wheelX, wheelY, wheelRadius }, w) => [wheelX[w], wheelRadius, -wheelY[w]];

function addWheel(b, { wheelRadius: radius }, width, at) {
  b.setColor(RUBBER).wheel(radius, width, at);
  // Llanta con radios claros y oscuros alternos: sin ellos no se ve si la rueda gira.
  b.setColor('#c9cfdd').wheel(radius * 0.6, width + 0.03, at, 6);
  b.setColor(METAL);
  for (const side of [1, -1]) b.box([radius * 1.1, radius * 0.21, 0.02], [at[0], at[1], at[2] + side * (width / 2 + 0.02)]);
}

export function createBodyGeometry(vehicle, paint = '#ffffff') {
  const b = new MeshBuilder();
  lookOf(vehicle).body(b, paint);
  return b.build().translate(vehicle.middle, 0, 0);
}

/** Las cuatro ruedas y sus ejes en una pieza: fantasmas y entrenamiento. */
export function createWheelSetGeometry(vehicle) {
  const b = new MeshBuilder(), { wheelX, wheelRadius, halfTrack } = vehicle, { wheelWidth } = lookOf(vehicle);
  for (let w = 0; w < 4; w++) addWheel(b, vehicle, wheelWidth, wheelPosition(vehicle, w));
  b.setColor(METAL);
  for (const x of [wheelX[0], wheelX[2]]) b.box([0.12, 0.07, halfTrack * 2 - wheelWidth], [x, wheelRadius, 0]);
  return b.build();
}

/** Coche completo (el jugador y sus rivales de carrera): carrocería sobre muelles, ruedas que giran y se orientan, y suspensión visible. */
export class PlayerCar {
  constructor(vehicle, color) {
    this.vehicle = vehicle;
    const { wheelX, wheelY, halfTrack } = vehicle, { wheelWidth, links } = lookOf(vehicle);
    this.group = new THREE.Group();
    const wheel = new MeshBuilder();
    addWheel(wheel, vehicle, wheelWidth, [0, 0, 0]);
    this.bodyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.wheelMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.body = new THREE.Mesh(createBodyGeometry(vehicle, color), this.bodyMaterial);
    this.body.castShadow = true;
    this.group.add(this.body);
    this.wheelGeometry = wheel.build();
    this.wheels = wheelX.map((_, w) => {
      const mesh = new THREE.Mesh(this.wheelGeometry, this.wheelMaterial);
      mesh.position.set(...wheelPosition(vehicle, w));
      mesh.rotation.order = 'YZX';
      mesh.castShadow = true;
      this.group.add(mesh);
      return mesh;
    });
    this.sides = wheelY.map((y) => -Math.sign(y));
    this.hub = halfTrack - wheelWidth / 2 - 0.02; // cara interior de la rueda, donde se ancla la suspensión
    this.links = links ? this.#createLinks() : null;
  }

  /** Por rueda: un brazo y un muelle, estirados cada frame entre el buje y la carrocería. */
  #createLinks() {
    this.linkGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.linkMaterial = new THREE.MeshLambertMaterial();
    const links = new THREE.InstancedMesh(this.linkGeometry, this.linkMaterial, 8);
    links.frustumCulled = false;
    for (let i = 0; i < 8; i++) links.setColorAt(i, i < 4 ? LINK_COLORS.arm : LINK_COLORS.spring);
    this.group.add(links);
    this.dummy = new THREE.Object3D();
    this.mount = new THREE.Vector3();
    return links;
  }

  /**
   * @param pose pose interpolada (con `heave`, `bodyPitch` y `bodyRoll`)
   * @param car estado de las ruedas; el render solo lo lee
   */
  animate(pose, car, dt) {
    const { wheelX, wheelRadius } = this.vehicle;
    this.body.position.y = pose.heave;
    this.body.rotation.set(pose.bodyRoll, 0, pose.bodyPitch);
    this.body.updateMatrix();
    for (let w = 0; w < 4; w++) {
      const excess = car.wheelSpin[w];
      // Bloqueada: casi no gira. Patinando: gira más que el suelo.
      const factor = excess < 0 ? Math.max(1 + excess * 6, 0) : 1 + Math.min(excess * 3, 2);
      const extra = excess > 0 ? 12 * Math.min(excess * 3, 1) : 0;
      this.wheels[w].rotation.z -= ((car.forwardSpeed * factor + extra) / wheelRadius) * dt;
      const hub = wheelRadius + car.bump[w];
      this.wheels[w].position.y = hub;
      if (w < 2) this.wheels[w].rotation.y = car.steerAngle;
      if (!this.links) continue;
      this.#link(w, wheelX[w], this.sides[w], hub, 0.45, 0.4, 0.07);
      this.#link(w + 4, wheelX[w], this.sides[w], hub, 0.38, 0.78, 0.11);
    }
    if (this.links) this.links.instanceMatrix.needsUpdate = true;
  }

  /** Une el buje (que sigue el suelo) con un punto de la carrocería (que se mueve sobre los muelles). */
  #link(slot, x, side, hub, mountZ, mountY, thickness) {
    this.mount.set(x, mountY, side * mountZ).applyMatrix4(this.body.matrix);
    const dy = this.mount.y - hub, dz = this.mount.z - side * this.hub;
    this.dummy.position.set(x, hub + dy / 2, side * this.hub + dz / 2);
    this.dummy.rotation.x = Math.atan2(-dy, dz);
    this.dummy.scale.set(thickness, thickness, Math.hypot(dy, dz));
    this.dummy.updateMatrix();
    this.links.setMatrixAt(slot, this.dummy.matrix);
  }

  dispose() {
    this.group.removeFromParent();
    this.links?.dispose();
    for (const resource of [this.body.geometry, this.wheelGeometry, this.linkGeometry,
      this.bodyMaterial, this.wheelMaterial, this.linkMaterial]) resource?.dispose();
  }
}
