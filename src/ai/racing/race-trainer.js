import { createRng } from '../genetic.js';
import { History } from '../history.js';
import { belongsTo } from '../model.js';
import { cautionFor, rateLevels } from './crew.js';
import { paceSize, sliceCount, transplant, weightSlices, weightSpan } from './guide.js';
import { TRAFFIC_SIZE, racerSize } from './race-driver.js';
import { HEAT, PHASES, heatStride } from './race-evaluator.js';
import { RACE_REWARD } from './race-reward.js';
import { Strategy } from './strategy.js';
import { createRaceModel, isRaceModel, modelRacers } from './race-model.js';

const WIDEN_SIGMA = 0.08; //  exploración al cambiar de fase o retomar un modelo
const INHERIT_SIGMA = 0.2; // y al partir de un piloto de otro circuito
const SLOWEST = 0.18; //      en grupo se practica hasta este ritmo, algo más lento que el nivel Fácil
const CLEAN_GENERATIONS = 300; // de ritmo, solo con la manga limpia: encuentra antes la trazada
const SAVED_RACERS = 8; //     tantos como coches caben en la parrilla
const EXAM_CANDIDATES = 24; // finalistas del examen que elige a los que se guardan
const EXAM_SCENES = [2, 48, 48]; // por fase; son escenas aparte, las mismas para todos
/** Generaciones mínimas de cada fase, y cuántas sin mejorar un 0,2 % la dan por aprendida. */
const LEAST = [900, 60], PATIENCE = [150, 0], IMPROVEMENT = 1.001;

/**
 * Entrenador de carrera, por fases (ver `PHASES`): primero afina la capa de ritmo en solitario; después la
 * congela y entrena la red de tráfico en mangas cada vez más concurridas. Siempre con `Strategy`.
 */
export class RaceTrainer {
  /** @param track circuito, con el coche que se va a entrenar (ver `withVehicle`) */
  constructor({ track, pool, populationSize = 64, reward = RACE_REWARD, seed = Date.now(), model = null }) {
    this.track = track;
    this.paceSize = paceSize(track);
    this.racerSize = racerSize(track);
    this.slices = sliceCount(track); // en vueltas largas se puntúa por trozos (ver `weightSlices`)
    this.weightSlices = weightSlices(track);
    this.pool = pool;
    this.reward = { ...RACE_REWARD, ...reward };
    this.populationSize = populationSize;
    this.seed = seed >>> 0;
    this.generation = 0;
    this.history = new History();
    this.last = null;
    this.pace = null; //   capa de ritmo elegida al acabar la primera fase
    this.elites = null; // mejores redes de la fase actual
    this.traffic = new Float32Array(TRAFFIC_SIZE); // red de tráfico de partida: a cero no corrige nada
    if (model && isRaceModel(model)) this.#resume(model);
    else this.#startPhase(0, this.#paceStrategy(new Float32Array(this.paceSize))); // a cero ya sabe dar una vuelta tranquila
    pool.configure(track, this.reward, 'carrera');
  }

  get phaseInfo() { return PHASES[this.phase]; }

  setReward(reward) {
    this.reward = { ...this.reward, ...reward };
    this.pool.configure(this.track, this.reward, 'carrera');
  }

