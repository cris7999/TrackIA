import { ghostFromModel, retimeLaps } from '../ai/model.js';
import { collectLaps, lapLabel, staleModels } from '../ai/rivals.js';
import { openGhost } from '../sim/ghost.js';
import { GHOST_COLORS, RECORD_COLOR } from '../render/ghost-cars.js';

/**
 * Prepara duelos: qué vueltas de IA hay en cada circuito y sus fantasmas listos para correr.
 * Los métodos `against…` devuelven las opciones con las que se entra en `RaceMode`.
 */
export class Duels {
  constructor(store) {
    this.store = store;
    this.retimed = new Map(); // huella del circuito → Map(id de modelo → vueltas)
  }

  /** Vueltas de IA del circuito con el coche elegido, de la más rápida a la más lenta. */
  laps(track) { return collectLaps(this.store.models, track, this.retimed.get(track.hash)); }

  /** Recalcula los tiempos de los modelos guardados con otra física. Barato si no hay ninguno. */
  async prepare(track) {
    const known = this.retimed.get(track.hash) ?? new Map();
    this.retimed.set(track.hash, known);
    for (const { id } of staleModels(this.store.models, track)) {
      if (!known.has(id)) known.set(id, retimeLaps(await this.store.loadModel(id), track));
    }
  }

  async lapGhost(track, lap) {
    const ghost = ghostFromModel(await this.store.loadModel(lap.modelId), track, lap.lap);
    if (!ghost) throw new Error(`«${lapLabel(lap)}» no llega a la meta con la física actual`);
    return { ...openGhost(ghost), name: lapLabel(lap) };
  }

  async againstRecord(track) {
    const ghost = openGhost(await this.store.loadGhost(this.store.record(track).id));
    return { ghosts: [{ ...ghost, name: 'Tu récord', color: RECORD_COLOR }], duel: { kind: 'record' } };
  }

  /** @param lap una de las entradas de `laps` */
  async againstLap(track, lap) {
    return { ghosts: [{ ...await this.lapGhost(track, lap), color: GHOST_COLORS[0] }], duel: { kind: 'ai', lap } };
  }

  /** La siguiente vuelta de IA que supera a `time`, para ir subiendo de nivel. */
  nextFaster(track, time) {
    return this.laps(track).filter((l) => l.time < time - 1e-3).at(-1) ?? null;
  }
}
