import * as THREE from 'three';
import { MeshBuilder } from './geometry.js';
import { createRng } from '../ai/genetic.js';
import { EIFEL } from './eifel.js';
import { SANTERNO } from './santerno.js';

/** Copas de cada tipo de árbol, de abajo arriba: [tamaño, altura, estrechamiento, tono]. */
const FIR = { color: '#3f6b43', crown: [[[4, 3.4, 4], 3, 0.42, 0.92], [[2.7, 4, 2.7], 6.1, 0.04, 1.08]] };
const LEAFY = { color: '#5b8a3c', crown: [[[4.2, 1.8, 4.2], 2.5, 1.25, 0.86], [[5.2, 2.6, 5.2], 4.7, 0.6, 1.06]] };

/** Por circuito: su relieve, sus árboles, metros de pista por árbol y lado, y árboles sueltos más allá. */
const RELIEFS = {
  eifel: { map: EIFEL, tree: FIR, spacing: 4.5, loose: 11000 },
  santerno: { map: SANTERNO, tree: LEAFY, spacing: 11, loose: 1900 },
};

const FINE_SIZE = 8; //      m de las celdas del relieve cerca de la pista
const NEAR = 70; //          m al eje hasta los que se afina
const SINK = 0.45; //        m que el terreno queda por debajo del borde de la pista
const FLAT = 12, BLEND = 42; // m desde el borde: hasta aquí sigue a la pista, y desde aquí es el monte real
const BLOCK_SIZE = 288; //   m por lado de cada trozo de malla: fuera de la vista no se dibuja

const smoothstep = (t) => { const x = Math.min(Math.max(t, 0), 1); return x * x * (3 - 2 * x); };

/** Muestra del eje más cercana a un punto, con una rejilla para no recorrer el circuito entero. */
class RoadIndex {
  constructor(track, reach) {
    this.track = track;
    this.reach = reach;
    this.cells = new Map();
    for (let i = 0; i < track.count; i += 2) {
      const key = this.#key(Math.floor(track.px[i] / reach), Math.floor(track.py[i] / reach));
      if (!this.cells.has(key)) this.cells.set(key, []);
      this.cells.get(key).push(i);
    }
  }

  #key(cx, cy) { return cx * 100003 + cy; }

  /** Llama a `visit(i, distancia²)` con las muestras que pueden estar a menos de `reach`. */
  #around(x, y, visit) {
    const { track, reach } = this, cx = Math.floor(x / reach), cy = Math.floor(y / reach);
    for (let a = cx - 1; a <= cx + 1; a++) {
      for (let b = cy - 1; b <= cy + 1; b++) {
        for (const i of this.cells.get(this.#key(a, b)) ?? []) visit(i, (track.px[i] - x) ** 2 + (track.py[i] - y) ** 2);
      }
    }
  }

  /** @returns {{i: number, distance: number}} `i` = -1 si no hay pista a menos de `reach` */
  nearest(x, y) {
    let i = -1, best = this.reach ** 2;
    this.#around(x, y, (k, d) => { if (d < best) { best = d; i = k; } });
    return { i, distance: Math.sqrt(best) };
  }

  /** Si a menos de `within` metros pasa otro tramo de la pista (no el de la muestra `i`), su punto más cercano; si no, -1. */
  other(x, y, i, within) {
    const { count } = this.track, apart = 60;
    let other = -1, best = within * within;
    this.#around(x, y, (k, d) => {
      const gap = Math.abs(k - i);
      if (d < best && Math.min(gap, count - gap) > apart) { best = d; other = k; }
    });
    return other;
  }
}

function decodeHeights({ heights, columns, rows }) {
  const bytes = Uint8Array.from(atob(heights), (c) => c.charCodeAt(0)), view = new DataView(bytes.buffer);
  const out = new Float32Array(columns * rows);
  for (let i = 0, h = 0; i < out.length; i++) out[i] = (h += view.getInt16(i * 2, true)) / 10;
  return out;
}

/**
 * Terreno real alrededor de un circuito, con su bosque. Junto a la pista el suelo se amolda a ella; a partir de
 * unos 40 m es el del mapa. Las celdas cercanas van más finas para poder seguir taludes y curvas.
 */
