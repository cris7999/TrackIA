import { wrapAngle } from '../../sim/track.js';

const SLOW = 7, CROSSED = 0.35; // m/s y rad: más despacio y más atravesado que esto no se va corriendo
const NOSE = 3, CLEAR = 6; //       m al muro: con menos se da marcha atrás, y se sigue hasta tener los otros

/**
 * Salir de un atasco. Tras un golpe el coche puede quedar casi parado en el arcén o de morro contra el
 * muro, algo que las redes casi no ven al entrenar: algunas se quedan ahí sin dar gas. Marcha atrás hasta
 * tener sitio y luego adelante, volviendo a la pista en diagonal.
 * @returns si ha tomado los mandos
 */
export function recover(car, controls) {
  if (Math.abs(car.forwardSpeed) > SLOW) return false;
  const { track } = car, crossed = wrapAngle(car.heading - track.heading[car.index]); // positivo = morro a la izquierda
  const outside = Math.abs(car.offset) > track.halfRoad - 1;
  if (Math.abs(crossed) < CROSSED && !outside) return false;
  const facingWall = crossed * car.offset > 0 && Math.abs(crossed) > CROSSED && Math.abs(crossed) < 2.6
    && track.halfTotal - Math.abs(car.offset) < (car.forwardSpeed < -0.3 ? CLEAR : NOSE + 0.5);
  const heading = outside ? -Math.sign(car.offset) * 0.3 : 0; // hacia dónde apuntar respecto a la pista
  const steer = Math.min(Math.max((heading - crossed) * 2.5, -1), 1);
  controls.throttle = facingWall ? 0 : 0.7;
  controls.brake = facingWall ? 1 : 0; //         parado, el freno es la marcha atrás
  controls.steer = facingWall ? -steer : steer; // hacia atrás, el volante actúa al revés
  return true;
}
