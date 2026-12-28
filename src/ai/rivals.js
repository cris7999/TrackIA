import { belongsTo, isCompatible } from './model.js';

/**
 * Todas las vueltas de IA conocidas en un circuito con un mismo coche, de la más rápida a la más lenta.
 * @param models modelos ligeros (los de las listas)
 * @param retimed Map id → vueltas recalculadas, para modelos cuyos tiempos son de otra física
 * @returns {{modelId:string, lap:number, name:string, generation:number, time:number}[]}
 */
export function collectLaps(models, track, retimed = new Map()) {
  const entries = [];
  for (const model of models) {
    if (!belongsTo(model, track) || !isCompatible(model)) continue;
    const laps = model.trackHash === track.hash ? model.laps : retimed.get(model.id) ?? [];
    laps.forEach(({ generation, time }, lap) => {
      const final = lap === laps.length - 1;
      if (time > 0) entries.push({ modelId: model.id, lap, name: model.name, generation, time, final });
    });
  }
  // Un modelo y otro guardado más tarde comparten vueltas: se deja la que da nombre a un modelo.
  entries.sort((a, b) => a.time - b.time || b.final - a.final);
  return entries.filter((e, i) => i === 0 || e.time - entries[i - 1].time > 5e-4);
}

/** Modelos cuyos tiempos hay que recalcular antes de poder compararlos. */
export const staleModels = (models, track) =>
  models.filter((m) => belongsTo(m, track) && isCompatible(m) && m.trackHash !== track.hash);

/** Vueltas a menos de `margin` segundos de `time`, de la más parecida a la menos. */
export function closestLaps(laps, time, margin = Infinity) {
  return laps
    .filter((l) => Math.abs(l.time - time) <= margin)
    .sort((a, b) => Math.abs(a.time - time) - Math.abs(b.time - time));
}

/** "Campeona", o "Campeona · gen. 76" si es una vuelta intermedia de su entrenamiento. */
export const lapLabel = (lap) => (lap.final ? lap.name : `${lap.name} · gen. ${lap.generation}`);
