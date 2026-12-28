import { TICK_RATE } from '../../sim/config.js';
import { GrandPrix } from '../../sim/grand-prix.js';
import { createRng } from '../genetic.js';
import { Crew } from './crew.js';
import { PACE_SIZE, TRAFFIC_SIZE } from './race-driver.js';
import { Referee } from './race-reward.js';

/** Lo que se anota de cada coche en cada manga. */
export const HEAT = Object.freeze({
  genome: 0, fitness: 1, meters: 2, contacts: 3, fault: 4, overtakes: 5, squeezed: 6, walls: 7, lap: 8, STRIDE: 9,
});

/**
 * Fases del aprendizaje. Primero ir rápido en solitario; después, convivir con cada vez más coches.
 * `fillers` son pilotos de relleno que no miran a nadie, a otro ritmo y por otra línea: hay que saber
 * tratar con quien no coopera (como un jugador novato), no solo con copias de uno mismo. Una ronda de cada
 * cuatro son atacantes: salen los últimos, más rápidos, y adelantan por un carril paralelo sin ceder (ver `driveLane`).
 * `severity` rebaja las multas por contacto en los duelos: con ellas al completo desde el principio aprenden a no adelantar nunca.
 */
export const PHASES = Object.freeze([
  { id: 'ritmo', label: 'Ritmo en solitario', cars: 1, fillers: 0, rounds: 3, seconds: 44, severity: 1 },
  { id: 'duelo', label: 'Duelos', cars: 3, fillers: 1, rounds: 4, seconds: 28, severity: 0.3 },
  { id: 'peloton', label: 'Pelotón', cars: 6, fillers: 2, rounds: 4, seconds: 32, severity: 1 },
]);

/** Prudencia del nivel más fácil (ver `RaceDriver.decide`): se entrena desde 0 hasta aquí. */
export const MAX_CAUTION = 0.3;

export const heatsPerRound = (phase, population) => Math.ceil(population / (phase.cars - phase.fillers));

/** Baraja 0..count-1 siempre igual para la misma semilla: el resultado no depende del reparto en hilos. */
function shuffle(count, rng) {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng.uniform() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Corre mangas: grupos de genomas que compiten entre sí en una misma simulación. */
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

  /**
   * Corre las mangas [from, to) de una generación.
   * @param {Float32Array} genomes población: redes de ritmo en la fase 0, de tráfico en las demás
   * @param {Float32Array|null} pace red de ritmo común a todos a partir de la fase 1
   */
  run({ genomes, count, pace, phase: index, seed, from, to }) {
    const phase = PHASES[index], { race, crew, referee } = this.#field(phase.cars);
    const seats = phase.cars - phase.fillers, perRound = heatsPerRound(phase, count), { STRIDE } = HEAT;
    const results = new Float32Array((to - from) * seats * STRIDE);
    let order = null, shuffled = -1, at = 0;
    for (let heat = from; heat < to; heat++) {
      const round = Math.floor(heat / perRound);
      if (round !== shuffled) { order = shuffle(count, createRng(seed + round * 7919)); shuffled = round; }
      const rng = createRng(seed ^ Math.imul(heat + 1, 0x9e3779b1));
      const attack = phase.fillers > 0 && round % 4 === 3;
      this.#grid(race, crew, rng, round, attack ? seats : race.size);
      const first = (heat % perRound) * seats;
      for (let i = 0; i < seats; i++) {
        const g = order[(first + i) % count];
        results[at + i * STRIDE] = g;
        // Se practica en todos los niveles de dificultad. En grupo, además, pilotos desiguales dan
        // motivos para adelantar y para defenderse.
        const caution = attack ? 0.16 + rng.uniform() * 0.1 : (pace ? rng.uniform() < 0.4 : round % 3 === 0) ? 0 : rng.uniform() * MAX_CAUTION;
        if (pace) crew.assignParts(i, pace, 0, genomes, g * TRAFFIC_SIZE, 0, caution);
        else crew.assignParts(i, genomes, g * PACE_SIZE, null, 0, 0, caution);
      }
      for (let i = seats; i < phase.cars; i++) {
        if (attack) crew.assignLane(i, (rng.uniform() < 0.5 ? -1 : 1) * (3 + rng.uniform() * 3.5), 0.92 + rng.uniform() * 0.03);
        else crew.assignParts(i, pace, 0, null, 0, (rng.uniform() - 0.5) * 8, rng.uniform() * MAX_CAUTION);
      }
      crew.start();
      referee.start(this.reward, phase.severity);
      const ticks = phase.seconds * TICK_RATE;
      for (let t = 0; t < ticks; t++) {
        crew.think();
        race.step(crew.controls);
        referee.watch(crew.controls);
      }
      for (let i = 0; i < seats; i++, at += STRIDE) {
        results[at + HEAT.fitness] = referee.score(i) - crew.rescues[i] * 150;
        results[at + HEAT.meters] = race.progress[i] - referee.from[i];
        results[at + HEAT.contacts] = race.contacts[i];
        results[at + HEAT.fault] = race.fault[i];
        results[at + HEAT.overtakes] = referee.overtakes[i];
        results[at + HEAT.squeezed] = referee.squeezed[i];
        results[at + HEAT.walls] = referee.walls[i];
        results[at + HEAT.lap] = race.bestLap[i];
      }
    }
    return { results };
  }

  /**
   * Rondas alternas: salida parada en parrilla o lanzada desde un punto cualquiera del circuito.
   * Los coches desde `chasers` en adelante salen detrás de todos los demás.
   */
  #grid(race, crew, rng, round, chasers) {
    const slots = shuffle(race.size, rng).sort((a, b) => (b >= chasers) - (a >= chasers));
    if (round % 2 === 0) { race.reset(slots); return; }
    race.clear();
    const { pace } = crew.drivers[0].pace, start = rng.uniform() * this.track.length;
    let at = start;
    for (const i of slots) {
      const lateral = (rng.uniform() - 0.5) * (this.track.halfRoad * 1.4);
      race.place(i, at, lateral);
      race.place(i, at, lateral, pace[race.cars[i].index] * 0.8);
      at += 7 + rng.uniform() * 12;
    }
    race.settle();
  }
}
