import { getVehicle, vehicleIdOf } from '../sim/vehicles.js';
import { createRecordedGhost, encodeFloats, decodeFloats, isGhostValid, newId } from '../sim/ghost.js';
import { NET_SHAPE, GENOME_SIZE } from './driver.js';
import { Evaluator } from './evaluator.js';
import { DEFAULT_REWARD } from './fitness.js';

/** 3: sensores de bloqueo, patinaje y peralte. */
export const MODEL_FORMAT = 3;

/**
 * Modelo guardable: los mejores genomas (para seguir entrenando), la vuelta del campeón y el
 * archivo de vueltas, que guarda solo la red de cada una: el fantasma se recalcula en milisegundos.
 */
export function createModel({ name, track, reward, generation, history, elites, count, ghost, laps }) {
  const lapGenomes = new Float32Array(laps.length * GENOME_SIZE);
  laps.forEach((lap, i) => lapGenomes.set(lap.genome, i * GENOME_SIZE));
  return {
    format: MODEL_FORMAT,
    kind: 'model',
    id: newId('ia'),
    name,
    trackId: track.id,
    trackHash: track.hash,
    vehicleId: track.vehicle.id,
    shape: NET_SHAPE,
    generation,
    time: ghost.finished ? ghost.time : 0,
    progress: Math.min(ghost.progress / track.length, 1),
    savedAt: new Date().toISOString(),
    laps: laps.map(({ generation: g, time }) => ({ generation: g, time })),
    reward,
    history,
    eliteCount: count,
    elites: encodeFloats(elites),
    lapGenomes: encodeFloats(lapGenomes),
    ghost: ghost.finished ? createRecordedGhost({ track, name, source: 'ai', ...ghost }) : null,
  };
}

/** ¿Se entrenó en este circuito y con este coche? */
export const belongsTo = (model, track) => model.trackId === track.id && vehicleIdOf(model) === track.vehicle.id;
/** "Turismo FWD": nombre del coche con el que aprendió. */
export const vehicleNameOf = (model) => getVehicle(vehicleIdOf(model)).name;

/** Sirve tanto para un modelo completo como para su versión ligera de las listas. */
export const isCompatible = (model) => model.format === MODEL_FORMAT && String(model.shape) === String(NET_SHAPE);

function assertCompatible(model) {
  if (!isCompatible(model)) throw new Error(`«${model.name}» es de una versión anterior de la física y no se puede usar`);
}

export function modelElites(model) {
  assertCompatible(model);
  const genomes = decodeFloats(model.elites);
  if (genomes.length !== model.eliteCount * GENOME_SIZE) throw new Error(`«${model.name}» está dañado`);
  return { genomes, count: model.eliteCount };
}

export function modelLaps(model) {
  assertCompatible(model);
  const genomes = decodeFloats(model.lapGenomes);
  return model.laps.map((lap, i) => ({ ...lap, genome: genomes.slice(i * GENOME_SIZE, (i + 1) * GENOME_SIZE) }));
}

const evaluatorFor = (model, track) => new Evaluator(track, { ...DEFAULT_REWARD, ...model.reward });

/**
 * Fantasma de una IA en el circuito dado (y con el coche de ese circuito): su mejor vuelta o, con `lap`,
 * una archivada. Usa la grabación si sigue siendo válida; si no, hace conducir a la red. `null` si no llega a meta.
 */
export function ghostFromModel(model, track, lap = -1) {
  if (lap < 0 && model.ghost && isGhostValid(model.ghost, track)) return { ...model.ghost, id: model.id, name: model.name };
  const genome = lap < 0 ? modelElites(model).genomes : modelLaps(model)[lap].genome;
  const run = evaluatorFor(model, track).recordGhost(genome);
  if (!run.finished) return null;
  return { ...createRecordedGhost({ track, name: model.name, source: 'ai', ...run }), id: lap < 0 ? model.id : `${model.id}#${lap}` };
}

/** Vuelve a cronometrar las vueltas archivadas con la física actual (0 = ya no acaba). */
export function retimeLaps(model, track) {
  const evaluator = evaluatorFor(model, track);
  return modelLaps(model).map(({ generation, genome }) => {
    const run = evaluator.simulate(genome, 0);
    return { generation, time: run.finished ? run.time : 0 };
  });
}
