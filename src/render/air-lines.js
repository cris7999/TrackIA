import * as THREE from 'three';

const COUNT = 16, REACH = 7; // líneas, y m por delante y por detrás del coche que recorren
const SHOW_FROM = 0.2; // estela a partir de la que se ven
const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

/** Líneas de aire finas alrededor del coche mientras aprovecha un rebufo: más visibles cuanto más fuerte. */
export class AirLines {
  constructor(scene) {
    this.geometry = new THREE.BoxGeometry(1, 0.018, 0.018);
    this.material = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, COUNT);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.dummy = new THREE.Object3D();
    // Repartidas en arco por encima y a los lados: nunca cruzan por delante de la carrocería.
    this.lines = Array.from({ length: COUNT }, (_, i) => {
      const angle = (0.12 + (0.76 * (i + 0.5)) / COUNT) * Math.PI, spread = 1 + ((i * 7) % 5) * 0.12;
      return { y: 0.25 + Math.sin(angle) * 1.45 * spread, z: Math.cos(angle) * 1.75 * spread, at: ((i * 0.618) % 1) * 2 * REACH, size: 1.2 + ((i * 3) % 4) * 0.45 };
    });
    this.level = 0;
    scene.add(this.mesh);
  }

  /** @param object coche al que rodean @param wake fuerza de la estela, de 0 a 1 */
  update(object, wake, speed, dt) {
    const target = wake > SHOW_FROM ? (wake - SHOW_FROM) / (1 - SHOW_FROM) : 0;
    this.level += (target - this.level) * Math.min(dt * 5, 1);
    this.mesh.visible = this.level > 0.02;
    if (!this.mesh.visible) return;
    this.material.opacity = 0.12 + 0.3 * this.level;
    this.mesh.position.copy(object.position);
    this.mesh.quaternion.copy(object.quaternion);
    const travel = calm?.matches ? 0 : Math.min(speed, 70) * 0.45 * dt;
    this.lines.forEach((line, i) => {
      line.at = (line.at + travel) % (2 * REACH);
      const x = REACH - line.at, fade = Math.sin((line.at / (2 * REACH)) * Math.PI); // nacen y mueren sin saltos
      this.dummy.position.set(x, line.y, line.z);
      this.dummy.scale.set(line.size * fade * (0.6 + this.level), fade, fade);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
