import { RESULT } from './evaluator.js';
import { GENOME_SIZE } from './driver.js';

/** Fábrica de workers del navegador; `tools/node-pool.mjs` ofrece la equivalente en Node. */
export function browserWorker() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  return {
    post: (message, transfer) => worker.postMessage(message, transfer),
    onMessage: (fn) => { worker.onmessage = (e) => fn(e.data); },
    onError: (fn) => { worker.onerror = (e) => fn(new Error(e.message || 'Fallo en un worker')); },
    terminate: () => worker.terminate(),
  };
}

/** Reparte la evaluación de una población entre varios hilos. */
export class EvaluatorPool {
  constructor(createWorker, size) {
    this.createWorker = createWorker;
    this.workers = [];
    this.pending = new Map(); // job → {resolve, reject}
    this.nextJob = 0;
    this.config = null;
    this.resize(size);
  }

  get size() { return this.workers.length; }

  resize(size) {
    while (this.workers.length < size) {
      const worker = this.createWorker();
      worker.jobs = new Set();
      worker.onMessage((message) => {
        worker.jobs.delete(message.job);
        this.pending.get(message.job)?.resolve(message);
        this.pending.delete(message.job);
      });
      worker.onError((error) => {
        for (const job of worker.jobs) {
          this.pending.get(job)?.reject(error);
          this.pending.delete(job);
        }
        worker.jobs.clear();
      });
      if (this.config) worker.post(this.config);
      this.workers.push(worker);
    }
    // Se retiran solo los ociosos; llamar entre generaciones.
    while (this.workers.length > size) this.workers.pop().terminate();
  }

  /** @param discipline 'carrera' prepara a los workers para mangas en grupo (ver `racing/`) */
  configure(track, reward, discipline = 'contrarreloj') {
    this.config = { type: 'configure', trackDef: track.def, vehicleId: track.vehicle.id, discipline, reward: { ...reward } };
    for (const worker of this.workers) worker.post(this.config);
  }

  /**
   * @returns {Promise<{results: Float32Array, chunks: {from:number,count:number,poses:Float32Array|null}[]}>}
   */
  async evaluate(genomes, count, record) {
    const share = Math.ceil(count / this.workers.length);
    const jobs = [];
    for (let w = 0, from = 0; from < count; w++, from += share) {
      const n = Math.min(share, count - from);
      const slice = genomes.slice(from * GENOME_SIZE, (from + n) * GENOME_SIZE);
      jobs.push(this.#send(this.workers[w], { genomes: slice, count: n, record }, [slice.buffer])
        .then(({ results, poses }) => ({ from, count: n, results, poses })));
    }
    const chunks = await Promise.all(jobs);
    const results = new Float32Array(count * RESULT.STRIDE);
    for (const chunk of chunks) results.set(chunk.results, chunk.from * RESULT.STRIDE);
    return { results, chunks };
  }

  /**
   * Mangas de la IA de carrera: todos los hilos reciben la población entera (compiten entre sí) y
   * cada uno corre una parte de las mangas.
   * @returns {Promise<Float32Array>} resultados de todas, en orden
   */
  async race(task, heats) {
    const share = Math.ceil(heats / this.workers.length), jobs = [];
    for (let w = 0, from = 0; from < heats; w++, from += share) {
      jobs.push(this.#send(this.workers[w], { ...task, from, to: Math.min(from + share, heats) }, []));
    }
    const parts = (await Promise.all(jobs)).map((job) => job.results);
    const results = new Float32Array(parts.reduce((n, part) => n + part.length, 0));
    let at = 0;
    for (const part of parts) { results.set(part, at); at += part.length; }
    return results;
  }

  #send(worker, message, transfer) {
    const job = this.nextJob++;
    return new Promise((resolve, reject) => {
      this.pending.set(job, { resolve, reject });
      worker.jobs.add(job);
      worker.post({ type: 'evaluate', job, ...message }, transfer);
    });
  }

  dispose() {
    for (const worker of this.workers) worker.terminate();
    this.workers.length = 0;
    this.pending.clear();
  }
}
