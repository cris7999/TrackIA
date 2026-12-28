import { RECORD_EVERY, TICK_RATE } from './config.js';

/**
 * Campos por muestra: x, y, altura de la pista, rumbo, pendiente y peralte bajo el coche, y cabeceo y
 * balanceo de la carrocería respecto a las ruedas (para que los fantasmas también se muevan).
 */
export const STRIDE = 8;
export const RECORD_HZ = TICK_RATE / RECORD_EVERY;

/** Escribe la pose del coche en `buffer` y devuelve el siguiente desplazamiento libre. */
export function writePose(car, buffer, at) {
  buffer[at] = car.x;
  buffer[at + 1] = car.y;
  buffer[at + 2] = car.h;
  buffer[at + 3] = car.heading;
  buffer[at + 4] = car.surfacePitch;
  buffer[at + 5] = car.surfaceRoll;
  buffer[at + 6] = car.relativePitch;
  buffer[at + 7] = car.relativeRoll;
  return at + STRIDE;
}

/** Grabadora de vueltas del jugador. Crece por duplicación, no por muestra. */
export class Recorder {
  constructor() {
    this.buffer = new Float32Array(RECORD_HZ * 90 * STRIDE);
    this.reset();
  }

  reset() {
    this.used = 0;
    this.tick = 0;
  }

  /** Llamar una vez al inicio (tick 0) y después de cada tick. */
  capture(car) {
    if (this.tick++ % RECORD_EVERY === 0) this.#push(car);
  }

  #push(car) {
    if (this.used + STRIDE > this.buffer.length) {
      const bigger = new Float32Array(this.buffer.length * 2);
      bigger.set(this.buffer);
      this.buffer = bigger;
    }
    this.used = writePose(car, this.buffer, this.used);
  }

  /** Copia compacta; añade la pose final para no perder la última fracción. */
  finish(car) {
    this.#push(car);
    return this.buffer.slice(0, this.used);
  }
}

/** Interpola la pose en `time` segundos. Devuelve false si la grabación ya ha terminado. */
export function samplePose(data, start, samples, time, out) {
  const k = Math.max(time * RECORD_HZ, 0);
  const last = samples - 1;
  const i = Math.min(k | 0, Math.max(last - 1, 0));
  const f = Math.min(k - i, 1);
  const a = start + i * STRIDE, b = start + Math.min(i + 1, last) * STRIDE;
  out.x = data[a] + (data[b] - data[a]) * f;
  out.y = data[a + 1] + (data[b + 1] - data[a + 1]) * f;
  out.h = data[a + 2] + (data[b + 2] - data[a + 2]) * f;
  out.heading = data[a + 3] + (data[b + 3] - data[a + 3]) * f;
  out.pitch = data[a + 4] + (data[b + 4] - data[a + 4]) * f;
  out.roll = data[a + 5] + (data[b + 5] - data[a + 5]) * f;
  out.bodyPitch = data[a + 6] + (data[b + 6] - data[a + 6]) * f;
  out.bodyRoll = data[a + 7] + (data[b + 7] - data[a + 7]) * f;
  return k <= last;
}

export const createPose = () => ({ x: 0, y: 0, h: 0, heading: 0, pitch: 0, roll: 0, bodyPitch: 0, bodyRoll: 0 });
