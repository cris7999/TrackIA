import { PHYSICS as P } from './config.js';

/**
 * Curva de agarre de un neumático. `slip` = deslizamiento / deslizamiento óptimo.
 * Crece casi lineal, llega a 1 en slip = 1 y cae con suavidad hasta `slideGrip`: el límite
 * se nota antes de perder el coche, y perderlo no es definitivo.
 */
export function tireCurve(slip) {
  const s = slip < 0 ? -slip : slip;
  const curve = (2 * s) / (1 + s * s);
  const force = s <= 1 ? curve : P.slideGrip + (1 - P.slideGrip) * curve;
  return slip < 0 ? -force : force;
}

/**
 * Agarre que conserva una rueda bloqueada o que patina. `spin` = exceso de par sobre el que
 * aguanta (el signo indica si patina o bloquea). La mejor frenada es la que roza el límite.
 */
export function lockedGrip(spin) {
  const excess = (spin < 0 ? -spin : spin) / P.lockRange;
  return 1 - P.lockLoss * (excess < 1 ? excess : 1);
}

/** Coeficiente medio de los cuatro neumáticos en una curva al límite, con el peso ya transferido. */
export const CORNERING_GRIP = P.grip * (1 - 0.32 * P.loadSensitivity);

/** Fricción disponible (N) para una carga dada; las ruedas muy cargadas rinden algo menos. */
export function frictionLimit(load, staticLoad) {
  const factor = 1 - P.loadSensitivity * (load / staticLoad - 1);
  return P.grip * load * (factor < 0.6 ? 0.6 : factor);
}
