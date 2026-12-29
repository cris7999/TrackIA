import { TICK_RATE } from '../../sim/config.js';
import { GrandPrix } from '../../sim/grand-prix.js';
import { createRng } from '../genetic.js';
import { Crew } from './crew.js';
import { paceSize, sliceCount } from './guide.js';
import { TRAFFIC_SIZE } from './race-driver.js';
import { Referee } from './race-reward.js';

/** Lo que se anota de cada coche en cada manga. Si se puntúa por trozos, detrás va la nota de cada uno. */
export const HEAT = Object.freeze({
  genome: 0, fitness: 1, meters: 2, contacts: 3, fault: 4, overtakes: 5, squeezed: 6, walls: 7, lap: 8, STRIDE: 9,
});

/**
 * Fases del aprendizaje. Primero ir rápido en solitario; después, convivir con cada vez más coches.
 *
 * En cada generación TODOS los candidatos corren las mismas `scenes`: mismo sitio, mismos rivales, misma prudencia.
 * Así la diferencia de nota es mérito suyo. Antes cada uno corría contra rivales al azar y, medido, volver a
 * examinar a los mismos pilotos daba una clasificación sin relación con la primera.
 * `severity` rebaja las multas por contacto en los duelos: con ellas al completo desde el principio aprenden a no adelantar nunca.
 */
export const PHASES = Object.freeze([
  { id: 'ritmo', label: 'Ritmo en solitario', cars: 1, scenes: 3, laps: 2, severity: 1 },
  { id: 'duelo', label: 'Duelos', cars: 3, scenes: 24, seconds: 12, severity: 0.3 },
  { id: 'peloton', label: 'Pelotón', cars: 5, scenes: 24, seconds: 14, severity: 1 },
]);

/** Prudencia hasta la que se afina el ritmo (ver `Guide.plan`). Con tráfico la da el entrenador, ya calibrada. */
const MAX_CAUTION = 0.22;

/** Multa en las mangas de ritmo por cada segundo y radián que el coche va más cruzado de lo que aprovecha el neumático. */
const SLIDE_FINE = 1800;
const RESCUE_FINE = 150; // por cada vez que hay que recolocarlo
/** Lo que cuenta la manga limpia frente a cada una de las otras dos. */
const CLEAN_WEIGHT = 3;

/** Sacudidas de las mangas de ritmo (ver `#shake`). */
const SHAKE = Object.freeze({
  every: 2 * TICK_RATE, reach: 7, step: 7 / TICK_RATE, //         cambia de línea: hasta 7 m, a 7 m/s
  kick: { every: 5.5 * TICK_RATE, speed: 1, turn: 0.2 }, //    empujón: m/s de lado y rad/s
});

