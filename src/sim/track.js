import { CONTACT, PHYSICS_VERSION, SLIPSTREAM, WORLD } from './config.js';
import { DEFAULT_VEHICLE } from './vehicles.js';

const SAMPLE_SPACING = 2; // m entre muestras del eje
const FINE_SPACING = 0.5; // m del trazado intermedio que se suaviza
const EASING = 16; //        m, semiancho del suavizado: la curvatura entra y sale en unos 25 m
const PATH_EASING = 4.5; //  m; un trazado medido ya es suave, basta con unir sus puntos
const KERB_FROM = 1 / 220, KERB_FULL = 1 / 130; // curvaturas entre las que aparece el piano
const BANK_RADIUS = 40; //   m; por debajo de este radio el peralte se acerca al máximo del circuito
const TAU = Math.PI * 2;

const smootherstep = (t) => t * t * t * (t * (t * 6 - 15) + 10);

export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
}

/** @returns {{type:string,size:number,shift:number,rise:number}[]} */
export function parseLayout(layout) {
  return layout.trim().split(/\s+/).map((token) => {
    const m = /^(S|L|R|XL|XR)(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?([+-]\d+(?:\.\d+)?)?$/.exec(token);
    if (!m) throw new Error(`Bloque de circuito no válido: "${token}"`);
    return { type: m[1], size: +m[2], shift: +(m[3] ?? 1), rise: +(m[4] ?? 0) };
  });
}

/** Punto de un bloque en coordenadas locales (u = avance, v = izquierda), t en [0, 1]. */
function blockPoint({ type, size, shift }, t) {
  if (type === 'S') return [size * t, 0];
  if (type === 'XL') return [size * t, shift * smootherstep(t)];
  if (type === 'XR') return [size * t, -shift * smootherstep(t)];
  const a = (t * Math.PI) / 2;
  return [size * Math.sin(a), (type === 'L' ? 1 : -1) * size * (1 - Math.cos(a))];
}

/** Recorre los bloques y devuelve una polilínea densa (~0,25 m) del eje. */
function traceBlocks(blocks, unit) {
  const points = []; // {x, y, h, block}
  let ox = 0, oy = 0, oh = 0, dir = 0; // dir en cuartos de vuelta
  blocks.forEach((block, index) => {
    const c = Math.round(Math.cos((dir * Math.PI) / 2));
    const s = Math.round(Math.sin((dir * Math.PI) / 2));
    const steps = Math.ceil((block.size * unit * 1.6) / 0.25);
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      const [u, v] = blockPoint(block, t);
      points.push({
        x: (ox + u * c - v * s) * unit,
        y: (oy + u * s + v * c) * unit,
        h: oh + block.rise * smootherstep(t),
        block: index,
      });
    }
    const [u, v] = blockPoint(block, 1);
    ox += u * c - v * s;
    oy += u * s + v * c;
    oh += block.rise;
    if (block.type === 'L') dir++;
    if (block.type === 'R') dir--;
  });
  return { points, end: { x: ox, y: oy, h: oh, dir: ((dir % 4) + 4) % 4 } };
}

const PATH_FIELDS = 4; // x, y, altura y peralte (ver `nordschleife.js`)

/** Polilínea cerrada de un trazado medido, con el peralte de cada punto y el tramo con nombre al que pertenece. */
function tracePath({ points, sections }) {
  const bytes = Uint8Array.from(atob(points), (c) => c.charCodeAt(0)), view = new DataView(bytes.buffer);
  const count = bytes.length / 2 / PATH_FIELDS, field = (i, k) => view.getInt16((i * PATH_FIELDS + k) * 2, true);
  const out = { x: new Float64Array(count), y: new Float64Array(count), h: new Float64Array(count), tilt: new Float64Array(count), block: new Uint16Array(count) };
  let x = 0, y = 0, h = 0, along = 0, block = 0;
  for (let i = 0; i < count; i++) {
    while (block + 1 < sections.length && along >= sections[block + 1][1]) block++;
    out.x[i] = x / 100; out.y[i] = y / 100; out.h[i] = h / 100; // sumas en enteros: cierra exacto
    out.tilt[i] = field(i, 3) / 1e4;
    out.block[i] = block;
    x += field(i, 0); y += field(i, 1); h += field(i, 2);
    along += Math.hypot(field(i, 0), field(i, 1)) / 100;
  }
  return out;
}

