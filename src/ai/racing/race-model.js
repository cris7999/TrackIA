import { decodeFloats, encodeFloats, newId } from '../../sim/ghost.js';
import { guideShape, guideSize, knotCount } from './guide.js';
import { TRAFFIC_SHAPE, TRAFFIC_SIZE } from './race-driver.js';

/** Los modelos de carrera llevan su propio `kind`: los menús de contrarreloj no los ven, y viceversa. */
export const RACE_KIND = 'race-model';
/** 2 = el ritmo es una trazada con su perfil de velocidad (`guide.js`); en el 1 era una red, y no se puede convertir. */
export const RACE_FORMAT = 2;
const shapeFor = (knots) => [...guideShape(knots), ...TRAFFIC_SHAPE];

/**
 * @param racers pilotos completos (ritmo + tráfico) seguidos, de mejor a peor. En una carrera cada
 * rival usa uno distinto, así no conducen todos igual.
 */
export function createRaceModel({ name, track, reward, generation, phase, history, racers, count, levels, stats }) {
  return {
    format: RACE_FORMAT,
    kind: RACE_KIND,
    id: newId('carrera'),
    name,
    trackId: track.id,
    trackHash: track.hash,
    vehicleId: track.vehicle.id,
    shape: shapeFor(knotCount(track)),
    generation,
    phase,
    time: stats.lap,
    levels, // prudencia y vuelta de cada nivel de dificultad (ver `rateLevels`)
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
  isRaceModel(model) && model.format === RACE_FORMAT && String(model.shape) === String(shapeFor(model.shape[1]));

/** @returns {{racers: Float32Array, count: number, size: number, knots: number, levels: ReturnType<import('./crew.js').rateLevels>}} */
export function modelRacers(model) {
  if (!isRaceCompatible(model)) throw new Error(`«${model.name}» no es una IA de carrera compatible`);
  const racers = decodeFloats(model.elites);
  const knots = model.shape[1], size = guideSize(knots) + TRAFFIC_SIZE;
  if (racers.length !== model.eliteCount * size) throw new Error(`«${model.name}» está dañado`);
  return { racers, count: model.eliteCount, size, knots, levels: model.levels };
}
