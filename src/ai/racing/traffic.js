import { claim } from './give-room.js';

/** Centros a menos de esta distancia (m a lo largo) = coches en paralelo, sin sitio para cruzarse. */
export const parallelRange = (race) => race.carLength + 0.7;
const AHEAD_RANGE = 60, BEHIND_RANGE = 40, SIDE_RANGE = 8;
export const TRAFFIC_INPUTS = 18;

/**
 * Cómo se ve la misma escena en un espejo: de qué entrada sale cada una y con qué signo. Los lados
 * (1, 5, 7) cambian de signo; los ángulos muertos, la pista libre y los derechos de paso se intercambian.
 */
export const MIRROR_FROM = [0, 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 9, 10, 14, 13, 15, 17, 16];
export const MIRROR_SIGN = [1, -1, 1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/**
 * Radar de tráfico: qué hay delante, detrás y en los ángulos muertos, y cuánta pista queda libre a
 * cada lado. Escribe `TRAFFIC_INPUTS` valores en `input` desde `at` y devuelve cuánto debe pesar el
 * tráfico en la decisión: 0 con aire limpio, 1 con alguien cerca.
 */
export function senseTraffic(race, me, input, at) {
  const parallel = parallelRange(race), { carWidth } = race, halfWidth = carWidth / 2;
  const { cars, size, track } = race, car = cars[me], half = track.halfRoad;
  let ahead = -1, aheadGap = AHEAD_RANGE, second = -1, secondGap = AHEAD_RANGE, behind = -1, behindGap = BEHIND_RANGE;
  let claimLeft = 0, claimRight = 0;
  let left = SIDE_RANGE, leftAt = 0, right = SIDE_RANGE, rightAt = 0;
  for (let j = 0; j < size; j++) {
    if (j === me) continue;
    const gap = race.gap(me, j);
    if (gap < parallel && gap > -AHEAD_RANGE) {
      const priority = claim(race, me, j);
      if (cars[j].offset > car.offset) claimLeft = Math.max(claimLeft, priority);
      else claimRight = Math.max(claimRight, priority);
    }
    if (gap >= parallel) {
      if (gap < aheadGap) { second = ahead; secondGap = aheadGap; ahead = j; aheadGap = gap; }
      else if (gap < secondGap) { second = j; secondGap = gap; }
    } else if (gap <= -parallel) {
      if (-gap < behindGap) { behind = j; behindGap = -gap; }
    } else {
      const across = cars[j].offset - car.offset, room = Math.max(Math.abs(across) - carWidth, 0);
      if (across > 0) { if (room < left) { left = room; leftAt = gap; } }
      else if (room < right) { right = room; rightAt = gap; }
    }
  }
  let near = 0, urgency = 0;
  // Delante: cercanía, a qué lado queda, a qué ritmo se le alcanza
  let close = ahead < 0 ? 0 : 1 - (aheadGap - parallel) / (AHEAD_RANGE - parallel);
  if (ahead >= 0) {
    const other = cars[ahead], across = other.offset - car.offset, closing = car.forwardSpeed - other.forwardSpeed;
    input[at] = close; input[at + 1] = clamp(across / 5, -2, 2); input[at + 2] = clamp(closing / 12, -2, 2);
    // Frenada necesaria para no alcanzarlo, si está en la misma línea
    if (closing > 0) {
      const inLine = clamp((carWidth + 1 - Math.abs(across)) / 1.5, 0, 1);
      urgency = inLine * Math.min((closing * closing) / (2 * Math.max(aheadGap - parallel, 0.5)) / (0.8 * car.vehicle.brakeAccel), 1.5);
    }
  } else input[at] = input[at + 1] = input[at + 2] = 0;
  input[at + 3] = urgency;
  near = close;
  // El siguiente: sirve para no salir a adelantar hacia otro coche
  close = second < 0 ? 0 : 1 - (secondGap - parallel) / (AHEAD_RANGE - parallel);
  input[at + 4] = close;
  input[at + 5] = second < 0 ? 0 : clamp((cars[second].offset - car.offset) / 5, -2, 2);
  // Detrás: quién ataca y por qué lado
  close = behind < 0 ? 0 : 1 - (behindGap - parallel) / (BEHIND_RANGE - parallel);
  input[at + 6] = close;
  input[at + 7] = behind < 0 ? 0 : clamp((cars[behind].offset - car.offset) / 5, -2, 2);
  input[at + 8] = behind < 0 ? 0 : clamp((cars[behind].forwardSpeed - car.forwardSpeed) / 12, -2, 2);
  if (close > near) near = close;
  // Ángulos muertos: quién va en paralelo y si asoma por delante o por detrás
  const beside = 1 - Math.min(left, right) / SIDE_RANGE;
  input[at + 9] = 1 - left / SIDE_RANGE; input[at + 10] = leftAt / parallel;
  input[at + 11] = 1 - right / SIDE_RANGE; input[at + 12] = rightAt / parallel;
  if (beside > 0) near = 1;
  // Pista libre hasta el borde o hasta el coche de al lado
  input[at + 13] = clamp(Math.min(half - car.offset - halfWidth, left) / half, 0, 2);
  input[at + 14] = clamp(Math.min(half + car.offset - halfWidth, right) / half, 0, 2);
  input[at + 15] = car.wake;
  // Carriles que ya son de otro, aunque solo asome el morro o esté a punto
  input[at + 16] = claimLeft; input[at + 17] = claimRight;
  return Math.min(near * 4, 1);
}