/** Reparte `count` muestras a distancia constante sobre una polilínea cerrada. */
function resample({ x, y, h, block, tilt = null }, spacing) {
  const n = x.length, cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    cum[i + 1] = cum[i] + Math.hypot(x[j] - x[i], y[j] - y[i]);
  }
  const length = cum[n], count = Math.round(length / spacing);
  const out = {
    length, x: new Float64Array(count), y: new Float64Array(count), h: new Float64Array(count), block: new Uint16Array(count),
    tilt: tilt && new Float64Array(count),
  };
  for (let i = 0, j = 0; i < count; i++) {
    const s = (i * length) / count;
    while (cum[j + 1] < s) j++;
    const k = (j + 1) % n, t = (s - cum[j]) / (cum[j + 1] - cum[j]);
    out.x[i] = x[j] + (x[k] - x[j]) * t;
    out.y[i] = y[j] + (y[k] - y[j]) * t;
    out.h[i] = h[j] + (h[k] - h[j]) * t;
    if (tilt) out.tilt[i] = tilt[j] + (tilt[k] - tilt[j]) * t;
    out.block[i] = block[j];
  }
  return out;
}

/** Media móvil en campana sobre una secuencia cerrada; `reach` = muestras a cada lado. */
function smoothLoop(values, reach) {
  const n = values.length, out = new Float64Array(n);
  let sum = 0;
  const kernel = Array.from({ length: 2 * reach + 1 }, (_, k) => {
    const weight = 1 + Math.cos((Math.PI * (k - reach)) / (reach + 1));
    sum += weight;
    return weight;
  });
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = 0; k <= 2 * reach; k++) acc += kernel[k] * values[(i + k - reach + n) % n];
    out[i] = acc / sum;
  }
  return out;
}

function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Polilínea y bloques de un circuito hecho por bloques. */
function traceLayout(def) {
  const blocks = parseLayout(def.layout);
  const { points, end } = traceBlocks(blocks, def.unit);
  if (Math.hypot(end.x, end.y) > 1e-6 || end.dir !== 0 || Math.abs(end.h) > 1e-6) {
    throw new Error(
      `El circuito "${def.id}" no cierra: termina en (${end.x}, ${end.y}) unidades, ` +
      `altura ${end.h} m, rumbo ${end.dir * 90}°`,
    );
  }
  return {
    blocks,
    line: { x: points.map((p) => p.x), y: points.map((p) => p.y), h: points.map((p) => p.h), block: points.map((p) => p.block) },
  };
}

/**
 * Convierte la definición en arrays planos muestreados a distancia constante.
 * El plano de simulación es (x, y) con giro antihorario positivo; `h` es la altura.
 * @param vehicle coche con el que se corre: no cambia el trazado, pero sí la huella de los tiempos
 */
export function buildTrack(def, vehicle = DEFAULT_VEHICLE) {
  const { path } = def;
  const { blocks, line } = path ? { blocks: path.sections.map(([name]) => ({ type: 'S', name })), line: tracePath(path) } : traceLayout(def);

  // Los bloques pasan de golpe de recta a arco. Suavizar el trazado convierte esos saltos en
  // entradas y salidas progresivas, y al ser una secuencia cerrada el circuito sigue cerrando.
  const fine = resample(line, FINE_SPACING);
  const reach = Math.round((path ? PATH_EASING : EASING) / FINE_SPACING);
  fine.x = smoothLoop(fine.x, reach);
  fine.y = smoothLoop(fine.y, reach);
  if (path) fine.h = smoothLoop(fine.h, reach);
  const even = resample(fine, SAMPLE_SPACING);
  const { length } = even, count = even.x.length, spacing = length / count;

  const closed = (values, Type) => {
    const out = new Type(count + 1);
    out.set(values);
    out[count] = out[0];
    return out;
  };
  const px = closed(even.x, Float64Array), py = closed(even.y, Float64Array), ph = closed(even.h, Float64Array);
  const blockOf = closed(even.block, Uint16Array);

  // Tramo i: de la muestra i a la i+1. dir = vector unitario; chord = longitud real.
  const dirX = new Float64Array(count), dirY = new Float64Array(count);
  const chord = new Float64Array(count), step = new Float64Array(count);
  // Rumbo sin saltos de ±π y duplicado (dos vueltas) para mirar adelante sin módulos.
  const heading = new Float64Array(count * 2);
  for (let i = 0; i < count; i++) {
    const dx = px[i + 1] - px[i], dy = py[i + 1] - py[i];
    chord[i] = Math.hypot(dx, dy);
    dirX[i] = dx / chord[i];
    dirY[i] = dy / chord[i];
    step[i] = (ph[i + 1] - ph[i]) / chord[i];
    const a = Math.atan2(dy, dx);
    heading[i] = i === 0 ? a : heading[i - 1] + wrapAngle(a - heading[i - 1]);
  }
  const lapTurn = heading[count - 1] + wrapAngle(heading[0] - heading[count - 1]) - heading[0];
  for (let i = 0; i < count; i++) heading[count + i] = heading[i] + lapTurn;

  // Pendiente y curvatura vertical en cada muestra, suavizadas para que la suspensión lea una
  // superficie continua y no los escalones entre tramos.
  const slope = new Float64Array(count + 1), crest = new Float64Array(count + 1);
  for (let i = 0; i <= count; i++) slope[i] = (step[i % count] + step[(i + count - 1) % count]) / 2;
  for (let i = 0; i <= count; i++) {
    crest[i] = (slope[(i + 2) % count] - slope[(i + count - 2) % count]) / (4 * spacing);
  }

  // Curvatura (positiva = izquierda) y peralte, que levanta el lado exterior: la altura de la
  // pista a `offset` metros del eje es ph - bank · offset.
  const turn = new Float64Array(count);
  for (let i = 0; i < count; i++) turn[i] = wrapAngle(heading[i] - heading[(i + count - 1) % count]) / spacing;
  const maxBank = ((def.banking ?? 0) * Math.PI) / 180;
  const curvature = closed(smoothLoop(turn, 2), Float64Array);
  const bank = closed(path ? smoothLoop(even.tilt, 2) : smoothLoop(turn, 9).map((k) => {
    const sharpness = k * BANK_RADIUS;
    return (maxBank * sharpness) / Math.sqrt(1 + sharpness * sharpness);
  }), Float64Array);

  // Presencia del piano en cada muestra, de 0 (recta) a 1.
  const kerb = curvature.map((k) => Math.min(Math.max((Math.abs(k) - KERB_FROM) / (KERB_FULL - KERB_FROM), 0), 1));

  const halfRoad = def.roadWidth / 2;
  const cpCount = def.checkpoints;
  const checkpoints = new Float64Array(cpCount); // el último es la meta
  for (let i = 0; i < cpCount; i++) checkpoints[i] = (length * (i + 1)) / cpCount;

  return withVehicle({
    id: def.id,
    def,
    blocks,
    length, count, spacing,
    px, py, ph, dirX, dirY, chord, slope, crest, curvature, bank, kerb, heading, blockOf,
    halfRoad,
    halfTotal: halfRoad + def.shoulder,
    checkpoints,
  }, vehicle);
}

