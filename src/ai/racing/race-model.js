import { decodeFloats, encodeFloats, newId } from '../../sim/ghost.js';
import { NET_SHAPE } from '../driver.js';
import { RACER_SIZE, TRAFFIC_SHAPE } from './race-driver.js';

/** Los modelos de carrera llevan su propio `kind`: los menús de contrarreloj no los ven, y viceversa. */
export const RACE_KIND = 'race-model';
export const RACE_FORMAT = 1;
const SHAPE = [...NET_SHAPE, ...TRAFFIC_SHAPE];

/**
 * @param racers pilotos completos (ritmo + tráfico) seguidos, de mejor a peor. En una carrera cada
 * rival usa uno distinto, así no conducen todos igual.
 */
export function createRaceModel({ name, track, reward, generation, phase, history, racers, count, stats }) {
  return {
    format: RACE_FORMAT,
    kind: RACE_KIND,
    id: newId('carrera'),
    name,
    trackId: track.id,
    trackHash: track.hash,
    vehicleId: track.vehicle.id,
    shape: SHAPE,
    generation,
    phase,
    time: stats.lap,
    stats,
    savedAt: new Date().toISOString(),
    reward,
    history,
    eliteCount: count,
    elites: encodeFloats(racers),
  };
}

export const isRaceModel = (model) => model.kind === RACE_KIND;
export const isRaceCompatible = (model) =>
  isRaceModel(model) && model.format === RACE_FORMAT && String(model.shape) === String(SHAPE);

/** @returns {{racers: Float32Array, count: number}} */
export function modelRacers(model) {
  if (!isRaceCompatible(model)) throw new Error(`«${model.name}» no es una IA de carrera compatible`);
  const racers = decodeFloats(model.elites);
  if (racers.length !== model.eliteCount * RACER_SIZE) throw new Error(`«${model.name}» está dañado`);
  return { racers, count: model.eliteCount };
}
