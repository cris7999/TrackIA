const MAX_POINTS = 600;

/**
 * Serie de métricas con memoria acotada: al llenarse descarta uno de cada dos puntos y
 * pasa a muestrear con el doble de separación. Sirve igual para 100 que para 100 000 gen.
 */
export class History {
  constructor(saved) {
    this.stride = saved?.stride ?? 1;
    this.points = saved?.points ?? []; // [generación, mejor, media, tasa de finalización, tiempo|0]
  }

  push(generation, best, mean, finishRate, time) {
    const point = [generation, Math.round(best), Math.round(mean), +finishRate.toFixed(3), +time.toFixed(3)];
    const last = this.points.at(-1);
    if (last && generation - last[0] < this.stride) return;
    this.points.push(point);
    if (this.points.length > MAX_POINTS) {
      this.points = this.points.filter((_, i) => i % 2 === 0);
      this.stride *= 2;
    }
  }

  toJSON() { return { stride: this.stride, points: this.points }; }
}