/** El mismo circuito para otro coche: comparte los arrays y solo cambia la huella. */
export function withVehicle(track, vehicle) {
  const { def } = track;
  return {
    ...track,
    vehicle,
    /** Identifica geometría + física + coche: los tiempos solo son comparables si coincide. */
    hash: hashString(JSON.stringify([
      PHYSICS_VERSION, WORLD, vehicle.tuning, def.layout ?? def.path.points, def.unit, def.roadWidth, def.shoulder, def.checkpoints, def.banking ?? 0,
      ...(def.mode === 'carrera' ? [CONTACT, SLIPSTREAM] : def.rails ? [CONTACT] : []),
    ])),
  };
}

/**
 * Tramo más cercano a (x, y) buscando desde `index` hacia los vecinos: O(1) si el coche se ha
 * movido poco. Devuelve el nuevo índice.
 */
export function nearestSegment(track, x, y, index) {
  const { px, py, dirX, dirY, chord } = track, last = track.count - 1;
  let i = index;
  for (let guard = 0; guard < 8; guard++) {
    const along = (x - px[i]) * dirX[i] + (y - py[i]) * dirY[i];
    if (along < 0) i = i === 0 ? last : i - 1;
    else if (along > chord[i]) i = i === last ? 0 : i + 1;
    else break;
  }
  return i;
}

/**
 * Relieve del piano a `edge` metros del eje (en valor absoluto): sube hacia fuera y el arcén vuelve a
 * bajar. Lo comparten la física y el dibujo. `kerb` es la presencia del piano en ese punto.
 */
export function kerbHeight(track, kerb, edge) {
  const beyond = edge - track.halfRoad;
  const shape = beyond < 0 ? 1 + beyond / WORLD.kerbWidth : 1 - beyond / (track.halfTotal - track.halfRoad);
  return shape > 0 ? WORLD.kerbRise * kerb * shape : 0;
}

/** Fracción [0, 1] recorrida del tramo `i`. */
export function segmentFraction(track, x, y, i) {
  const f = ((x - track.px[i]) * track.dirX[i] + (y - track.py[i]) * track.dirY[i]) / track.chord[i];
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

/** Distancia mínima entre tramos no contiguos; detecta circuitos que se solapan. */
export function minClearance(track, ignoreMeters = 60) {
  const skip = Math.ceil(ignoreMeters / track.spacing);
  let best = Infinity;
  for (let i = 0; i < track.count; i += 2) {
    for (let j = i + skip; j < track.count; j += 2) {
      if (track.count - j + i < skip) continue;
      best = Math.min(best, Math.hypot(track.px[i] - track.px[j], track.py[i] - track.py[j]));
    }
  }
  return best;
}