/** Baraja 0..count-1 siempre igual para la misma semilla: el resultado no depende del reparto en hilos. */
function shuffle(count, rng) {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng.uniform() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Números que ocupa cada manga en los resultados. */
export const heatStride = (pace, track) => HEAT.STRIDE + (pace || sliceCount(track) === 1 ? 0 : sliceCount(track));

/**
 * Nota por trozos de una vuelta larga: lo que tarda en cada uno, a `rate` puntos por segundo, más las multas que se
 * lleva allí. El primero se cronometra al volver a pasar, ya lanzado.
 */
class Splits {
  constructor(race, referee, slices, lapSeconds, pace) {
    Object.assign(this, { race, referee, slices });
    this.length = race.track.length / slices;
    this.usual = lapSeconds / slices;
    this.rate = pace * (race.track.length / lapSeconds);
    this.seconds = lapSeconds * 1.6;
    this.scores = new Float32Array(slices);
  }

  start() {
    this.scores.fill(-3 * this.usual * this.rate); // al que no llega, como si tardara el triple
    this.at = 0;
    this.done = false;
    this.mark = 0;
  }

  #spent(fines) { return this.race.seconds * this.rate - this.referee.points[0] + fines; }

  /** @param fines multas que no lleva el árbitro */
  watch(fines) {
    this.spent = this.#spent(fines);
    if (this.race.progress[0] < (this.at + 1) * this.length) return;
    if (this.at > 0) this.scores[this.at % this.slices] = this.mark - this.spent;
    this.mark = this.spent;
    this.done = ++this.at > this.slices;
  }

  finish() {
    // El trozo a medias puntúa lo peor: lo gastado hasta aquí más lo que cuesta no llegar
    if (!this.done && this.at > 0) this.scores[this.at % this.slices] -= Math.max(this.spent - this.mark, 0);
    return this.scores.reduce((sum, x) => sum + x, 0);
  }
}

/** Corre mangas: un candidato (siempre el coche 0) en una de las escenas de la generación. */
export class RaceEvaluator {
  constructor(track, { reward }) {
    this.track = track;
    this.reward = reward;
    this.fields = new Map(); // nº de coches → {race, crew, referee}, reutilizados
  }

  #field(cars) {
    if (!this.fields.has(cars)) {
      const race = new GrandPrix(this.track, cars, 99);
      this.fields.set(cars, { race, crew: new Crew(race), referee: new Referee(race) });
    }
    return this.fields.get(cars);
  }

  /** Duración de una manga: segundos fijos, o lo que cuestan `laps` vueltas a la velocidad orientativa. */
  seconds(phase) {
    if (phase.seconds) return phase.seconds;
    const { notes } = this.#field(phase.cars).crew.drivers[0];
    return Math.round(phase.laps * this.track.spacing * notes.reduce((sum, v) => sum + 1 / v, 0));
  }

  /**
   * Corre las mangas [from, to) de una generación: la `h` es la escena `h % scenes` del candidato `h / scenes`.
   * @param {Float32Array} genomes candidatos: capas de ritmo en la fase 0, redes de tráfico en las demás
   * @param {Float32Array|null} pace capa de ritmo común a todos a partir de la fase 1
   * @param {number} careful prudencia máxima en las escenas con tráfico
   * @param {Float32Array|null} rival red de tráfico que llevan los rivales que saben convivir
   */
  run({ genomes, pace, careful, rival, phase: index, scenes = PHASES[index].scenes, seed, from, to }) {
    const phase = PHASES[index], { race, crew, referee } = this.#field(phase.cars), size = paceSize(this.track);
    const slices = pace ? 1 : sliceCount(this.track), cuts = slices > 1 ? new Splits(race, referee, slices, this.seconds({ laps: 1, cars: 1 }), this.reward.pace) : null;
    const STRIDE = heatStride(pace, this.track);
    const results = new Float32Array((to - from) * STRIDE), ticks = (cuts ? cuts.seconds : this.seconds(phase)) * TICK_RATE;
    for (let heat = from, at = 0; heat < to; heat++, at += STRIDE) {
      const g = Math.floor(heat / scenes), scene = heat % scenes;
      const rng = createRng(seed ^ Math.imul(scene + 1, 0x9e3779b1));
      if (pace) this.#traffic(race, crew, rng, scene, pace, careful, rival, genomes, g);
      else {
        race.reset();
        crew.assignParts(0, genomes, g * size, null, 0, 0, scene > 1 ? rng.uniform() * MAX_CAUTION : 0);
      }
      crew.start();
      referee.start(this.reward, phase.severity);
      cuts?.start();
      let slide = 0;
      for (let t = 0; t < ticks && !cuts?.done; t++) {
        if (!pace && scene > 0) this.#shake(race.cars[0], crew.seats[0], rng, t);
        crew.think();
        race.step(crew.controls);
        referee.watch(crew.controls);
        if (!pace) slide += this.#crossed(race.cars[0]);
        cuts?.watch(slide * SLIDE_FINE + crew.rescues[0] * RESCUE_FINE);
      }
      results[at + HEAT.genome] = g;
      results[at + HEAT.fitness] = cuts ? cuts.finish() : referee.score(0) - crew.rescues[0] * RESCUE_FINE - slide * SLIDE_FINE;
      if (cuts) results.set(cuts.scores, at + HEAT.STRIDE);
      if (!pace && scene === 0) {
        results[at + HEAT.fitness] *= CLEAN_WEIGHT;
        for (let k = HEAT.STRIDE; k < STRIDE; k++) results[at + k] *= CLEAN_WEIGHT;
      }
      results[at + HEAT.meters] = race.progress[0] - referee.from[0];
      results[at + HEAT.contacts] = race.contacts[0];
      results[at + HEAT.fault] = race.fault[0];
      results[at + HEAT.overtakes] = referee.overtakes[0];
      results[at + HEAT.squeezed] = referee.squeezed[0];
      results[at + HEAT.walls] = referee.walls[0];
      results[at + HEAT.lap] = race.bestLap[0];
    }
    return { results };
  }

  /** Radianes·segundo de derrape sobrante en este tick. */
  #crossed({ sideSpeed, forwardSpeed, vehicle }) {
    return Math.max(Math.abs(sideSpeed) / Math.max(forwardSpeed, 8) - vehicle.peakSlip, 0) / TICK_RATE;
  }

  /**
   * Lo que le hará el tráfico, sin tráfico: cada dos segundos tiene que irse a otra línea, y de vez en cuando
   * recibe un empujón. Sin esto bajaba medio segundo más en solitario, pero trompeaba al adelantar.
   */
  #shake(car, seat, rng, tick) {
    const { every, reach, step, kick } = SHAKE;
    if (tick % every === 0) this.wanted = rng.uniform() < 0.3 ? 0 : (rng.uniform() * 2 - 1) * reach;
    seat.lane += Math.min(Math.max(this.wanted - seat.lane, -step), step);
    if (tick % kick.every !== kick.every - 1) return;
    const push = (rng.uniform() * 2 - 1) * kick.speed;
    car.vx -= Math.sin(car.heading) * push;
    car.vy += Math.cos(car.heading) * push;
    car.yawRate += (rng.uniform() * 2 - 1) * kick.turn;
  }

  /**
   * Prepara una escena con tráfico. De cada cuatro: una salida de parrilla, dos con el grupo lanzado en un
   * punto cualquiera y una de atacantes, que salen detrás, más rápidos, y adelantan por un carril paralelo
   * sin ceder (ver `driveLane`). En las lanzadas hay además un rival que no mira a nadie: hay que saber
   * tratar con quien no coopera, como un jugador novato, no solo con copias de uno mismo.
   */
  #traffic(race, crew, rng, scene, pace, careful, rival, genomes, g) {
    const kind = scene % 4, attack = kind === 3, stranger = kind === 1 || kind === 2 ? 1 : 0;
    const caution = () => (rng.uniform() < 0.4 ? 0 : rng.uniform() * careful);
    const attackers = attack ? 1 + (race.size > 3 && rng.uniform() < 0.5 ? 1 : 0) : 0, others = race.size - attackers;
    this.#grid(race, crew, rng, kind === 0, attack ? others : race.size);
    crew.assignParts(0, pace, 0, genomes, g * TRAFFIC_SIZE, 0, attack ? (0.6 + rng.uniform() * 0.4) * careful : caution());
    for (let i = 1; i < race.size; i++) {
      if (i >= others) crew.assignLane(i, (rng.uniform() < 0.5 ? -1 : 1) * (3 + rng.uniform() * 3.5), 0.92 + rng.uniform() * 0.03);
      else if (i <= stranger) crew.assignParts(i, pace, 0, null, 0, (rng.uniform() - 0.5) * 8, rng.uniform() * careful);
      else crew.assignParts(i, pace, 0, rival, 0, 0, caution());
    }
  }

  /** Salida parada en parrilla o lanzada. Los coches desde `chasers` en adelante salen detrás de todos los demás. */
  #grid(race, crew, rng, standing, chasers) {
    const slots = shuffle(race.size, rng).sort((a, b) => (b >= chasers) - (a >= chasers));
    if (standing) { race.reset(slots); return; }
    race.clear();
    const { notes } = crew.drivers[0];
    let at = rng.uniform() * this.track.length;
    for (const i of slots) {
      const lateral = (rng.uniform() - 0.5) * (this.track.halfRoad * 1.4);
      race.place(i, at, lateral);
      race.place(i, at, lateral, notes[race.cars[i].index] * 0.85);
      at += 7 + rng.uniform() * 10;
    }
    race.settle();
  }
}
