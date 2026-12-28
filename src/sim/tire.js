/**
 * Curva de agarre de un neumático. `slip` = deslizamiento / deslizamiento óptimo.
 * Crece casi lineal, llega a 1 en slip = 1 y cae con suavidad hasta `slideGrip`: el límite
 * se nota antes de perder el coche, y perderlo no es definitivo.
 */
export function tireCurve(slip, slideGrip) {
  const s = slip < 0 ? -slip : slip;
  const curve = (2 * s) / (1 + s * s);
  const force = s <= 1 ? curve : slideGrip + (1 - slideGrip) * curve;
  return slip < 0 ? -force : force;
}

/**
 * Agarre que conserva una rueda bloqueada o que patina. `spin` = exceso de par sobre el que
 * aguanta (el signo indica si patina o bloquea). La mejor frenada es la que roza el límite.
 */
export function lockedGrip(spin, vehicle) {
  const excess = (spin < 0 ? -spin : spin) / vehicle.lockRange;
  return 1 - vehicle.lockLoss * (excess < 1 ? excess : 1);
}

/** Fricción disponible (N) para una carga dada; las ruedas muy cargadas rinden algo menos. */
export function frictionLimit(load, vehicle) {
  const factor = 1 - vehicle.loadSensitivity * (load / vehicle.meanLoad - 1);
  return vehicle.grip * load * (factor < 0.6 ? 0.6 : factor);
}
