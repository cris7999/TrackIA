import * as THREE from 'three';
import { wrapAngle } from '../sim/track.js';

const VIEWS = [
  { back: 8.6, up: 3.5, look: 6, lookUp: 1.1, damping: 7, lean: 0.5 },
  { back: 13, up: 5.2, look: 8, lookUp: 0.6, damping: 5, lean: 0.35 },
  { back: -0.35, up: 1.25, look: 12, lookUp: 1.0, damping: 40, lean: 1 },
];

/** Cámara de persecución con retardo en el giro y campo de visión según la velocidad. */
export class ChaseCamera {
  constructor(stage) {
    this.stage = stage;
    this.view = 0;
    this.target = new THREE.Vector3();
    this.cut();
  }

  /** El próximo `follow` coloca la cámara de golpe (reinicios, cambio de objetivo). */
  cut() { this.fresh = true; }

  nextView() {
    this.view = (this.view + 1) % VIEWS.length;
    this.cut();
  }

  follow(pose, speed, dt) {
    const v = VIEWS[this.view], camera = this.stage.camera;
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
    camera.position.set(pose.x - c * v.back, this.height + v.up, -(pose.y - s * v.back));
    this.target.set(pose.x + c * v.look, this.height + v.lookUp, -(pose.y + s * v.look));
    camera.lookAt(this.target);
    camera.rotateZ(-this.roll * v.lean); // se inclina con el peralte
    this.stage.setFov(this.fov);
    this.stage.focusShadows(pose.x, pose.h, -pose.y);
  }
}
