import * as THREE from 'three';
import { RECORD_HZ, STRIDE, createPose, samplePose } from '../sim/recording.js';
import { RESULT } from '../ai/evaluator.js';
import { applyBodyTilt, applyPose } from './space.js';
import { createBodyGeometry, createWheelSetGeometry } from './car-mesh.js';

const FADE_SECONDS = 1.2;
const COLORS = { leader: new THREE.Color('#ffd23f'), racing: new THREE.Color('#eef2ff'), out: new THREE.Color('#d1495b') };

/**
 * Reproduce una generación entera ya simulada por los workers. Dos InstancedMesh
 * (carrocerías y ruedas): cientos de coches en dos draw calls y sin física en el hilo principal.
 */
export class Swarm {
  constructor(scene, capacity, vehicle) {
    this.capacity = capacity;
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.bodies = this.#instances(scene, createBodyGeometry(vehicle));
    this.wheels = this.#instances(scene, createWheelSetGeometry(vehicle));
    this.tilt = new THREE.Object3D();
    this.dummy = new THREE.Object3D();
    this.pose = createPose();
    this.leaderPose = createPose();
    this.leaderSpeed = 0;
    this.runs = []; // {data, start, samples, finished}, del mejor al peor
    this.time = 0;
    this.duration = 0;
    this.limit = Infinity;
    this.visible = capacity;
  }

  /**
   * @param summary resultado de `Trainer.runGeneration({record: true})`
   * @param limit segundos de carrera a partir de los que se da por vista
   */
  load(summary, limit = Infinity) {
    this.limit = limit;
    const { STRIDE: R, samples, finished } = RESULT;
    const located = new Array(summary.size);
    for (const { from, count, poses } of summary.chunks) {
      let at = 0;
      for (let g = from; g < from + count; g++) {
        const n = summary.results[g * R + samples];
        located[g] = { data: poses, start: at, samples: n, finished: summary.results[g * R + finished] === 1 };
        at += n * STRIDE;
      }
    }
    this.runs = summary.order.slice(0, this.capacity).map((g) => located[g]);
    this.time = 0;
    this.#measure();
  }

  #instances(scene, geometry) {
    const mesh = new THREE.InstancedMesh(geometry, this.material, this.capacity);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.setColorAt(0, COLORS.racing); // crea el buffer de colores
    scene.add(mesh);
    return mesh;
  }

  clear() {
    this.runs = [];
    this.time = this.duration = 0;
  }

  /** Da por vista la generación actual. */
  skip() { this.time = this.duration; }

  setVisible(count) {
    this.visible = Math.min(count, this.capacity);
    this.#measure();
  }

  #measure() {
    let longest = 0;
    const n = Math.min(this.visible, this.runs.length);
    for (let i = 0; i < n; i++) longest = Math.max(longest, this.runs[i].samples);
    this.duration = longest ? Math.min((longest - 1) / RECORD_HZ + 0.6, this.limit) : 0;
  }

  get done() { return this.time >= this.duration; }

  advance(dt) {
    this.time += dt;
    const { bodies, wheels, dummy, tilt, pose, time } = this;
    const n = Math.min(this.visible, this.runs.length);
    for (let i = 0; i < n; i++) {
      const run = this.runs[i];
      const running = samplePose(run.data, run.start, run.samples, time, pose);
      const over = running ? 0 : time - (run.samples - 1) / RECORD_HZ;
      applyPose(dummy, pose);
      dummy.scale.setScalar(over > 0 ? Math.max(1 - over / FADE_SECONDS, 0) : 1);
      if (i === 0) {
        const { x, y } = this.leaderPose;
        const moved = Math.hypot(pose.x - x, pose.y - y);
        this.leaderSpeed = dt > 0 && moved < 40 ? moved / dt : 0;
        Object.assign(this.leaderPose, pose);
        dummy.scale.setScalar(1.15);
      }
      dummy.updateMatrix();
      applyBodyTilt(tilt, pose);
      tilt.updateMatrix();
      const color = i === 0 ? COLORS.leader : running || run.finished ? COLORS.racing : COLORS.out;
      wheels.setMatrixAt(i, dummy.matrix);
      wheels.setColorAt(i, color);
      bodies.setMatrixAt(i, dummy.matrix.multiply(tilt.matrix));
      bodies.setColorAt(i, color);
    }
    for (const mesh of [bodies, wheels]) {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    for (const mesh of [this.bodies, this.wheels]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.material.dispose();
  }
}