export class Terrain {
  constructor(track) {
    this.track = track;
    this.relief = RELIEFS[track.def.relief];
    this.map = this.relief.map;
    this.grid = decodeHeights(this.map);
    this.road = new RoadIndex(track, NEAR + 1);
    this.group = new THREE.Group();
    this.forest = new THREE.Group(); // aparte: desde el aire no se distingue y pesa
    this.group.add(this.forest);
    this.resources = [];
    this.#ground();
    this.#forest();
  }

  /** Altura del mapa, sin la pista. */
  #wild(x, y) {
    const { cell, columns, rows, x0, y0 } = this.map;
    const u = Math.min(Math.max((x - x0) / cell, 0), columns - 1.001), v = Math.min(Math.max((y - y0) / cell, 0), rows - 1.001);
    const a = Math.floor(u), b = Math.floor(v), f = u - a, g = v - b, at = b * columns + a, { grid } = this;
    return (grid[at] * (1 - f) + grid[at + 1] * f) * (1 - g) + (grid[at + columns] * (1 - f) + grid[at + columns + 1] * f) * g;
  }

  /** Altura del suelo pegado a la pista en la muestra `i`. */
  #verge(x, y, i) {
    const { track } = this, dx = x - track.px[i], dy = y - track.py[i];
    const side = track.dirX[i] * dy - track.dirY[i] * dx, along = track.dirX[i] * dx + track.dirY[i] * dy;
    const offset = Math.min(Math.max(side, -track.halfTotal), track.halfTotal);
    return track.ph[i] + track.slope[i] * along - track.bank[i] * offset - SINK;
  }

  height(x, y) {
    const { track } = this, { i, distance } = this.road.nearest(x, y), wild = this.#wild(x, y);
    if (i < 0) return wild;
    const beyond = distance - track.halfTotal;
    if (beyond > BLEND) return wild;
    let verge = this.#verge(x, y, i);
    // Donde dos tramos casi se tocan manda el más bajo: el suelo no puede asomar por encima de ninguno.
    const other = beyond < FLAT ? this.road.other(x, y, i, track.halfTotal + FLAT) : -1;
    if (other >= 0) verge = Math.min(verge, this.#verge(x, y, other));
    return verge + (wild - verge) * smoothstep((beyond - FLAT) / (BLEND - FLAT));
  }

  #add(group, mesh, ...resources) {
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.resources.push(...resources);
    group.add(mesh);
  }

  #ground() {
    const { cell, columns, rows, x0, y0 } = this.map, { theme } = this.track.def;
    const FINE = Math.round(cell / FINE_SIZE), BLOCK = Math.round(BLOCK_SIZE / cell), step = cell / FINE;
    const fine = new Uint8Array(columns * rows); // celdas que toca la pista o su orilla
    const { track } = this, reach = Math.ceil(NEAR / cell);
    for (let k = 0; k < track.count; k += 4) {
      const cx = Math.floor((track.px[k] - x0) / cell), cy = Math.floor((track.py[k] - y0) / cell);
      for (let a = cx - reach; a <= cx + reach; a++) {
        for (let b = cy - reach; b <= cy + reach; b++) {
          const dx = Math.max(x0 + a * cell - track.px[k], track.px[k] - x0 - (a + 1) * cell, 0);
          const dy = Math.max(y0 + b * cell - track.py[k], track.py[k] - y0 - (b + 1) * cell, 0);
          if (dx * dx + dy * dy < NEAR * NEAR) fine[b * columns + a] = 1;
        }
      }
    }
    const isFine = (a, b) => a >= 0 && b >= 0 && a < columns - 1 && b < rows - 1 && fine[b * columns + a] === 1;
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.resources.push(material);
    const colors = [theme.ground, theme.groundAlt];
    const quad = (b, x, y, size, h, tone) => {
      const p = (dx, dy, height) => [x + dx * size, height, -(y + dy * size)];
      const steep = Math.max(Math.abs(h[1] - h[0]), Math.abs(h[3] - h[0])) / size;
      b.setColor(colors[tone & 1], 1 - Math.min(steep * 0.35, 0.22));
      b.quad(p(0, 0, h[0]), p(1, 0, h[1]), p(1, 1, h[2]), p(0, 1, h[3]));
    };
    for (let A = 0; A < columns - 1; A += BLOCK) {
      for (let B = 0; B < rows - 1; B += BLOCK) {
        const builder = new MeshBuilder();
        for (let a = A; a < Math.min(A + BLOCK, columns - 1); a++) {
          for (let b = B; b < Math.min(B + BLOCK, rows - 1); b++) {
            const x = x0 + a * cell, y = y0 + b * cell;
            const corner = (i, j) => this.height(x + i * cell, y + j * cell);
            const c = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
            if (!isFine(a, b)) { quad(builder, x, y, cell, c, a + b); continue; }
            // En el lado que da a una celda gruesa los puntos siguen su arista recta: así no quedan grietas.
            const straight = [!isFine(a - 1, b), !isFine(a + 1, b), !isFine(a, b - 1), !isFine(a, b + 1)];
            const at = (i, j) => {
              if (i === 0 && straight[0]) return c[0] + ((c[3] - c[0]) * j) / FINE;
              if (i === FINE && straight[1]) return c[1] + ((c[2] - c[1]) * j) / FINE;
              if (j === 0 && straight[2]) return c[0] + ((c[1] - c[0]) * i) / FINE;
              if (j === FINE && straight[3]) return c[3] + ((c[2] - c[3]) * i) / FINE;
              return this.height(x + i * step, y + j * step);
            };
            const h = [];
            for (let j = 0; j <= FINE; j++) for (let i = 0; i <= FINE; i++) h.push(at(i, j));
            for (let j = 0; j < FINE; j++) {
              for (let i = 0; i < FINE; i++) {
                const k = j * (FINE + 1) + i;
                quad(builder, x + i * step, y + j * step, step, [h[k], h[k + 1], h[k + FINE + 2], h[k + FINE + 1]], a + b);
              }
            }
          }
        }
        const geometry = builder.build(), mesh = new THREE.Mesh(geometry, material);
        mesh.receiveShadow = true;
        this.#add(this.group, mesh, geometry);
      }
    }
  }

  /** Árboles: una hilera irregular a cada lado de la pista y bosque suelto detrás. Agrupados por zonas. */
  #forest() {
    const { track, map, relief } = this, { cell, columns, rows, x0, y0 } = map, rng = createRng(20832);
    const zones = new Map(), zoneSize = BLOCK_SIZE;
    const plant = (x, y, scale) => {
      const key = `${Math.floor((x - x0) / zoneSize)}/${Math.floor((y - y0) / zoneSize)}`;
      if (!zones.has(key)) zones.set(key, []);
      zones.get(key).push([x, y, scale]);
    };
    const clear = track.halfTotal + 5;
    for (let s = 0; s < track.length; s += relief.spacing) {
      const i = Math.floor(s / track.spacing);
      for (const side of [1, -1]) {
        const out = clear + 1.5 + rng.uniform() ** 1.6 * 42, x = track.px[i] - track.dirY[i] * side * out, y = track.py[i] + track.dirX[i] * side * out;
        if (this.road.nearest(x, y).distance > clear) plant(x, y, 0.85 + rng.uniform() * 1);
      }
    }
    for (let n = 0; n < relief.loose; n++) {
      const x = x0 + rng.uniform() * (columns - 1) * cell, y = y0 + rng.uniform() * (rows - 1) * cell;
      const { i, distance } = this.road.nearest(x, y);
      if (i < 0 || distance > 60) plant(x, y, 1.6 + rng.uniform() * 1.6); // lejos: menos árboles, más grandes
    }
    const tree = new MeshBuilder();
    tree.setColor('#6d5442').box([0.6, 1.6, 0.6], [0, 0.6, 0]);
    for (const [size, y, taper, shade] of relief.tree.crown) tree.setColor('#ffffff', shade).box(size, [0, y, 0], { taperX: taper, taperZ: taper });
    const geometry = tree.build(), material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.resources.push(geometry, material);
    const dummy = new THREE.Object3D(), color = new THREE.Color();
    for (const trees of zones.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, trees.length);
      trees.forEach(([x, y, scale], n) => {
        dummy.position.set(x, this.height(x, y) - 0.3, -y);
        dummy.rotation.y = rng.uniform() * Math.PI;
        dummy.scale.set(scale, scale * (0.9 + rng.uniform() * 0.5), scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(n, dummy.matrix);
        mesh.setColorAt(n, color.set(relief.tree.color).offsetHSL((rng.uniform() - 0.5) * 0.05, 0.02, (rng.uniform() - 0.5) * 0.09));
      });
      mesh.castShadow = true;
      mesh.computeBoundingSphere();
      this.#add(this.forest, mesh, mesh);
    }
  }

  dispose() { for (const resource of this.resources) resource.dispose(); }
}
