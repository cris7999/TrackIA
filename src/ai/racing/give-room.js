import { CONTACT } from '../../sim/config.js';
import { lateralSpeed } from '../../sim/grand-prix.js';

/**
 * Dejar espacio. Quien ya tiene un coche al lado, o a punto de asomar por otro carril, no puede
 * cerrarse sobre él. Aquí se decide quién tiene ese derecho y cuánto se le puede acercar uno. Lo usan
 * los sensores, el piloto (que lo cumple siempre, diga lo que diga su red) y el árbitro que lo entrena.
 */
export const ROOM = Object.freeze({
  margin: 1.6, //     m de aire entre costados que se respetan
  noseReach: 7, //    m entre el morro de quien ataca y la zaga: desde aquí el carril ya es suyo
  noseTime: 1.2, //   s de antelación: se suma lo que va a recortar en este tiempo
  noseMax: 22, //     m como mucho entre morro y zaga
  tailTime: 0.5, //   s de antelación para no meterse en la zaga de quien va delante
  rejoin: 2.5, //     m que hay que sacar a quien se acaba de pasar antes de volver a su línea
  lane: 1.2, //       m a un lado para contar como otro carril; menos es ir justo detrás
  brake: 3, //        m/s² con que cuenta para frenar su propio movimiento lateral; menos = más prudente
  yield: 25, //       m/s que aparta su trazada por cada m/s de más: así no insiste en volver a ella
  gain: 0.4, //       volante por cada m/s de más hacia el otro
  maxSteer: 1, //     volante que puede corregir como mucho
  lift: 0.35, //      gas que suelta por cada m/s que el volante no logra evitar
  hold: 0.89, //      fracción del ritmo de referencia que permite no abrirse con alguien por fuera
  beside: 5, //       m de aire a partir de los que ya no hace falta contenerse en la curva
  follow: 9, //       m/s² de frenada necesaria para no alcanzar a quien va delante a partir de la que frena
});

const CAR_LENGTH = CONTACT.halfLength * 2, CAR_WIDTH = CONTACT.halfWidth * 2;
const ANTICIPATION = 0.2; // s: el coche tarda en responder, se actúa sobre lo que hará

/**
 * Derecho de `j` sobre el carril que ocupa, frente a `me`: 0 = ninguno, 1 = van en paralelo. Entre
 * medias, viene por detrás en otro carril y va a asomar: crece según se acerca.
 */
export function claim(race, me, j) {
  const gap = race.gap(me, j), a = race.cars[me], b = race.cars[j];
  if (Math.abs(gap) < CAR_LENGTH + 0.3) return 1;
  if (Math.abs(b.offset - a.offset) < ROOM.lane) return 0;
  // Vale en los dos sentidos: ni cerrarse sobre quien llega ni meterse en la zaga de quien va delante.
  const distance = Math.abs(gap) - CAR_LENGTH, closing = (b.forwardSpeed - a.forwardSpeed) * (gap > 0 ? -1 : 1);
  let reach = ROOM.rejoin;
  if (closing > 0) reach = gap < 0 ? Math.min(ROOM.noseReach + closing * ROOM.noseTime, ROOM.noseMax) : ROOM.rejoin + closing * ROOM.tailTime;
  return distance < reach ? 1 - (0.7 * distance) / reach : 0;
}

/** Metros por segundo de más con que `me` va hacia `j`, que tiene derecho a su sitio (≤ 0 = correcto). */
export function intrusion(race, me, j, right, anticipation = 0) {
  const a = race.cars[me], b = race.cars[j], across = b.offset - a.offset, side = across > 0 ? 1 : -1;
  const other = side * lateralSpeed(b);
  const room = Math.abs(across) - CAR_WIDTH - ROOM.margin + Math.min(other, 0) * 0.3;
  // Lo más deprisa que puede acercarse y aún pararse a la distancia de respeto
  let allowed = (room > 0 ? Math.sqrt(2 * ROOM.brake * room) : room) + Math.max(other, 0);
  // Solo hay que apartarse de quien ya está al lado, y si queda pista para hacerlo.
  const free = race.track.halfRoad + side * a.offset - CONTACT.halfWidth;
  if (right < 1 || free < 0.5) allowed = Math.max(allowed, 0);
  const swing = anticipation * a.forwardSpeed * (a.yawRate - a.forwardSpeed * race.track.curvature[a.index]);
  return side * (lateralSpeed(a) + swing) - allowed;
}

/** Frena si, de seguir así, va a alcanzar al coche que tiene delante en su misma línea. */
function follow(race, me, j, controls) {
  const distance = race.gap(me, j) - CAR_LENGTH, a = race.cars[me], b = race.cars[j];
  if (distance < -1 || distance > 40 || Math.abs(b.offset - a.offset) > CAR_WIDTH + 0.2) return;
  const closing = a.forwardSpeed - b.forwardSpeed;
  if (closing <= 0) return;
  const needed = (closing * closing) / (2 * Math.max(distance - 0.8, 0.4));
  if (needed < ROOM.follow) return;
  controls.throttle = 0;
  controls.brake = Math.max(controls.brake, Math.min(needed / 30, 0.9));
}

/**
 * Por dentro de una curva y con alguien por fuera hay que ir a una velocidad que permita mantener la
 * línea. Si no, el coche se abre hasta el otro y no hay volante que lo evite.
 */
function holdLine(race, me, j, controls, pace) {
  const { track } = race, a = race.cars[me], across = race.cars[j].offset - a.offset;
  if (Math.abs(across) - CAR_WIDTH > ROOM.beside) return;
  const at = (a.index + Math.round((a.forwardSpeed * 0.25) / track.spacing)) % track.count, turn = track.curvature[at];
  if (Math.abs(turn) < 0.004 || turn * across > 0) return; // recta, o el otro va por dentro
  const extra = a.forwardSpeed - pace[at] * ROOM.hold * Math.sqrt(Math.max(1 - turn * a.offset, 0.3));
  if (extra <= 0) return;
  controls.throttle *= Math.max(1 - extra * 0.4, 0);
  if (extra > 1) controls.brake = Math.max(controls.brake, Math.min((extra - 1) * 0.12, 0.7));
}

/**
 * Corrige los mandos para que `me` no invada el sitio de nadie. Devuelve los m/s de más que llevaba,
 * con signo (positivo = hay que ir más a la izquierda).
 * @param pace velocidad de referencia en cada punto de la pista (ver `Driver`)
 */
export function giveRoom(race, me, controls, pace) {
  let left = 0, right = 0; // m/s de más hacia cada lado
  for (let j = 0; j < race.size; j++) {
    if (j === me || !race.solid[j]) continue;
    follow(race, me, j, controls);
    const priority = claim(race, me, j);
    if (priority === 0) continue;
    holdLine(race, me, j, controls, pace);
    const excess = intrusion(race, me, j, priority, ANTICIPATION) * priority;
    if (excess <= 0) continue;
    if (race.cars[j].offset > race.cars[me].offset) left = Math.max(left, excess);
    else right = Math.max(right, excess);
  }
  if (left === 0 && right === 0) return 0;
  const turn = Math.min(Math.max((right - left) * ROOM.gain, -ROOM.maxSteer), ROOM.maxSteer);
  controls.steer = Math.min(Math.max(controls.steer + turn, -1), 1);
  // Entre dos coches, o si se va demasiado deprisa hacia el otro, además hay que aflojar.
  const rest = Math.max(Math.min(left, right), Math.max(left, right) - 1.5);
  if (rest > 0) controls.throttle *= Math.max(1 - rest * ROOM.lift, 0);
  return right - left;
}
