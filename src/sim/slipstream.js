import { DT, SLIPSTREAM } from './config.js';

const { length, halfWidth, spread, drag, dirtyLength, buildTime, slowSpeed, fullSpeed } = SLIPSTREAM;
const BUILD = Math.min(DT / buildTime, 1);

/**
 * Fuerza de la estela de 0 a 1 en un punto: `behind` m por detrás de la zaga del coche que la deja y
 * `aside` m a un lado. Es un cono: se ensancha con la distancia y se debilita hacia el final y hacia los bordes.
 */
export function wakeAt(behind, aside, reach = length) {
  if (behind > reach) return 0;
  const distance = behind > 0 ? behind : 0, off = aside / (halfWidth + spread * distance);
  return off < 1 && off > -1 ? (1 - distance / reach) * (1 - off * off) : 0;
}

/**
 * Rebufo de todos los coches de una carrera. Quien rueda detrás de otro ahorra resistencia del aire
 * (`car.draft`) y, si su ficha tiene `dirtyAir`, muy pegado pierde carga aerodinámica (`car.downforceLoss`).
 * Entra y sale poco a poco: no hay un escalón al cruzar el borde. Las posiciones se miden sobre la pista, así
 * que la estela sigue la curva. Llamar una vez por tick, antes de mover los coches.
 */
export function updateSlipstream(race) {
  const { cars, size, carLength } = race;
  for (let a = 0; a < size; a++) {
    const car = cars[a];
    let wake = 0, dirt = 0;
    if (car.forwardSpeed > slowSpeed) {
      for (let b = 0; b < size; b++) {
        if (b === a) continue;
        const behind = race.gap(a, b) - carLength;
        if (behind < -1 || behind > length) continue;
        const other = cars[b], moving = strengthAt(Math.min(other.forwardSpeed, car.forwardSpeed));
        if (moving === 0) continue; // un coche parado no deja estela
        const aside = other.offset - car.offset;
        wake = Math.max(wake, wakeAt(behind, aside) * moving);
        dirt = Math.max(dirt, wakeAt(behind, aside, dirtyLength) * moving);
      }
    }
    car.wake += (wake - car.wake) * BUILD;
    if (car.wake < 1e-4) car.wake = 0;
    car.draft = car.wake * drag;
    car.downforceLoss += (dirt * car.vehicle.dirtyAir - car.downforceLoss) * BUILD;
    if (car.downforceLoss < 1e-5) car.downforceLoss = 0;
  }
}

const strengthAt = (speed) => (speed >= fullSpeed ? 1 : speed <= slowSpeed ? 0 : (speed - slowSpeed) / (fullSpeed - slowSpeed));