  #resume(model) {
    const { racers, size, knots } = modelRacers(model), pace = racers.slice(0, size - TRAFFIC_SIZE), traffic = racers.slice(size - TRAFFIC_SIZE, size);
    if (model.trackId !== this.track.id) {
      // De otro circuito se aprovecha cómo lleva el coche y cómo convive; la trazada hay que aprenderla.
      this.traffic = traffic;
      this.#startPhase(0, this.#paceStrategy(transplant(pace, knots, this.track), INHERIT_SIGMA));
      return;
    }
    this.pace = pace;
    if (belongsTo(model, this.track)) {
      this.generation = model.generation;
      this.history = new History(structuredClone(model.history));
    }
    this.#startPhase(Math.max(model.phase, 1), this.#strategy(traffic, WIDEN_SIGMA));
  }

  #paceStrategy(mean, sigma) {
    return new Strategy(this.populationSize, mean, createRng(this.seed + this.generation + 1), sigma, weightSpan(this.track));
  }

  #strategy(mean, sigma) {
    return new Strategy(this.populationSize, mean, createRng(this.seed + this.generation + 1), sigma);
  }

  #startPhase(phase, population) {
    this.phase = phase;
    if (this.pace) this.careful ??= cautionFor(this.track, this.pace, SLOWEST);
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
      this.pace = this.elites.slice(order[0] * this.paceSize, (order[0] + 1) * this.paceSize);
      this.#startPhase(1, this.#strategy(this.traffic));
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
    this.shown = { racers: this.#racers(Array.from({ length: count }, (_, i) => i)), count, size: this.racerSize, generation: this.generation };
    return this.shown;
  }

  /** Une cada red de tráfico elegida con la de ritmo común. */
  #racers(chosen) {
    const { elites, pace, racerSize: size } = this, n = this.population.genomeSize;
    const racers = new Float32Array(chosen.length * size);
    chosen.forEach((g, i) => {
      const own = elites.subarray(g * n, (g + 1) * n);
      racers.set(pace ?? own, i * size);
      if (pace) racers.set(own, i * size + pace.length);
    });
    return racers;
  }

  async runGeneration() {
    if (this.last) {
      if (this.skipPhase || this.#isLearned()) await this.#advance();
      else this.population.breed(this.last.order, this.populationSize, this.last.slices);
    }
    const { population, phaseInfo } = this, { size } = population, n = population.genomeSize;
    const { table, totals, slices } = await this.#compete(population.genomes, size, this.phase === 0 && this.generation < CLEAN_GENERATIONS ? 1 : phaseInfo.scenes, this.seed + this.generation * 104729);
    const order = Array.from({ length: size }, (_, i) => i).sort((a, b) => table[b] - table[a]);
    const minutes = (totals.runs * (phaseInfo.seconds ?? 0)) / 60 || 1;
    this.last = {
      generation: ++this.generation,
      phase: this.phase,
      size,
      order,
      slices,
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
    if (!order.slice(0, kept).includes(0)) population.copyGenome(0, this.elites, (kept - 1) * n);
    return this.last;
  }

  #isLearned() {
    const { phase, generation } = this;
    if (this.isLastPhase) return false;
    if (phase === 0 && !this.last.bestTime) return false;
    return generation - this.since >= LEAST[phase] && generation - this.improvedAt >= PATIENCE[phase];
  }

  /** Todos los candidatos corren las mismas escenas. Devuelve la media de cada uno. */
  async #compete(genomes, count, scenes, seed) {
    // Los rivales llevan el piloto medio de esta generación: iguales para todos y al día.
    const { pace, phase, careful } = this, rival = pace && this.population.genomes.slice(0, TRAFFIC_SIZE);
    const results = await this.pool.race({ genomes, pace, careful, rival, phase, scenes, seed }, count * scenes);
    const stride = heatStride(pace, this.track), slices = stride - HEAT.STRIDE, parts = new Float64Array(count * slices);
    const table = new Float64Array(count), runs = new Int32Array(count);
    const totals = { runs: 0, contacts: 0, fault: 0, overtakes: 0, squeezed: 0, walls: 0, lap: Infinity, meters: 0 };
    for (let at = 0; at < results.length; at += stride) {
      const g = results[at];
      for (let k = 0; k < slices; k++) parts[g * slices + k] += results[at + HEAT.STRIDE + k];
      table[g] += results[at + HEAT.fitness];
      runs[g]++;
      totals.runs++;
      for (const key of ['contacts', 'fault', 'overtakes', 'squeezed', 'walls', 'meters']) totals[key] += results[at + HEAT[key]];
      const lap = results[at + HEAT.lap];
      if (lap > 0 && lap < totals.lap) totals.lap = lap;
    }
    for (let g = 0; g < count; g++) table[g] /= runs[g] || 1;
    return { table, totals, slices: slices ? this.#rankSlices(parts, count) : null };
  }

  /** Clasificación de cada trozo. Cuentan también el de antes, donde se frena para él, y el de después. */
  #rankSlices(parts, count) {
    const n = this.slices, orders = Array.from({ length: n }, (_, k) => {
      const score = (g) => parts[g * n + ((k + n - 1) % n)] + parts[g * n + k] + parts[g * n + ((k + 1) % n)];
      const scores = Array.from({ length: count }, (_, g) => score(g));
      return scores.map((_, g) => g).sort((a, b) => scores[b] - scores[a]);
    });
    return { of: this.weightSlices, orders };
  }

  /**
   * Un puesto alto en una generación puede ser suerte con las escenas que tocaron: los mejores pasan un
   * examen aparte, más largo, y se ordenan por lo que aguantan de media.
   */
  async #examine() {
    const count = this.elites.length / this.population.genomeSize;
    const { table, totals } = await this.#compete(this.elites, count, EXAM_SCENES[this.phase], this.seed ^ 0x5bd1e995);
    return { order: Array.from({ length: count }, (_, i) => i).sort((a, b) => table[b] - table[a]), totals };
  }

  /** IA lista para guardar o para correr contra ella. No llamar con una generación en curso. */
  async toModel(name) {
    if (!this.elites) return null;
    const { phase, generation, history } = this, { order: ranked, totals } = await this.#examine();
    const order = ranked.slice(0, SAVED_RACERS);
    const racers = this.#racers(order), levels = rateLevels(this.track, racers), minutes = (totals.runs * (PHASES[phase].seconds ?? 0)) / 60 || 1;
    return createRaceModel({
      name, track: this.track, reward: this.reward, generation, phase, history: history.toJSON(), racers, count: order.length, levels,
      stats: {
        lap: levels.at(-1).lap,
        contactsPerMinute: totals.contacts / minutes,
        faultPerMinute: totals.fault / minutes,
        overtakesPerMinute: totals.overtakes / minutes,
      },
    });
  }
}
