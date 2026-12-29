import * as THREE from 'three';
import { MeshBuilder } from './geometry.js';
import { Terrain } from './terrain.js';
import { createRng } from '../ai/genetic.js';
import { kerbHeight } from '../sim/track.js';
import { CONTACT, WORLD } from '../sim/config.js';
import { gridPlace, MAX_CARS } from '../sim/grand-prix.js';
import { GRID_RACE } from '../sim/tracks.js';

const GROUND_Y = -1.6;
const KERB = WORLD.kerbWidth; // lo que se ve es lo que se pisa
const TRIM = 0.4;
const LIFT = 0.02;
const WALL_HEIGHT = 0.95;
const SKIRT = 7; //    m de talud bajo el borde de la pista cuando hay relieve
const CHUNK = 256; //  muestras por trozo de pista: los que no se ven no se dibujan
const BOARD_CURVE = 1 / 95; // en un trazado medido, curvatura desde la que hay paneles

/** Construye todo el escenario de un circuito como un grupo desechable. */
export class TrackScenery {
  constructor(track) {
    this.track = track;
    this.group = new THREE.Group();
    this.resources = [];
    this.gates = [];
    this.#road();
    if (track.def.mode === GRID_RACE || track.def.rails) this.#barriers();
    if (track.def.mode === GRID_RACE) this.#gridMarks();
    this.#gates();
    this.#cornerBoards();
    this.#measure();
    if (track.def.relief) {
      this.terrain = new Terrain(track);
      this.group.add(this.terrain.group);
    } else {
      this.#ground();
      this.#nature();
    }
  }

  #keep(...resources) { this.resources.push(...resources); }

