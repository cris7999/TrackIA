import * as THREE from 'three';

/** Acumula triángulos con color por vértice y normales planas en una sola geometría. */
export class MeshBuilder {
  constructor() {
    this.positions = [];
    this.colors = [];
    this.color = new THREE.Color();
  }

  setColor(color, shade = 1) {
    this.color.set(color).multiplyScalar(shade);
    return this;
  }

  #vertex(p) {
    this.positions.push(p[0], p[1], p[2]);
    this.colors.push(this.color.r, this.color.g, this.color.b);
  }

  triangle(a, b, c) { this.#vertex(a); this.#vertex(b); this.#vertex(c); return this; }

  /** Vértices en orden antihorario vistos desde fuera. */
  quad(a, b, c, d) { return this.triangle(a, b, c).triangle(a, c, d); }

  /**
   * Caja [largo x, alto y, ancho z] centrada en `at`. `taper` estrecha la cara superior y
   * `lean` la desplaza en x: basta para carrocerías low-poly.
   */
  box([lx, ly, lz], [x, y, z], { taperX = 1, taperZ = 1, lean = 0 } = {}) {
    const bx = lx / 2, bz = lz / 2, tx = bx * taperX, tz = bz * taperZ, y0 = y - ly / 2, y1 = y + ly / 2;
    const b = [[x - bx, y0, z - bz], [x + bx, y0, z - bz], [x + bx, y0, z + bz], [x - bx, y0, z + bz]];
    const t = [[x - tx + lean, y1, z - tz], [x + tx + lean, y1, z - tz], [x + tx + lean, y1, z + tz], [x - tx + lean, y1, z + tz]];
    this.quad(t[0], t[3], t[2], t[1]).quad(b[0], b[1], b[2], b[3]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(b[j], b[i], t[i], t[j]);
    }
    return this;
  }

  /** Rueda: prisma de `sides` lados con el eje en z. */
  wheel(radius, width, [x, y, z], sides = 10) {
    const w = width / 2;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2, b = ((i + 1) / sides) * Math.PI * 2;
      const ax = x + Math.cos(a) * radius, ay = y + Math.sin(a) * radius;
      const bx = x + Math.cos(b) * radius, by = y + Math.sin(b) * radius;
      this.quad([ax, ay, z + w], [ax, ay, z - w], [bx, by, z - w], [bx, by, z + w]);
      this.triangle([x, y, z + w], [ax, ay, z + w], [bx, by, z + w]);
      this.triangle([x, y, z - w], [bx, by, z - w], [ax, ay, z - w]);
    }
    return this;
  }

  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return geometry;
  }
}
