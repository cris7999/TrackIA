import { createPose } from '../sim/recording.js';

export const createCarPose = () => ({ ...createPose(), heave: 0 });

/** Lee del coche todo lo que hace falta para dibujarlo. */
export function readPose(car, pose) {
  pose.x = car.x; pose.y = car.y; pose.h = car.h;
  pose.heading = car.heading;
  pose.pitch = car.surfacePitch;
  pose.roll = car.surfaceRoll;
  pose.heave = car.heave;
  pose.bodyPitch = car.relativePitch;
  pose.bodyRoll = car.relativeRoll;
}

/** Fracción de ruedas sobre un piano o el arcén. */
export function roughness(car) {
  let wheels = 0;
  for (let w = 0; w < 4; w++) if (car.bump[w] !== 0) wheels++;
  return wheels / 4;
}

export function mixPose(a, b, t, out) {
  for (const key in out) out[key] = a[key] + (b[key] - a[key]) * t;
}
