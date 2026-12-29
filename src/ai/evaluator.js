import { DT, RECORD_EVERY, TICK_RATE } from '../sim/config.js';
import { Car, createControls } from '../sim/car.js';
import { keepInside } from '../sim/contact.js';
import { LapTracker } from '../sim/lap.js';
import { STRIDE, writePose } from '../sim/recording.js';
import { DECIDE_EVERY, Driver, GENOME_SIZE } from './driver.js';
import { scoreRun, timeLimit } from './fitness.js';

const WALL_TICKS = TICK_RATE / 2; // sin tocar el muro para que el siguiente toque sea otro golpe

/** Campos por coche en el array de resultados. */
export const RESULT = Object.freeze({ fitness: 0, finished: 1, time: 2, progress: 3, samples: 4, STRIDE: 5 });

/**
 * Corre vueltas completas sin render, tan rápido como pueda la CPU.
 * Se instancia una vez por worker y reutiliza coche, red y buffers.
 */
export class Evaluator {
  constructor(track, reward) {
    this.track = track;
    this.reward = reward;
    this.car = new Car(track);
    this.lap = new LapTracker(track);
    this.driver = new Driver(track);
    this.controls = createControls();
    this.maxTicks = Math.ceil(timeLimit(track, reward) * TICK_RATE);
    this.samplesPerRun = Math.ceil(this.maxTicks / RECORD_EVERY) + 2;
    this.scratch = new Float32Array(0);
    this.run = { progress: 0, finished: false, time: 0, shoulderTime: 0, walls: 0, jitter: 0, samples: 0 };
  }

  /** Simula un genoma. Si recibe `poses`, graba la trayectoria a partir de `poseAt`. */
  simulate(weights, base, poses = null, poseAt = 0) {
    const { car, lap, driver, controls, reward, run } = this;
    driver.net.use(weights, base);
    car.placeAt(0);
    lap.reset(car.s);

    const start = poseAt, { rails } = this.track.def;
    const stuckTicks = Math.round(reward.stuckSeconds * TICK_RATE);
    let stuckMark = 0, nextStuckCheck = stuckTicks;
    let walls = 0, lastWall = -WALL_TICKS;
    let shoulderTicks = 0, jitter = 0, decisions = 0, lastSteer = 0;
    let tick = 0;
    if (poses) poseAt = writePose(car, poses, poseAt);

    while (tick < this.maxTicks) {
      if (tick % DECIDE_EVERY === 0) {
        driver.decide(car, controls);
        jitter += Math.abs(controls.steer - lastSteer);
        lastSteer = controls.steer;
        decisions++;
      }
      car.step(controls);
      if (rails) {
        const speed = keepInside(car);
        if (speed > 0) {
          if (tick - lastWall > WALL_TICKS) walls += 1 + speed / 5;
          lastWall = tick;
        }
      }
      lap.step(car.s);
      tick++;
      if (car.onShoulder) shoulderTicks++;
      if (poses && tick % RECORD_EVERY === 0) poseAt = writePose(car, poses, poseAt);
      if (lap.finished || car.off) break;
      if (tick === nextStuckCheck) {
        if (lap.progress - stuckMark < reward.stuckMeters) break;
        stuckMark = lap.progress;
        nextStuckCheck += stuckTicks;
      }
    }
    if (poses && tick % RECORD_EVERY !== 0) poseAt = writePose(car, poses, poseAt);

    run.progress = lap.progress;
    run.finished = lap.finished;
    run.time = lap.time;
    run.shoulderTime = shoulderTicks * DT;
    run.walls = walls;
    run.jitter = decisions ? jitter / decisions : 0;
    run.samples = (poseAt - start) / STRIDE;
    return run;
  }

  /**
   * Evalúa `count` genomas consecutivos. Las trayectorias se devuelven empaquetadas una
   * tras otra (la longitud de cada una está en `RESULT.samples`).
   * @returns {{results: Float32Array, poses: Float32Array|null}} listos para transferir
   */
  evaluateBatch(genomes, count, record) {
    const results = new Float32Array(count * RESULT.STRIDE);
    const needed = record ? count * this.samplesPerRun * STRIDE : 0;
    if (needed > this.scratch.length) this.scratch = new Float32Array(needed);
    let poseAt = 0;
    for (let g = 0; g < count; g++) {
      const run = this.simulate(genomes, g * GENOME_SIZE, record ? this.scratch : null, poseAt);
      poseAt += run.samples * STRIDE;
      const at = g * RESULT.STRIDE;
      results[at + RESULT.fitness] = scoreRun(run, this.track, this.reward);
      results[at + RESULT.finished] = run.finished ? 1 : 0;
      results[at + RESULT.time] = run.time;
      results[at + RESULT.progress] = run.progress;
      results[at + RESULT.samples] = run.samples;
    }
    return { results, poses: record ? this.scratch.slice(0, poseAt) : null };
  }

  /** Graba la vuelta de un único genoma y la devuelve como fantasma. */
  recordGhost(weights, base = 0) {
    const poses = new Float32Array(this.samplesPerRun * STRIDE);
    const run = this.simulate(weights, base, poses, 0);
    return {
      finished: run.finished,
      time: run.time,
      progress: run.progress,
      splits: Array.from(this.lap.splits),
      data: poses.slice(0, run.samples * STRIDE),
    };
  }
}