  #mesh(geometry, material, { cast = false, receive = false } = {}) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.matrixAutoUpdate = false;
    this.#keep(geometry, material);
    this.group.add(mesh);
    return mesh;
  }

  /** Punto a `offset` metros a la izquierda del eje, sobre la muestra i. */
  #edge(i, offset, y = 0) {
    const t = this.track, k = i % t.count;
    const before = (k + t.count - 1) % t.count;
    // Normal media entre tramos vecinos para que las bandas casen en las curvas.
    let nx = -(t.dirY[k] + t.dirY[before]), ny = t.dirX[k] + t.dirX[before];
    const len = Math.hypot(nx, ny);
    nx /= len; ny /= len;
    return [t.px[k] + nx * offset, t.ph[k] - t.bank[k] * offset + kerbHeight(t, t.kerb[k], Math.abs(offset)) + y, -(t.py[k] + ny * offset)];
  }

  /** Recorre la pista por trozos: `draw(b, i)` dibuja en `b` lo que va de la muestra i a la siguiente. */
  #along(material, draw) {
    const { count } = this.track;
    for (let from = 0; from < count; from += CHUNK) {
      const b = new MeshBuilder();
      for (let i = from; i < Math.min(from + CHUNK, count); i++) draw(b, i);
      this.#mesh(b.build(), material, { receive: true });
    }
  }

  #road() {
    const t = this.track, theme = t.def.theme;
    const half = t.halfRoad, total = t.halfTotal;
    const strip = (b, i, left, right, y = 0) =>
      b.quad(this.#edge(i, left, y), this.#edge(i, right, y), this.#edge(i + 1, right, y), this.#edge(i + 1, left, y));
    const base = (p) => (t.def.relief ? p[1] - SKIRT : GROUND_Y);
    const wall = (b, i, offset) => {
      const a = this.#edge(i, offset), c = this.#edge(i + 1, offset);
      const a0 = [a[0], base(a), a[2]], c0 = [c[0], base(c), c[2]];
      if (offset > 0) b.quad(a0, a, c, c0);
      else b.quad(a, a0, c0, c);
    };

    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const isConcrete = (i) => theme.concrete && /karussell/i.test(t.blocks[t.blockOf[i]].name) && Math.abs(t.curvature[i]) > 0.02;
    this.#along(material, (b, i) => {
      const alternate = t.blockOf[i] % 2 ? 1 : 0.93, asphalt = isConcrete(i) ? theme.concrete : theme.road; // se distinguen los bloques
      const curve = t.kerb[i] > 0 || t.kerb[i + 1] > 0;
      b.setColor(asphalt, alternate);
      strip(b, i, half - KERB, -half + KERB);
      if (curve) b.setColor((i >> 1) % 2 ? '#f7f4ee' : theme.accent);
      else b.setColor('#f7f4ee', 0.92);
      const kerb = curve ? KERB : 0.35;
      strip(b, i, half, half - kerb);
      strip(b, i, -half + kerb, -half);
      if (!curve) {
        b.setColor(asphalt, alternate);
        strip(b, i, half - kerb, half - KERB);
        strip(b, i, -half + KERB, -half + kerb);
      }
      b.setColor(theme.shoulder, i % 8 < 4 ? 1 : 0.94); // arcén: aún se puede volver
      strip(b, i, total - TRIM, half);
      strip(b, i, -half, -total + TRIM);
      b.setColor(theme.road, 0.62); // borde del bloque: a partir de aquí, caída
      strip(b, i, total, total - TRIM);
      strip(b, i, -total + TRIM, -total);
      wall(b, i, total);
      wall(b, i, -total);
      if (i % 6 < 3) {
        b.setColor('#f7f4ee', 0.75);
        strip(b, i, 0.12, -0.12, LIFT);
      }
    });

    // Línea de salida ajedrezada.
    const line = new MeshBuilder(), cells = 14;
    for (let row = 0; row < 2; row++) {
      for (let c = 0; c < cells; c++) {
        line.setColor((row + c) % 2 ? '#ffffff' : '#1b2036');
        const w = (half * 2) / cells, right = -half + c * w;
        const x0 = row * 1.1, x1 = x0 + 1.1;
        const at = (x, off) => {
          const p = this.#edge(0, off, LIFT);
          return [p[0] + t.dirX[0] * x, p[1], p[2] - t.dirY[0] * x];
        };
        line.quad(at(x0, right + w), at(x0, right), at(x1, right), at(x1, right + w));
      }
    }
    this.#mesh(line.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  }

  /** Muros a ambos lados. */
  #barriers() {
    const t = this.track, { rail, accent } = t.def.theme, outer = t.halfTotal, inner = outer - CONTACT.wallMargin;
    this.#along(new THREE.MeshLambertMaterial({ vertexColors: true }), (b, i) => {
      if (rail) b.setColor(rail, (i >> 1) % 2 ? 1 : 0.86);
      else b.setColor((i >> 2) % 2 ? '#f7f4ee' : accent);
      for (const side of [1, -1]) {
        const at = (k, offset, y) => this.#edge(k, side * offset, y);
        const face = [at(i, inner, 0), at(i + 1, inner, 0), at(i + 1, inner, WALL_HEIGHT), at(i, inner, WALL_HEIGHT)];
        const top = [face[3], face[2], at(i + 1, outer, WALL_HEIGHT), at(i, outer, WALL_HEIGHT)];
        const back = [top[3], top[2], at(i + 1, outer, -0.2), at(i, outer, -0.2)];
        for (const q of [face, top, back]) if (side > 0) b.quad(...q); else b.quad(q[3], q[2], q[1], q[0]);
      }
    });
  }

  /** Casillas de parrilla. */
  #gridMarks() {
    const t = this.track, b = new MeshBuilder();
    b.setColor('#f7f4ee');
    for (let slot = 0; slot < MAX_CARS; slot++) {
      const { back, lateral } = gridPlace(slot), front = t.length - back + 2.9;
      const i = Math.floor(front / t.spacing) % t.count, x = front - i * t.spacing;
      const mark = (x0, x1, y0, y1) => {
        const p = (dx, off) => {
          const e = this.#edge(i, off, LIFT);
          return [e[0] + t.dirX[i] * dx, e[1], e[2] - t.dirY[i] * dx];
        };
        b.quad(p(x0, y1), p(x0, y0), p(x1, y0), p(x1, y1));
      };
      mark(x, x + 0.25, lateral - 1.5, lateral + 1.5);
      mark(x - 1.8, x, lateral - 1.5, lateral - 1.3);
      mark(x - 1.8, x, lateral + 1.3, lateral + 1.5);
    }
    this.#mesh(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true }), { receive: true });
  }

  #gates() {
    const t = this.track;
    const span = t.halfTotal * 2, geometry = new MeshBuilder();
    geometry.setColor('#ffffff');
    geometry.box([0.7, 7, 0.7], [0, 2.7, t.halfTotal]).box([0.7, 7, 0.7], [0, 2.7, -t.halfTotal]);
    geometry.box([0.9, 1.1, span + 0.7], [0, 6.4, 0]);
    const built = geometry.build();
    this.gateMaterials = {
      pending: new THREE.MeshLambertMaterial({ vertexColors: true, color: t.def.theme.accent, emissive: t.def.theme.accent, emissiveIntensity: 0.3 }),
      passed: new THREE.MeshLambertMaterial({ vertexColors: true, color: '#8d93a8' }),
      finish: new THREE.MeshLambertMaterial({ vertexColors: true, color: '#ffd23f', emissive: '#ffd23f', emissiveIntensity: 0.25 }),
    };
    this.#keep(built, ...Object.values(this.gateMaterials));
    t.checkpoints.forEach((s, n) => {
      const finish = n === t.checkpoints.length - 1;
      if (!finish && t.def.mode === GRID_RACE) return; // por vueltas solo cuenta la meta
      const i = Math.round(s / t.spacing) % t.count;
      const gate = new THREE.Mesh(built, finish ? this.gateMaterials.finish : this.gateMaterials.pending);
      gate.position.set(t.px[i], t.ph[i], -t.py[i]);
      gate.rotation.set(-t.bank[i], t.heading[i], 0, 'YZX');
      gate.castShadow = true;
      this.gates.push(gate);
      this.group.add(gate);
    });
  }

  /** Pinta como superados los checkpoints anteriores a `next`. */
  setProgress(next) {
    for (let n = 0; n < this.gates.length - 1; n++) {
      this.gates[n].material = n < next ? this.gateMaterials.passed : this.gateMaterials.pending;
    }
  }

  /** Paneles con flecha en el exterior de las curvas: anuncian el giro desde lejos. */
  #cornerBoards() {
    const t = this.track, spots = [];
    for (let i = 0; i < t.count; i += 5) {
      const { type } = t.blocks[t.blockOf[i]], k = t.curvature[i];
      const turn = t.def.path ? (Math.abs(k) > BOARD_CURVE ? Math.sign(k) : 0) : type === 'L' ? 1 : type === 'R' ? -1 : 0;
      if (turn) spots.push({ i, side: -turn });
    }
    const face = new MeshBuilder();
    face.setColor('#1b2036').box([0.25, 1.7, 3.2], [0, 1.25, 0]);
    face.setColor('#ffd23f');
    // Dos galones en la cara que mira a la pista (-x), apuntando a +z.
    for (const z of [-0.95, 0.35]) {
      const x = -0.14, tip = z + 0.75;
      face.quad([x, 1.25, tip], [x, 1.85, z], [x, 1.85, z - 0.4], [x, 1.25, tip - 0.4]);
      face.quad([x, 1.25, tip - 0.4], [x, 0.65, z - 0.4], [x, 0.65, z], [x, 1.25, tip]);
    }
    const geometry = face.build();
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const boards = new THREE.InstancedMesh(geometry, material, spots.length);
    const dummy = new THREE.Object3D();
    spots.forEach(({ i, side }, n) => {
      const p = this.#edge(i, side * (t.halfTotal - 0.4));
      dummy.position.set(p[0], p[1], p[2]);
      // -x local mira hacia el eje y +z local queda en el sentido de la marcha.
      dummy.rotation.y = t.heading[i] + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
      dummy.scale.z = side > 0 ? 1 : -1;
      dummy.updateMatrix();
      boards.setMatrixAt(n, dummy.matrix);
    });
    boards.castShadow = true;
    this.#keep(geometry, material, boards);
    this.group.add(boards);
  }

  #ground() {
    const { theme, unit } = this.track.def;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = theme.ground; ctx.fillRect(0, 0, 2, 2);
    ctx.fillStyle = theme.groundAlt; ctx.fillRect(0, 0, 1, 1); ctx.fillRect(1, 1, 1, 1);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    const size = unit * 160;
    texture.repeat.set(80, 80);
    const mesh = this.#mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ map: texture }), { receive: true });
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = GROUND_Y;
    mesh.updateMatrix();
    this.#keep(texture);
  }

  #measure() {
    const t = this.track;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < t.count; i++) {
      x0 = Math.min(x0, t.px[i]); x1 = Math.max(x1, t.px[i]);
      y0 = Math.min(y0, t.py[i]); y1 = Math.max(y1, t.py[i]);
    }
    this.bounds = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, radius: Math.hypot(x1 - x0, y1 - y0) / 2 };
  }

  #nature() {
    const t = this.track, rng = createRng(t.length * 1000);
    const farFromRoad = (x, y, margin) => {
      for (let i = 0; i < t.count; i += 4) if (Math.hypot(t.px[i] - x, t.py[i] - y) < margin) return false;
      return true;
    };

    const tree = new MeshBuilder();
    tree.setColor('#7a5a48').box([0.7, 2, 0.7], [0, 1, 0]);
    tree.setColor('#ffffff').box([4.2, 3, 4.2], [0, 3.2, 0], { taperX: 0.45, taperZ: 0.45 });
    tree.setColor('#ffffff', 1.12).box([3, 3, 3], [0, 5.4, 0], { taperX: 0.05, taperZ: 0.05 });
    const hill = new MeshBuilder();
    hill.setColor('#ffffff').box([2, 1, 2], [0, 0.5, 0], { taperX: 0.45, taperZ: 0.5, lean: 0.08 });

    const place = (builder, count, margin, spread, scaleOf, colorOf) => {
      const geometry = builder.build();
      const material = new THREE.MeshLambertMaterial({ vertexColors: true });
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      const dummy = new THREE.Object3D(), color = new THREE.Color();
      let n = 0;
      for (let tries = 0; n < count && tries < count * 20; tries++) {
        const a = rng.uniform() * Math.PI * 2;
        const r = this.bounds.radius * (spread[0] + (spread[1] - spread[0]) * Math.sqrt(rng.uniform()));
        const x = this.bounds.x + Math.cos(a) * r, y = this.bounds.y + Math.sin(a) * r;
        if (!farFromRoad(x, y, margin)) continue;
        dummy.position.set(x, GROUND_Y, -y);
        dummy.rotation.y = rng.uniform() * Math.PI;
        scaleOf(dummy.scale, rng);
        dummy.updateMatrix();
        mesh.setMatrixAt(n, dummy.matrix);
        mesh.setColorAt(n, colorOf(color, rng));
        n++;
      }
      mesh.count = n;
      mesh.castShadow = true;
      this.#keep(geometry, material, mesh);
      this.group.add(mesh);
    };
    const { ground, sky } = t.def.theme;
    place(tree, 260, t.halfTotal + 7, [0, 1.35],
      (s, r) => s.setScalar(0.8 + r.uniform() * 0.9),
      (c, r) => c.set(ground).offsetHSL(0.02, 0.04, -0.17 - r.uniform() * 0.08));
    place(hill, 26, 90, [1.7, 2.9],
      (s, r) => s.set(50 + r.uniform() * 80, 25 + r.uniform() * 70, 50 + r.uniform() * 80),
      (c, r) => c.set(ground).lerp(new THREE.Color(sky), 0.35 + r.uniform() * 0.25));
  }

  dispose() {
    this.group.removeFromParent();
    this.terrain?.dispose();
    for (const resource of this.resources) resource.dispose();
  }
}
