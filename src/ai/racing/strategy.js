const START_SIGMA = 0.3, MIN_SIGMA = 0.03;

/**
 * Estrategia evolutiva (CMA-ES separable) de la IA de carrera. En vez de conservar campeones,
 * mantiene un piloto medio, prueba variaciones a su alrededor y lo mueve hacia el promedio de las
 * que mejor resultado dan. Compitiendo en grupo eso importa por dos motivos: ganar una manga tiene
 * mucho de suerte, y promediar la cancela; y todos los rivales conducen parecido, como en la carrera
 * de verdad, en lugar de ser mutaciones que chocan con todo.
 *
 * Tiene la misma forma que `Population` (`genomes`, `size`, `breed`). El genoma 0 es siempre el
 * piloto medio.
 */
export class Strategy {
  /** @param span pesos que influyen en cada nota: menos que todos si se puntúa por trozos (ver `breed`) */
  constructor(size, mean, rng, sigma = START_SIGMA, span = mean.length) {
    const n = mean.length;
    this.genomeSize = n;
    this.span = span;
    this.rng = rng;
    this.mean = Float64Array.from(mean);
    this.sigma = sigma;
    this.scale = new Float64Array(n).fill(1); // varianza aprendida de cada peso
    this.pathC = new Float64Array(n);
    this.pathS = new Float64Array(n);
    this.expected = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n)); // largo medio de un paso al azar
    this.breedings = 0;
    this.#sample(size);
  }

  copyGenome(g, target, at) {
    target.set(this.genomes.subarray(g * this.genomeSize, (g + 1) * this.genomeSize), at);
  }

  /** Permite volver a explorar cuando cambian las reglas (otra fase). */
  widen(sigma) { this.sigma = Math.max(this.sigma, sigma); }

  #sample(size) {
    const { genomeSize: n, mean, scale, sigma, rng } = this;
    this.size = size;
    if (this.genomes?.length !== size * n) this.genomes = new Float32Array(size * n);
    this.genomes.set(mean);
    const spread = scale.map(Math.sqrt);
    for (let g = 1; g < size; g++) {
      for (let i = 0, at = g * n; i < n; i++, at++) this.genomes[at] = mean[i] + sigma * spread[i] * rng.gaussian();
    }
  }

  /**
   * @param {ArrayLike<number>} order índices de la generación actual, de mejor a peor
   * @param slices para puntuar por trozos: `of[i]`, trozo del peso i (-1 = todos), y `orders`, la clasificación de cada uno
   */
  breed(order, nextSize = this.size, slices = null) {
    const { genomeSize: n, genomes, mean, scale, pathC, pathS, sigma, span: m } = this;
    const others = (list) => Array.from(list).filter((g) => g !== 0), overall = others(order), local = slices?.orders.map(others);
    const chosen = Math.floor(overall.length / 2);
    const weights = Array.from({ length: chosen }, (_, k) => Math.log(chosen + 0.5) - Math.log(k + 1));
    const total = weights.reduce((a, b) => a + b);
    for (let k = 0; k < chosen; k++) weights[k] /= total;
    const power = 1 / weights.reduce((a, w) => a + w * w, 0);

    // Tasas de Hansen; las de la varianza, multiplicadas por (m + 2) / 3 al ser separable.
    const cs = (power + 2) / (m + power + 5), cc = (4 + power / m) / (m + 4 + (2 * power) / m);
    const damping = 1 + cs + 2 * Math.max(0, Math.sqrt((power - 1) / (m + 1)) - 1);
    const boost = (m + 2) / 3;
    const c1 = Math.min((2 / ((m + 1.3) ** 2 + power)) * boost, 0.3);
    const cm = Math.min(((2 * (power - 2 + 1 / power)) / ((m + 2) ** 2 + power)) * boost, 0.6);

    const steadyS = Math.sqrt(cs * (2 - cs) * power), steadyC = Math.sqrt(cc * (2 - cc) * power);
    let length = 0;
    for (let i = 0; i < n; i++) {
      const ranked = slices && slices.of[i] >= 0 ? local[slices.of[i]] : overall;
      let step = 0, variance = 0;
      for (let k = 0; k < chosen; k++) {
        const y = (genomes[ranked[k] * n + i] - mean[i]) / sigma;
        step += weights[k] * y;
        variance += weights[k] * y * y;
      }
      mean[i] += sigma * step;
      pathS[i] = (1 - cs) * pathS[i] + (steadyS * step) / Math.sqrt(scale[i]);
      pathC[i] = (1 - cc) * pathC[i] + steadyC * step;
      scale[i] = Math.max((1 - c1 - cm) * scale[i] + c1 * pathC[i] * pathC[i] + cm * variance, 1e-4);
      length += pathS[i] * pathS[i];
    }
    this.sigma = Math.max(sigma * Math.exp((cs / damping) * (Math.sqrt(length) / this.expected - 1)), MIN_SIGMA);
    this.breedings++;
    this.#sample(nextSize);
  }
}
