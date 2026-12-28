import { SLIPSTREAM } from '../../sim/config.js';

/**
 * Aprovechar el rebufo. En recta y con alguien delante, el piloto lleva su trazada a la estela, gana
 * velocidad y, cuando ya va a alcanzarlo, sale por el lado que tiene más pista. Es una propuesta de línea: la red
 * de tráfico puede corregirla y `giveRoom` manda siempre por encima.
 */
export const TOW = Object.freeze({
  straight: 0.003, //  1/m: curvatura a partir de la que ya no es recta
  minAhead: 2.5, //    s de recta por delante para que compense ir a por la estela
  passAhead: 0.7, //   s de recta que tienen que quedar para salir a adelantar
  reach: 3, //         m a un lado hasta los que va a buscar la estela
  passTime: 2.5, //    s antes de alcanzarlo en que sale de detrás
  passGap: 12, //      m a la zaga con los que sale aunque se acerque despacio
  air: 1.8, //         m de aire entre costados al pasar
  step: 0.35, //       m que se mueve la línea por decisión (7 m/s)
});

/** Metros de recta que quedan desde cada punto del circuito. */
export function straightAhead(track) {
  const { count, curvature, spacing } = track, left = new Float32Array(count);
  let run = 0;
  for (let k = 2 * count - 1; k >= 0; k--) {
    run = Math.abs(curvature[k % count]) > TOW.straight ? 0 : Math.min(run + spacing, track.length);
    left[k % count] = run;
  }
  return left;
}

/** Metros a la izquierda (o a la derecha, negativos) que conviene mover la línea por el rebufo. */
export function towShift(race, me, straight) {
  const { cars, size, carLength, carWidth, track } = race, car = cars[me], speed = car.forwardSpeed;
  const left = straight[car.index];
  if (speed < SLIPSTREAM.fullSpeed || left < speed * TOW.passAhead) return 0;
  let ahead = -1, distance = SLIPSTREAM.length;
  for (let j = 0; j < size; j++) {
    if (j === me) continue;
    const d = race.gap(me, j) - carLength;
    if (d < -carLength * 2 || d > distance) continue;
    if (d < 0.5) return 0; // alguien al lado: manda `giveRoom`
    if (!race.solid[j] || Math.abs(cars[j].offset - car.offset) > TOW.reach) continue;
    ahead = j;
    distance = d;
  }
  if (ahead < 0) return 0;
  const other = cars[ahead], across = other.offset - car.offset, closing = speed - other.forwardSpeed;
  if (closing > 0.5 && distance < Math.max(closing * TOW.passTime, TOW.passGap)) {
    // Fuera: por donde ya asoma si cabe; si no, por el lado con más pista.
    const need = carWidth + TOW.air, room = track.halfRoad - carWidth / 2;
    const fitsLeft = other.offset + need < room, fitsRight = other.offset - need > -room;
    const side = across < -0.6 && fitsLeft ? 1 : across > 0.6 && fitsRight ? -1 : other.offset > 0 ? -1 : 1;
    return across + side * need;
  }
  return left > speed * TOW.minAhead ? across : 0;
}
