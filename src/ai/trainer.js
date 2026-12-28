import { GENOME_SIZE } from './driver.js';
import { Evaluator, RESULT } from './evaluator.js';
import { DEFAULT_REWARD } from './fitness.js';
import { createRng, Population } from './genetic.js';
import { History } from './history.js';
import { belongsTo, createModel, modelElites, modelLaps } from './model.js';

const SAVED_ELITES = 32;
/** Se archiva una vuelta cada vez que el mejor tiempo baja al menos este porcentaje. */
const LAP_IMPROVEMENT = 0.02;
/** Mientras nadie acabe: si el mejor no avanza en N generaciones, una isla empieza de cero. */
const PATIENCE = 12;

/**
 * Bucle evolutivo: evaluar → ordenar → criar. No sabe nada de pantalla ni de hilos;
 * recibe un `pool` con `configure` y `evaluate`.
 */
export class Trainer {
  /** @param track circuito, con el coche que se va a entrenar (ver `withVehicle`) */
  constructor({ track, pool, populationSize = 200, reward = DEFAULT_REWARD, seed = Date.now(), model = null }) {
    this.track = track;
    this.pool = pool;
    this.reward = { ...DEFAULT_REWARD, ...reward };
    this.populationSize = populationSize;
    this.population = new Population(populationSize, GENOME_SIZE, createRng(seed));
    this.generation = 0;
    this.history = new History();
    this.last = null; // resumen de la última generación evaluada
    this.elites = null; // copia de sus mejores genomas: guardar es seguro aunque haya otra en curso
    this.stuckFitness = -Infinity;
    this.stuckSince = 0;
    this.laps = []; // progresión: [{generation, time, genome}], de la más lenta a la más rápida
    if (model) {
      const { genomes, count } = modelElites(model);
      this.population.seedFrom(genomes, count);
      // Un modelo de otro circuito o de otro coche aporta sus pesos, pero empieza a contar de cero.
      if (belongsTo(model, track)) {
        this.generation = model.generation;
        this.history = new History(structuredClone(model.history));
        // Los tiempos archivados solo valen si no han cambiado la física ni el trazado.
        if (model.trackHash === this.track.hash) this.laps = modelLaps(model);
      }
    }
    pool.configure(track, this.reward);
  }

  setReward(reward) {
    this.reward = { ...this.reward, ...reward };
    this.pool.configure(this.track, this.reward);
  }

  /** Evalúa una generación completa. Con `record` incluye las trayectorias para verla. */
  async runGeneration({ record = false } = {}) {
    if (this.last) this.population.breed(this.last.order, this.populationSize, this.#isStuck());
    const { genomes, size } = this.population;
    const { results, chunks } = await this.pool.evaluate(genomes, size, record);

    const { STRIDE, fitness, finished, time } = RESULT;
    const order = Array.from({ length: size }, (_, i) => i);
    order.sort((a, b) => results[b * STRIDE + fitness] - results[a * STRIDE + fitness]);
    let total = 0, finishers = 0;
    for (let g = 0; g < size; g++) {
      total += results[g * STRIDE + fitness];
      finishers += results[g * STRIDE + finished];
    }
    const top = order[0] * STRIDE;
    const summary = {
      generation: ++this.generation,
      size,
      order,
      results,
      chunks: record ? chunks : null,
      bestFitness: results[top + fitness],
      meanFitness: total / size,
      finishRate: finishers / size,
      bestTime: results[top + finished] ? results[top + time] : 0, // 0 = nadie ha acabado
      bestProgress: Math.min(results[top + RESULT.progress] / this.track.length, 1),
    };
    this.history.push(summary.generation, summary.bestFitness, summary.meanFitness, summary.finishRate, summary.bestTime);
    this.last = summary;
    this.#keepElites();
    const slowest = this.laps.at(-1)?.time ?? Infinity;
    if (summary.bestTime && summary.bestTime < slowest * (1 - LAP_IMPROVEMENT)) this.laps.push(this.#championLap());
    return summary;
  }

  /** Sin nadie en meta, insistir en la misma estrategia suele ser inútil: conviene sembrar otra. */
  #isStuck() {
    const { bestTime, bestFitness, generation } = this.last;
    if (bestTime || bestFitness > this.stuckFitness * 1.02) {
      this.stuckFitness = bestTime ? Infinity : bestFitness;
      this.stuckSince = generation;
    }
    if (bestTime || generation - this.stuckSince < PATIENCE) return false;
    this.stuckSince = generation;
    return true;
  }

  #championLap() {
    return { generation: this.generation, time: this.last.bestTime, genome: this.elites.slice(0, GENOME_SIZE) };
  }

  #keepElites() {
    const count = Math.min(SAVED_ELITES, this.population.size);
    if (this.elites?.length !== count * GENOME_SIZE) this.elites = new Float32Array(count * GENOME_SIZE);
    for (let i = 0; i < count; i++) this.population.copyGenome(this.last.order[i], this.elites, i * GENOME_SIZE);
  }

  /** Instantánea serializable de la IA actual, lista para guardar o competir contra ella. */
  toModel(name) {
    if (!this.last) return null;
    const elites = this.elites.slice(), count = elites.length / GENOME_SIZE;
    const ghost = new Evaluator(this.track, this.reward).recordGhost(elites);
    const laps = this.laps.map((lap) => ({ ...lap }));
    if (ghost.finished) {
      const last = laps.at(-1);
      if (ghost.time < last.time - 1e-3) laps.push({ ...this.#championLap(), time: ghost.time });
      else if (ghost.time < last.time + 1e-3) last.time = ghost.time; // la misma vuelta, sin redondeo de float32
    }
    return createModel({
      name, track: this.track, reward: this.reward, generation: this.generation,
      history: this.history.toJSON(), elites, count, ghost, laps,
    });
  }
}
