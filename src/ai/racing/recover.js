import { wrapAngle } from '../../sim/track.js';

const SLOW = 7, CROSSED = 0.35; // m/s y rad: más despacio y más atravesado que esto no se va corriendo
const REJOIN = 18; //              m/s: fuera de la pista la maniobra sigue hasta esta velocidad
const CAREFUL = 20; //             m/s: por debajo se dosifica el gas si el coche se cruza
const NOSE = 3, CLEAR = 8; //       m al muro: con menos se da marcha atrás, y se sigue hasta tener los otros

/**
 * Salir de un atasco. Tras un golpe el coche puede quedar casi parado en el arcén o de morro contra el
 * muro, algo que las redes casi no ven al entrenar: algunas se quedan ahí sin dar gas. Marcha atrás hasta
 * tener sitio y luego adelante, volviendo a la pista en diagonal.
 * @returns si ha tomado los mandos
 */
export function recover(car, controls) {
  const speed = Math.abs(car.forwardSpeed);
  if (speed > REJOIN) return false;
  const { track } = car, crossed = wrapAngle(car.heading - track.heading[car.index]); // positivo = morro a la izquierda
  const outside = Math.abs(car.offset) > track.halfRoad - 1;
  if (!outside && (speed > SLOW || Math.abs(crossed) < CROSSED)) return false;
  const facingWall = crossed * car.offset > 0 && Math.abs(crossed) > CROSSED && Math.abs(crossed) < 2.6
    && track.halfTotal - Math.abs(car.offset) < (car.forwardSpeed < -0.3 ? CLEAR : NOSE + 0.5);
  const heading = outside ? -Math.sign(car.offset) * 0.3 : 0; // hacia dónde apuntar respecto a la pista
  const steer = Math.min(Math.max((heading - crossed) * 2.5 - car.yawRate * 0.4, -1), 1);
  controls.throttle = facingWall ? 0 : 0.7;
  controls.brake = facingWall ? 1 : 0; //         parado, el freno es la marcha atrás
  controls.steer = facingWall || car.forwardSpeed < -0.5 ? -steer : steer; // mientras retrocede, el volante actúa al revés
  return true;
}

/** Despacio, un tracción trasera se cruza con el gas a fondo: se afloja según cuánto derrape. */
export function easeOff(car, controls) {
  const speed = car.forwardSpeed;
  if (speed > CAREFUL || speed < 0) return;
  const slide = Math.atan2(Math.abs(car.sideSpeed), Math.max(speed, 3));
  controls.throttle = Math.min(controls.throttle, Math.max(1 - 3 * Math.max(slide - 0.1, 0), 0.2));
}
