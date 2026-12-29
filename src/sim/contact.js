import { CONTACT as C } from './config.js';

const PASSES = 4; //        repasos por tick: bastan para montoneras de varios coches
/** Metros que ocupa un coche como mucho desde su centro de gravedad, con holgura. */
const reach = ({ halfLength, centerOffset, halfWidth }) => halfLength + Math.abs(centerOffset) + halfWidth * 0.3 + 0.5;
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** Resultado del último `overlap`; se reutiliza para no reservar memoria. */
const hit = { nx: 0, ny: 0, depth: 0, px: 0, py: 0 };

/** Medio tamaño de la caja de un coche proyectada sobre la dirección (x, y). */
const extent = (body, cos, sin, x, y) =>
  body.halfLength * Math.abs(cos * x + sin * y) + body.halfWidth * Math.abs(cos * y - sin * x);

/**
 * ¿Se solapan las cajas de `a` y `b`? Ejes separadores: se prueban los cuatro lados y se queda con
 * el de menor penetración. Devuelve los metros de solape (0 = no se tocan) y deja en `hit` la
 * normal (de a hacia b), la profundidad y el punto.
 */
export function overlap(a, b) {
  const ca = Math.cos(a.heading), sa = Math.sin(a.heading), cb = Math.cos(b.heading), sb = Math.sin(b.heading);
  const A = a.vehicle, B = b.vehicle;
  const dx = b.x + cb * B.centerOffset - a.x - ca * A.centerOffset;
  const dy = b.y + sb * B.centerOffset - a.y - sa * A.centerOffset;
  let depth = Infinity;
  for (let k = 0; k < 4; k++) {
    const c = k < 2 ? ca : cb, s = k < 2 ? sa : sb;
    const x = k % 2 ? -s : c, y = k % 2 ? c : s;
    const distance = dx * x + dy * y;
    const inside = extent(A, ca, sa, x, y) + extent(B, cb, sb, x, y) - Math.abs(distance);
    if (inside <= 0) return 0;
    if (inside < depth) {
      const sign = distance < 0 ? -1 : 1;
      depth = inside; hit.nx = x * sign; hit.ny = y * sign;
    }
  }
  hit.depth = depth;
  // Punto de contacto: centro de la zona común a lo largo del borde. Varía sin saltos.
  const { nx, ny } = hit, tx = -ny, ty = nx;
  const ax = a.x + ca * A.centerOffset, ay = a.y + sa * A.centerOffset;
  const ea = extent(A, ca, sa, tx, ty), eb = extent(B, cb, sb, tx, ty), along = dx * tx + dy * ty;
  const middle = (Math.max(-ea, along - eb) + Math.min(ea, along + eb)) / 2;
  const out = extent(A, ca, sa, nx, ny) - depth / 2;
  hit.px = ax + nx * out + tx * middle;
  hit.py = ay + ny * out + ty * middle;
  return depth;
}

function push(car, jx, jy, rx, ry) {
  const { mass, yawInertia } = car.vehicle;
  car.vx += jx / mass;
  car.vy += jy / mass;
  car.yawRate += clamp((rx * jy - ry * jx) * (C.yawFactor / yawInertia), -C.maxYawKick, C.maxYawKick);
}

/** Impulso entre dos coches en `hit`. Devuelve la velocidad de choque (m/s), 0 si ya se separan. */
function bounce(a, b) {
  const { nx, ny } = hit;
  const rax = hit.px - a.x, ray = hit.py - a.y, rbx = hit.px - b.x, rby = hit.py - b.y;
  const vx = b.vx - b.yawRate * rby - a.vx + a.yawRate * ray;
  const vy = b.vy + b.yawRate * rbx - a.vy - a.yawRate * rax;
  const closing = -(vx * nx + vy * ny);
  if (closing <= 0) return 0;
  const la = rax * ny - ray * nx, lb = rbx * ny - rby * nx;
  const A = a.vehicle, B = b.vehicle;
  const mass = 1 / (1 / A.mass + 1 / B.mass + C.yawFactor * ((la * la) / A.yawInertia + (lb * lb) / B.yawInertia));
  const j = (1 + (closing > 1 ? C.restitution : 0)) * closing * mass; // los roces no rebotan
  const slide = -vx * ny + vy * nx;
  const f = clamp(-slide * mass, -C.friction * j, C.friction * j);
  const jx = nx * j - ny * f, jy = ny * j + nx * f;
  push(a, -jx, -jy, rax, ray);
  push(b, jx, jy, rbx, rby);
  return closing;
}

