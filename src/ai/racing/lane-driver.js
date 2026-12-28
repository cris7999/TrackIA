import { CONTACT, PHYSICS } from '../../sim/config.js';
import { CORNERING_GRIP } from '../../sim/tire.js';
import { TOP_SPEED } from '../driver.js';
import { lateralSpeed } from '../../sim/grand-prix.js';

const CAR_LENGTH = CONTACT.halfLength * 2, CAR_WIDTH = CONTACT.halfWidth * 2;
const REACTION = 0.15; // s de adelanto con que lee la curva
const BRAKING = 14; //   m/s² con los que cuenta para no alcanzar a quien tiene delante

/**
 * Piloto sin red que imita a un jugador que adelanta: mantiene su carril, a una distancia fija del eje,
 * y solo frena si tiene a alguien delante en ese mismo carril. No se aparta de nadie. Sirve para
 * enseñar a los demás a dejarse adelantar sin golpes, y para medirlo.
 * @param pace velocidad orientativa en cada punto (ver `Driver`)
 * @param push fracción de ese ritmo a la que rueda en las curvas
 */
export function driveLane(race, me, controls, pace, lane, push) {
  const { track } = race, car = race.cars[me], v = Math.max(car.forwardSpeed, 5);
  const drift = lateralSpeed(car);
  const ahead = (car.index + Math.round((v * REACTION) / track.spacing)) % track.count;
  // Volante: el giro de la pista más lo que haga falta para volver al carril sin brusquedades
  const wantedDrift = Math.min(Math.max((lane - car.offset) * 1.4, -5), 5);
  const curve = track.curvature[ahead] / (1 - track.curvature[ahead] * car.offset);
  const yaw = curve * v + ((wantedDrift - drift) * 3.2) / v;
  const grip = (CORNERING_GRIP * (PHYSICS.gravity + PHYSICS.downforce * v * v)) / v; // giro máximo a esa velocidad
  controls.steer = Math.min(Math.max(yaw / grip + (yaw - car.yawRate) * 0.8, -1), 1);
  // Velocidad: por dentro la curva es más cerrada y por fuera más abierta
  const radius = Math.sqrt(Math.max(1 - track.curvature[ahead] * lane, 0.3));
  // `push` solo cuenta donde manda la curva: en recta va a fondo
  const open = Math.min(Math.max((pace[ahead] / TOP_SPEED - 0.94) / 0.06, 0), 1);
  let target = pace[ahead] * (push + (1.05 - push) * open) * Math.min(radius, 1.08);
  for (let j = 0; j < race.size; j++) {
    if (j === me) continue;
    const gap = race.gap(me, j) - CAR_LENGTH, other = race.cars[j];
    if (gap < -1 || gap > 60 || Math.abs(other.offset - car.offset) > CAR_WIDTH + 0.4) continue;
    target = Math.min(target, Math.max(other.forwardSpeed, 0) + Math.sqrt(2 * BRAKING * Math.max(gap - 1.5, 0)) - (gap < 1.5 ? 2 : 0));
  }
  const extra = target - car.forwardSpeed;
  controls.throttle = extra > 0 ? Math.min(0.3 + extra * 0.4, 1) : 0;
  controls.brake = extra < -0.5 ? Math.min(-extra * 0.12, 0.85) : 0;
}
