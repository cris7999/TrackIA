import * as THREE from 'three';
import { wrapAngle } from '../sim/track.js';
import { eyeOf } from './car-mesh.js';

const VIEWS = [
  { back: 8.6, up: 3.5, look: 6, lookUp: 1.1, damping: 7, lean: 0.5 },
  { back: 13, up: 5.2, look: 8, lookUp: 0.6, damping: 5, lean: 0.35 },
  { onBoard: true, look: 12, lookUp: 1.0, damping: 40, lean: 1 }, // a bordo: cada coche tiene su sitio
];

const SHAKE = 0.035; // m de vibración con las cuatro ruedas sobre un piano, a fondo
const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

/** Cámara de persecución con retardo en el giro y campo de visión según la velocidad. */
export class ChaseCamera {
  constructor(stage) {
    this.stage = stage;
    this.view = 0;
    this.time = 0;
    this.rumble = 0;
    this.target = new THREE.Vector3();
    this.eye = { forward: 0, up: 1.2 };
    this.cut();
  }

  /** El próximo `follow` coloca la cámara de golpe (reinicios, cambio de objetivo). */
  cut() { this.fresh = true; }

  /** Coche al que sigue: decide desde dónde se ve a bordo. */
  setCar(vehicle) { this.eye = eyeOf(vehicle); }

  nextView() {
    this.view = (this.view + 1) % VIEWS.length;
    this.cut();
  }

  /** @param rumble ruedas sobre superficie rugosa, de 0 a 1 */
  follow(pose, speed, dt, rumble = 0) {
    const v = VIEWS[this.view], camera = this.stage.camera;
    const back = v.onBoard ? -this.eye.forward : v.back, up = v.onBoard ? this.eye.up : v.up;
    if (this.fresh) {
      this.yaw = pose.heading;
      this.height = pose.h;
      this.roll = pose.roll;
      this.fov = 62;
    }
    this.yaw += wrapAngle(pose.heading - this.yaw) * (1 - Math.exp(-v.damping * dt));
    this.height += (pose.h - this.height) * (1 - Math.exp(-10 * dt));
    this.roll += (pose.roll - this.roll) * (1 - Math.exp(-6 * dt));
    const fov = 60 + 20 * Math.min(Math.max(speed, 0) / 60, 1);
    this.fov += (fov - this.fov) * (1 - Math.exp(-3 * dt));
    this.fresh = false;

    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    camera.position.set(pose.x - c * back, this.height + up, -(pose.y - s * back));
    this.target.set(pose.x + c * v.look, this.height + v.lookUp, -(pose.y + s * v.look));
    camera.lookAt(this.target);
    camera.rotateZ(-this.roll * v.lean); // se inclina con el peralte
    if (!calm?.matches) {
      this.time += dt;
      this.rumble += (rumble * Math.min(speed / 40, 1) - this.rumble) * (1 - Math.exp(-14 * dt));
      camera.position.y += Math.sin(this.time * 71) * SHAKE * this.rumble;
      camera.rotateZ(Math.sin(this.time * 53) * 0.12 * SHAKE * this.rumble);
    }
    this.stage.setRange(1);
    this.stage.setFov(this.fov);
    this.stage.focusShadows(pose.x, pose.h, -pose.y);
  }
}
