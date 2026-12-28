/**
 * Paso de coordenadas de simulación (x, y, altura h, giro antihorario) a Three.js
 * (X = x, Y = altura, Z = -y). Es el único punto donde se mezclan ambos sistemas.
 */

/** Coloca el coche apoyado en la pista: es la referencia de las ruedas. */
export function applyPose(object, pose) {
  object.position.set(pose.x, pose.h, -pose.y);
  object.rotation.set(pose.roll, pose.heading, pose.pitch, 'YZX');
}

/** Inclina la carrocería respecto a las ruedas. */
export function applyBodyTilt(object, pose) {
  object.rotation.set(pose.bodyRoll, 0, pose.bodyPitch);
}
