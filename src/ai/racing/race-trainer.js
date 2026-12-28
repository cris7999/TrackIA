import { createRng, Population } from '../genetic.js';
import { History } from '../history.js';
import { belongsTo, modelElites } from '../model.js';
import { soloLap } from './crew.js';
import { PACE_SIZE, RACER_SIZE, TRAFFIC_SIZE } from './race-driver.js';
import { HEAT, PHASES, heatsPerRound } from './race-evaluator.js';
import { RACE_REWARD } from './race-reward.js';
import { Strategy } from './strategy.js';
import { createRaceModel, isRaceModel, modelRacers } from './race-model.js';

const WIDEN_SIGMA = 0.08; //  exploración al cambiar de fase o retomar un modelo
const SAVED_RACERS = 8; //     tantos como coches caben en la parrilla
const EXAM_CANDIDATES = 24; // finalistas del examen que elige a los que se guardan
const EXAM_ROUNDS = 16;
/** Generaciones mínimas de cada fase, y cuántas sin mejorar un 0,2 % la dan por aprendida. */
const LEAST = [200, 60], PATIENCE = [70, 0], IMPROVEMENT = 1.002;

/**
 * Entrenador de carrera, por fases (ver `PHASES`): primero evoluciona la red de ritmo en solitario;
 * después la congela y entrena la de tráfico (`Strategy`) en mangas cada vez más concurridas. Si se le da un
 * modelo de contrarreloj, aprovecha lo que ya sabe y empieza la fase 1 desde él.
 */
export class RaceTrainer {
  /** @param track circuito, con el coche que se va a entrenar (ver `withVehicle`) */
  constructor({ track, pool, populationSize = 200, reward = RACE_REWARD, seed = Date.now(), model = null }) {
    this.track = track;
    this.pool = pool;
    this.reward = { ...RACE_REWARD, ...reward };
    this.populationSize = populationSize;
    this.seed = seed >>> 0;
    this.generation = 0;
    this.history = new History();
    this.last = null;
    this.pace = null; //   red de ritmo elegida al acabar la primera fase
    this.elites = null; // mejores redes de la fase actual
    if (model && isRaceModel(model)) this.#resume(model);
    else {
      this.#startPhase(0, new Population(populationSize, PACE_SIZE, createRng(this.seed)));
      if (model) { const { genomes, count } = modelElites(model); this.population.seedFrom(genomes, count); }
    }
    pool.configure(track, this.reward, 'carrera');
  }

  get phaseInfo() { return PHASES[this.phase]; }

  setReward(reward) {
    this.reward = { ...this.reward, ...reward };
    this.pool.configure(this.track, this.reward, 'carrera');
  }

