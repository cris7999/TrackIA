/** Generador pseudoaleatorio con semilla (mulberry32): entrenamientos reproducibles. */
export function createRng(seed) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = 0, hasSpare = false;
  const gaussian = () => {
    if (hasSpare) { hasSpare = false; return spare; }
    let u, v, q;
    do { u = uniform() * 2 - 1; v = uniform() * 2 - 1; q = u * u + v * v; } while (q >= 1 || q === 0);
    const m = Math.sqrt((-2 * Math.log(q)) / q);
    spare = v * m; hasSpare = true;
    return u * m;
  };
  return { uniform, gaussian };
}

export const GA = Object.freeze({
  eliteFraction: 0.04, //    pasan intactos a la siguiente generación
  parentFraction: 0.2, //    solo se reproduce el mejor 20 %
  crossoverRate: 0.3,
  immigrantFraction: 0.02, // genomas nuevos, para no perder diversidad
  minSigma: 0.004, //        cada hijo sortea su intensidad de mutación entre ambos
  maxSigma: 0.4, //          extremos: unos exploran y otros afinan a la vez
  initSigma: 0.6,
  islandSize: 50, //         la población se divide en islas que evolucionan por separado...
  maxIslands: 6,
  migrateEvery: 15, //       ...y cada N generaciones la peor se repuebla desde la mejor
});

/** Población guardada en un único Float32Array (genoma tras genoma). */
export class Population {
  constructor(size, genomeSize, rng) {
    this.size = size;
    this.genomeSize = genomeSize;
    this.rng = rng;
    this.genomes = new Float32Array(size * genomeSize);
    this.next = new Float32Array(size * genomeSize);
    this.islandTotal = islandCount(size);
    this.breedings = 0;
    for (let g = 0; g < size; g++) this.#randomize(this.genomes, g);
  }

  #randomize(target, g) {
    const base = g * this.genomeSize;
    for (let i = 0; i < this.genomeSize; i++) target[base + i] = this.rng.gaussian() * GA.initSigma;
  }

  /** Copia el genoma `g` en `target`, a partir de la posición `at`. */
  copyGenome(g, target, at) {
    target.set(this.genomes.subarray(g * this.genomeSize, (g + 1) * this.genomeSize), at);
  }

  /**
   * Crea la siguiente generación (que puede tener otro tamaño). Cada isla solo cruza a sus
   * propios miembros: si una se estanca en una mala estrategia, las demás siguen buscando.
   * @param {ArrayLike<number>} order índices de la población actual, de mejor a peor
   * @param {boolean} restart vacía la peor isla y la llena de genomas nuevos (ver `Trainer`)
   */
  breed(order, nextSize = this.size, restart = false) {
    const n = this.genomeSize;
    if (this.next.length !== nextSize * n) this.next = new Float32Array(nextSize * n);

    const islands = this.islandTotal;
    const members = Array.from({ length: islands }, () => []);
    for (const g of order) members[Math.min(Math.floor((g * islands) / this.size), islands - 1)].push(g);
    const migrate = ++this.breedings % GA.migrateEvery === 0;
    if (islands > 1 && (restart || migrate)) {
      // `order` va de mejor a peor: la isla cuyo líder aparece más tarde es la peor.
      const rank = members.map((m) => order.indexOf(m[0]));
      const best = rank.indexOf(Math.min(...rank)), worst = rank.indexOf(Math.max(...rank));
      members[worst] = restart ? [] : members[best];
    }

    const nextIslands = islandCount(nextSize);
    for (let k = 0; k < nextIslands; k++) {
      const from = Math.ceil((k * nextSize) / nextIslands);
      const to = Math.ceil(((k + 1) * nextSize) / nextIslands);
      this.#breedIsland(members[k % islands], from, to);
    }
    const previous = this.genomes;
    this.genomes = this.next;
    this.next = previous;
    this.size = nextSize;
    this.islandTotal = nextIslands;
  }

  #breedIsland(ranked, from, to) {
    const { genomes, next, genomeSize: n, rng } = this;
    const size = to - from;
    const elites = Math.min(Math.max(1, Math.round(size * GA.eliteFraction)), ranked.length);
    const parents = Math.min(Math.max(3, Math.round(ranked.length * GA.parentFraction)), ranked.length);
    const immigrants = Math.round(size * GA.immigrantFraction);
    const logMin = Math.log(GA.minSigma), logMax = Math.log(GA.maxSigma);
    // u² favorece a los mejores padres sin excluir al resto.
    const pickParent = () => ranked[Math.floor(rng.uniform() ** 2 * parents)] * n;

    for (let g = from; g < to; g++) {
      const at = g * n;
      if (ranked.length === 0) {
        this.#randomize(next, g);
        continue;
      }
      if (g < from + elites) {
        const e = ranked[g - from];
        next.set(genomes.subarray(e * n, (e + 1) * n), at);
        continue;
      }
      if (g >= to - immigrants) {
        this.#randomize(next, g);
        continue;
      }
      const a = pickParent();
      const b = rng.uniform() < GA.crossoverRate ? pickParent() : a;
      const sigma = Math.exp(logMin + (logMax - logMin) * rng.uniform());
      const rate = 0.05 + 0.95 * rng.uniform() ** 2;
      for (let i = 0; i < n; i++) {
        let w = genomes[(b !== a && rng.uniform() < 0.5 ? b : a) + i];
        if (rng.uniform() < rate) w += rng.gaussian() * sigma;
        next[at + i] = w;
      }
    }
  }

  /** Sustituye la población por los genomas dados (de mejor a peor) más mutaciones suyas. */
  seedFrom(elites, count) {
    const size = this.size;
    this.genomes = Float32Array.from(elites);
    this.size = count;
    this.islandTotal = 1;
    this.breed(Array.from({ length: count }, (_, i) => i), size);
  }
}

const islandCount = (size) => Math.min(Math.max(Math.floor(size / GA.islandSize), 1), GA.maxIslands);
