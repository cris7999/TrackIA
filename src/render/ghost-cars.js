import * as THREE from 'three';
import { createPose, samplePose } from '../sim/recording.js';
import { applyBodyTilt, applyPose } from './space.js';
import { createLabel, disposeLabel } from './label.js';
import { createBodyGeometry, createWheelSetGeometry } from './car-mesh.js';

/** Colores por fantasma, en orden fijo. El récord propio usa siempre el dorado. */
export const GHOST_COLORS = ['#4cc9f0', '#ff6b9d', '#b388ff', '#7ae582', '#ff9f43', '#e0e6f5'];
export const RECORD_COLOR = '#ffd23f';

const BASE_OPACITY = 0.42;

/** Fantasmas semitransparentes que reproducen vueltas grabadas. */
export class GhostCars {
  /**
   * @param ghosts resultado de `openGhost`, con `color`
   * @param vehicle coche con el que se hicieron esas vueltas
   */
  constructor(scene, ghosts, vehicle) {
    this.bodyGeometry = createBodyGeometry(vehicle);
    this.wheelGeometry = createWheelSetGeometry(vehicle);
    this.cars = ghosts.map((ghost) => {
      const material = new THREE.MeshLambertMaterial({
        vertexColors: true, color: ghost.color, transparent: true, opacity: BASE_OPACITY, depthWrite: false,
        emissive: ghost.color, emissiveIntensity: 0.25,
      });
      const mesh = new THREE.Mesh(this.wheelGeometry, material);
      const body = new THREE.Mesh(this.bodyGeometry, material);
      mesh.add(body);
      const label = createLabel(ghost.name, ghost.color);
      mesh.add(label);
      scene.add(mesh);
      return { ghost, mesh, body, material, label, pose: createPose() };
    });
  }

  /** Coloca todos los fantasmas en el instante `time`; se apartan si tapan al jugador. */
  update(time, player = null) {
    for (const car of this.cars) {
      samplePose(car.ghost.data, 0, car.ghost.samples, time, car.pose);
      applyPose(car.mesh, car.pose);
      applyBodyTilt(car.body, car.pose);
      const near = player ? Math.min(Math.hypot(car.pose.x - player.x, car.pose.y - player.y) / 14, 1) : 1;
      car.material.opacity = BASE_OPACITY * (0.3 + 0.7 * near);
      car.label.material.opacity = near * near;
    }
  }

  dispose() {
    for (const { mesh, material, label } of this.cars) {
      mesh.removeFromParent();
      material.dispose();
      disposeLabel(label);
    }
    this.bodyGeometry.dispose();
    this.wheelGeometry.dispose();
  }
}
