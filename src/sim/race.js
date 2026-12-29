import { DT, TICK_RATE, WORLD } from './config.js';
import { Car } from './car.js';
import { keepInside } from './contact.js';
import { LapTracker } from './lap.js';
import { Recorder } from './recording.js';

const FALL_TICKS = Math.round(0.7 * TICK_RATE);

/**
 * Una vuelta del jugador: coche + cronómetro + grabación + caídas. Sin render ni teclado,
 * de modo que se puede probar en Node.
 */
export class Race {
  constructor(track) {
    this.track = track;
    this.car = new Car(track);
    this.lap = new LapTracker(track);
    this.recorder = new Recorder();
    this.restart();
  }

  restart() {
    this.car.placeAt(0);
    this.lap.reset(this.car.s);
    this.recorder.reset();
    this.recorder.capture(this.car);
    this.falling = 0;
    this.respawns = 0;
    this.recording = null; // Float32Array al terminar
  }

  get finished() { return this.lap.finished; }

  /** Avanza un tick. Devuelve el checkpoint cruzado, o -1. */
  step(controls) {
    if (this.lap.finished) return -1;
    const { car, lap } = this;
    let crossed;
    if (this.falling > 0) {
      crossed = lap.step(lap.lastS); // el reloj sigue corriendo durante la caída
      this.#fall();
    } else {
      car.step(controls);
      if (this.track.def.rails) keepInside(car);
      crossed = lap.step(car.s);
      if (car.off && !lap.finished) this.falling = 1;
    }
    this.recorder.capture(car);
    if (lap.finished) this.recording = this.recorder.finish(car);
    return crossed;
  }

  #fall() {
    const { car } = this;
    car.x += car.vx * DT;
    car.y += car.vy * DT;
    car.h -= WORLD.gravity * 1.6 * this.falling * DT * DT;
    if (++this.falling > FALL_TICKS) this.respawn();
  }

  /** Vuelve parado al último checkpoint; el cronómetro no se detiene. */
  respawn() {
    if (this.lap.finished) return;
    const passed = this.lap.nextCheckpoint;
    const s = passed === 0 ? 0 : this.track.checkpoints[passed - 1];
    this.car.placeAt(s);
    this.lap.resumeAt(this.car.s);
    this.falling = 0;
    this.respawns++;
  }
}
