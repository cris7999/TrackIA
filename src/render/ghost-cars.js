import * as THREE from 'three';
import { createPose, samplePose } from '../sim/recording.js';
import { applyBodyTilt, applyPose } from './space.js';
import { createBodyGeometry, createWheelSetGeometry } from './car-mesh.js';

/** Colores por fantasma, en orden fijo. El récord propio usa siempre el dorado. */
export const GHOST_COLORS = ['#4cc9f0', '#ff6b9d', '#b388ff', '#7ae582', '#ff9f43', '#e0e6f5'];
export const RECORD_COLOR = '#ffd23f';

const BASE_OPACITY = 0.42;

function createLabel(text, color) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = '700 44px "Barlow Condensed", sans-serif';
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 36;
  canvas.height = 64;
  ctx.font = font;
  ctx.fillStyle = 'rgba(20, 27, 48, 0.82)';
  ctx.fillRect(0, 0, canvas.width, 64);
  ctx.fillStyle = color;
  ctx.fillRect(0, 56, canvas.width, 8);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 18, 30);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, sizeAttenuation: true });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set((canvas.width / 64) * 0.75, 0.75, 1);
  sprite.position.y = 2.5;
  return sprite;
}

/** Fantasmas semitransparentes que reproducen vueltas grabadas. */
export class GhostCars {
  /** @param ghosts resultado de `openGhost`, con `color` */
  constructor(scene, ghosts) {
    this.bodyGeometry = createBodyGeometry();
    this.wheelGeometry = createWheelSetGeometry();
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
      label.material.map.dispose();
      label.material.dispose();
    }
    this.bodyGeometry.dispose();
    this.wheelGeometry.dispose();
  }
}
