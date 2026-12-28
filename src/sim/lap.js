import { DT } from './config.js';

/**
 * Cronómetro y checkpoints de una vuelta. El progreso es la distancia firmada recorrida
 * sobre el eje: ir marcha atrás resta, y no hay forma de atajar un checkpoint porque la
 * posición solo avanza por tramos contiguos.
 */
export class LapTracker {
  constructor(track) {
    this.track = track;
    this.splits = new Float64Array(track.checkpoints.length);
    this.reset(0);
  }

  reset(s) {
    this.ticks = 0;
    this.progress = 0;
    this.lastS = s;
    this.nextCheckpoint = 0;
    this.finished = false;
    this.time = 0;
    this.splits.fill(0);
  }

  /** Tras recolocar el coche en un checkpoint ya superado. */
  resumeAt(s) {
    this.progress = this.nextCheckpoint === 0 ? 0 : this.track.checkpoints[this.nextCheckpoint - 1];
    this.lastS = s;
  }

  /** Avanza un tick. Devuelve el índice del checkpoint cruzado, o -1. */
  step(s) {
    if (this.finished) return -1;
    const { length, checkpoints } = this.track;
    let ds = s - this.lastS;
    if (ds > length / 2) ds -= length;
    else if (ds < -length / 2) ds += length;
    this.lastS = s;
    this.progress += ds;
    this.ticks++;
    this.time = this.ticks * DT;

    const target = checkpoints[this.nextCheckpoint];
    if (this.progress < target) return -1;
    // Interpola dentro del tick para tener precisión de milésimas.
    const overshoot = ds > 0 ? Math.min((this.progress - target) / ds, 1) : 0;
    const crossed = this.nextCheckpoint++;
    this.splits[crossed] = (this.ticks - overshoot) * DT;
    if (this.nextCheckpoint === checkpoints.length) {
      this.finished = true;
      this.time = this.splits[crossed];
    }
    return crossed;
  }
}

/** Tres sectores a partir de los checkpoints: devuelve los índices que cierran cada uno. */
export function sectorEnds(checkpointCount) {
  return [1, 2, 3].map((k) => Math.max(Math.round((checkpointCount * k) / 3) - 1, 0));
}