/** Mantiene el coche entre los muros. Devuelve la velocidad con que los golpea. */
export function resolveWall(car) {
  const t = car.track, V = car.vehicle;
  if (Math.abs(car.offset) < t.halfTotal - C.wallMargin - reach(V)) return 0; // lo normal: ni se acerca
  const i = car.index, dx = t.dirX[i], dy = t.dirY[i];
  const cos = Math.cos(car.heading), sin = Math.sin(car.heading);
  const cx = car.x + cos * V.centerOffset, cy = car.y + sin * V.centerOffset;
  const lateral = dx * (cy - t.py[i]) - dy * (cx - t.px[i]), side = lateral < 0 ? -1 : 1;
  // Normal del muro, hacia fuera de la pista.
  const nx = -dy * side, ny = dx * side;
  const depth = Math.abs(lateral) + extent(V, cos, sin, nx, ny) - (t.halfTotal - C.wallMargin);
  if (depth <= 0) return 0;
  car.x -= nx * depth;
  car.y -= ny * depth;
  // Golpea la esquina más salida; de costado, el centro del lateral.
  const f = cos * nx + sin * ny, l = cos * ny - sin * nx;
  const ex = V.halfLength * clamp(f * 6, -1, 1), ey = V.halfWidth * clamp(l * 6, -1, 1);
  const rx = cos * (ex + V.centerOffset) - sin * ey, ry = sin * (ex + V.centerOffset) + cos * ey;
  const vx = car.vx - car.yawRate * ry, vy = car.vy + car.yawRate * rx;
  const closing = vx * nx + vy * ny;
  if (closing <= 0) return 0;
  const arm = rx * ny - ry * nx, mass = 1 / (1 / V.mass + (arm * arm * C.yawFactor) / V.yawInertia);
  const j = (1 + (closing > 1 ? C.wallRestitution : 0)) * closing * mass;
  const slide = -vx * ny + vy * nx, limit = C.wallFriction * j;
  const g = clamp(-slide * mass, -limit, limit);
  push(car, -nx * j - ny * g, -ny * j + nx * g, rx, ry);
  return closing;
}

/** Para un coche solo: si toca el muro lo devuelve a la pista. Devuelve la velocidad del golpe, o 0. */
export function keepInside(car) {
  const speed = resolveWall(car);
  if (speed > 0) car.relocate();
  return speed;
}

/**
 * Resuelve todos los contactos de un tick: primero choques y muros a la vez, en varias pasadas, para
 * que un coche atrapado entre otro y el muro no acabe dentro de ninguno.
 * @param solid 1 si el coche choca (0 = recién recolocado, aún transparente)
 * @param onHit (a, b, velocidad) una vez por pareja y tick; b = -1 si es el muro
 */
export function resolveContacts(cars, solid, onHit) {
  const n = cars.length, near = 2 * reach(cars[0].vehicle), near2 = near * near;
  let touched = 0; // máscara de coches movidos
  for (let pass = 0; pass < PASSES; pass++) {
    let any = false;
    for (let a = 0; a < n - 1; a++) {
      if (!solid[a]) continue;
      for (let b = a + 1; b < n; b++) {
        if (!solid[b]) continue;
        const A = cars[a], B = cars[b], dx = B.x - A.x, dy = B.y - A.y;
        if (dx * dx + dy * dy > near2 || !overlap(A, B)) continue;
        any = true;
        touched |= (1 << a) | (1 << b);
        const half = hit.depth / 2, { nx, ny } = hit;
        const closing = bounce(A, B);
        A.x -= nx * half; A.y -= ny * half;
        B.x += nx * half; B.y += ny * half;
        if (pass === 0) onHit(a, b, closing);
      }
    }
    for (let a = 0; a < n; a++) {
      const speed = resolveWall(cars[a]);
      if (speed > 0) { any = true; touched |= 1 << a; if (pass === 0) onHit(a, -1, speed); }
    }
    if (!any) break;
  }
  for (let a = 0; a < n; a++) if (touched & (1 << a)) cars[a].relocate();
}