  #resume(model) {
    const { racers } = modelRacers(model);
    this.pace = racers.slice(0, PACE_SIZE);
    this.#startPhase(PHASES.length - 1, this.#strategy(racers.slice(PACE_SIZE, RACER_SIZE), WIDEN_SIGMA));
    if (!belongsTo(model, this.track)) return;
    this.generation = model.generation;
    this.history = new History(structuredClone(model.history));
  }

  #strategy(mean, sigma) {
    return new Strategy(this.populationSize, mean, createRng(this.seed + this.generation + 1), sigma);
  }

  #startPhase(phase, population) {
    this.phase = phase;
    this.population = population;
    this.since = this.generation;
    this.bestMean = -Infinity;
    this.improvedAt = this.generation;
    this.last = null;
    this.skipPhase = false;
  }

  get isLastPhase() { return this.phase === PHASES.length - 1; }

  /** Pide pasar de fase sin esperar a que esta se dé por aprendida; ocurre en la próxima generación. */
  skip() { this.skipPhase = Boolean(this.last) && !this.isLastPhase; }

  async #advance() {
    if (this.phase === 0) {
      const { order } = await this.#examine();
      this.pace = this.elites.slice(order[0] * PACE_SIZE, (order[0] + 1) * PACE_SIZE);
      this.#startPhase(1, this.#strategy(new Float32Array(TRAFFIC_SIZE))); // red a cero = no corrige nada
    } else {
      this.population.breed(this.last.order, this.populationSize);
      this.population.widen(WIDEN_SIGMA);
      this.#startPhase(this.phase + 1, this.population);
    }
    this.elites = null;
  }

  /** Mejores pilotos de la última generación, para verlos correr. `null` si aún no hay. */
  showcase() {
    if (!this.elites) return this.shown ?? null;
    const n = this.population.genomeSize, count = Math.min(SAVED_RACERS, this.elites.length / n);
    this.shown = { racers: this.#racers(Array.from({ length: count }, (_, i) => i)), count, generation: this.generation };
    return this.shown;
  }

  /** Une cada red de tráfico elegida con la de ritmo común. */
  #racers(chosen) {
    const { elites, pace } = this, n = this.population.genomeSize;
    const racers = new Float32Array(chosen.length * RACER_SIZE);
    chosen.forEach((g, i) => {
      const own = elites.subarray(g * n, (g + 1) * n);
      racers.set(pace ?? own, i * RACER_SIZE);
      if (pace) racers.set(own, i * RACER_SIZE + PACE_SIZE);
    });
    return racers;
  }

  async runGeneration() {
    if (this.last) {
      if (this.skipPhase || this.#isLearned()) await this.#advance();
      else this.population.breed(this.last.order, this.populationSize);
    }
    const { population, phaseInfo } = this, { size } = population, n = population.genomeSize;
    const { table, totals } = await this.#compete(population.genomes, size, phaseInfo.rounds, this.seed + this.generation * 104729);
    const order = Array.from({ length: size }, (_, i) => i).sort((a, b) => table[b] - table[a]);
    const minutes = (totals.runs * phaseInfo.seconds) / 60;
    this.last = {
      generation: ++this.generation,
      phase: this.phase,
      size,
      order,
      bestFitness: table[order[0]],
      meanFitness: table.reduce((sum, x) => sum + x, 0) / size,
      bestTime: totals.lap === Infinity ? 0 : totals.lap,
      contactsPerMinute: totals.contacts / minutes,
      faultPerMinute: totals.fault / minutes,
      overtakesPerMinute: totals.overtakes / minutes,
    };
    const { bestFitness, meanFitness, bestTime, contactsPerMinute } = this.last;
    this.history.push(this.generation, bestFitness, meanFitness, contactsPerMinute, bestTime);
    const smooth = this.bestMean === -Infinity ? meanFitness : meanFitness * 0.2 + this.smooth * 0.8;
    this.smooth = smooth;
    if (smooth > this.bestMean + Math.abs(this.bestMean) * (IMPROVEMENT - 1) || this.bestMean === -Infinity) {
      this.bestMean = smooth;
      this.improvedAt = this.generation;
    }
    const kept = Math.min(EXAM_CANDIDATES, size);
    this.elites = new Float32Array(kept * n);
    for (let i = 0; i < kept; i++) population.copyGenome(order[i], this.elites, i * n);
    // El piloto medio va siempre al examen: aunque esta vez no puntuara, suele ser el mejor.
    if (this.phase > 0 && !order.slice(0, kept).includes(0)) population.copyGenome(0, this.elites, (kept - 1) * n);
    return this.last;
  }

  #isLearned() {
    const { phase, generation } = this;
    if (this.isLastPhase) return false;
    if (phase === 0 && !this.last.bestTime) return false;
    return generation - this.since >= LEAST[phase] && generation - this.improvedAt >= PATIENCE[phase];
  }

  /** Corre todas las rondas y devuelve la media de recompensa de cada genoma. */
  async #compete(genomes, count, rounds, seed) {
    const heats = heatsPerRound(this.phaseInfo, count) * rounds;
    const results = await this.pool.race({ type: 'race', genomes, count, pace: this.pace, phase: this.phase, seed }, heats);
    const table = new Float64Array(count), runs = new Int32Array(count);
    const totals = { runs: 0, contacts: 0, fault: 0, overtakes: 0, squeezed: 0, walls: 0, lap: Infinity, meters: 0 };
    for (let at = 0; at < results.length; at += HEAT.STRIDE) {
      const g = results[at];
      table[g] += results[at + HEAT.fitness];
      runs[g]++;
      totals.runs++;
      for (const key of ['contacts', 'fault', 'overtakes', 'squeezed', 'walls', 'meters']) totals[key] += results[at + HEAT[key]];
      const lap = results[at + HEAT.lap];
      if (lap > 0 && lap < totals.lap) totals.lap = lap;
    }
    for (let g = 0; g < count; g++) table[g] /= runs[g] || 1;
    return { table, totals };
  }

  /**
   * Un puesto alto en una generación puede ser suerte con los rivales: los mejores se vuelven a medir
   * entre sí en muchas mangas y se ordenan por lo que aguantan de media.
   */
  async #examine() {
    const count = this.elites.length / this.population.genomeSize;
    const { table, totals } = await this.#compete(this.elites, count, EXAM_ROUNDS, this.seed ^ 0x5bd1e995);
    return { order: Array.from({ length: count }, (_, i) => i).sort((a, b) => table[b] - table[a]), totals };
  }

  /** IA lista para guardar o para correr contra ella. No llamar con una generación en curso. */
  async toModel(name) {
    if (!this.elites) return null;
    const { phase, generation, history } = this, { order: ranked, totals } = await this.#examine();
    const order = ranked.slice(0, SAVED_RACERS);
    const racers = this.#racers(order), minutes = (totals.runs * PHASES[phase].seconds) / 60;
    return createRaceModel({
      name, track: this.track, reward: this.reward, generation, phase, history: history.toJSON(), racers, count: order.length,
      stats: {
        lap: soloLap(this.track, racers),
        contactsPerMinute: totals.contacts / minutes,
        faultPerMinute: totals.fault / minutes,
        overtakesPerMinute: totals.overtakes / minutes,
      },
    });
  }
}
