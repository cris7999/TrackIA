import * as THREE from 'three';
import { WHEEL_X, WHEEL_Y } from '../sim/car.js';

const CAPACITY = 800;
const MIN_SPEED = 6;

/** ¿Está la rueda dejando goma? Desliza de lado, patina o va bloqueada. */
const isSkidding = (car, w) =>
  car.load[w] > 0 && (Math.abs(car.wheelSlip[w]) > 1.45 || Math.abs(car.wheelSpin[w]) > 0.04);

/** Marcas de neumático por rueda: buffer circular de instancias, sin crear objetos en carrera. */
export class SkidMarks {
  constructor(scene) {
    this.geometry = new THREE.PlaneGeometry(1, 0.34).rotateX(-Math.PI / 2);
    this.material = new THREE.MeshBasicMaterial({
      color: '#141726', transparent: true, opacity: 0.36, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, CAPACITY);
    this.mesh.frustumCulled = false;
    this.dummy = new THREE.Object3D();
    this.lastX = new Float64Array(4);
    this.lastY = new Float64Array(4);
    scene.add(this.mesh);
    this.clear();
  }

  clear() {
    this.next = 0;
    this.mesh.count = 0;
    this.lift();
  }

  /** Corta las marcas en curso (reaparición, caída). */
  lift() { this.lastX.fill(NaN); }

  /** Llamar en cada tick; añade tramo bajo las ruedas que deslizan. */
  update(car) {
    const c = Math.cos(car.heading), s = Math.sin(car.heading);
    const pitch = car.surfacePitch, roll = car.surfaceRoll;
    for (let w = 0; w < 4; w++) {
      if (car.forwardSpeed < MIN_SPEED || !isSkidding(car, w)) {
        this.lastX[w] = NaN;
        continue;
      }
      const x = car.x + c * WHEEL_X[w] - s * WHEEL_Y[w], y = car.y + s * WHEEL_X[w] + c * WHEEL_Y[w];
      const dx = x - this.lastX[w], dy = y - this.lastY[w], gap = Math.hypot(dx, dy);
      if (gap < 0.7) continue;
      if (gap < 4) { // NaN (rueda recién apoyada) no entra
        const h = car.h + pitch * WHEEL_X[w] + roll * WHEEL_Y[w] + car.bump[w];
        this.dummy.position.set(x - dx / 2, h + 0.04, -(y - dy / 2));
        this.dummy.rotation.set(roll, Math.atan2(dy, dx), pitch, 'YZX');
        this.dummy.scale.set(gap * 1.1, 1, 1);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(this.next, this.dummy.matrix);
        this.next = (this.next + 1) % CAPACITY;
        this.mesh.count = Math.max(this.mesh.count, this.next);
        this.mesh.instanceMatrix.needsUpdate = true;
      }
      this.lastX[w] = x;
      this.lastY[w] = y;
    }
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
