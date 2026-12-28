#!/usr/bin/env node
/**
 * Entrenamiento sin interfaz, al máximo de CPU. Guarda en data/models, donde lo lee el juego.
 *
 *   node tools/train.mjs --track valle --generations 500 --population 300 --name "IA nocturna"
 *   node tools/train.mjs --track valle --car turismo-fwd --generations 500
 *   node tools/train.mjs --resume ia-xxxx --generations 500
 *
 * En los circuitos de carrera entrena pilotos de carrera, por fases. `--resume` admite tanto uno de
 * ellos como una IA de contrarreloj, que se usa de punto de partida:
 *
 *   node tools/train.mjs --track ribera --generations 900 --name "Parrilla"
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EvaluatorPool } from '../src/ai/pool.js';
import { PHASES } from '../src/ai/racing/race-evaluator.js';
import { RaceTrainer } from '../src/ai/racing/race-trainer.js';
import { Trainer } from '../src/ai/trainer.js';
import { buildTrack } from '../src/sim/track.js';
import { GRID_RACE, TRACK_DEFS } from '../src/sim/tracks.js';
import { DEFAULT_VEHICLE, VEHICLES } from '../src/sim/vehicles.js';
import { nodeWorker } from './node-pool.mjs';

const { values: args } = parseArgs({
  options: {
    track: { type: 'string' },
    car: { type: 'string' },
    generations: { type: 'string', default: '300' },
    population: { type: 'string', default: '300' },
    workers: { type: 'string', default: String(Math.max(availableParallelism() - 1, 1)) },
    seed: { type: 'string', default: String(Date.now() % 1e9) },
    name: { type: 'string' },
    id: { type: 'string' },
    resume: { type: 'string' },
    'no-save': { type: 'boolean', default: false },
  },
});

const modelsDir = new URL('../data/models/', import.meta.url);
const model = args.resume ? JSON.parse(readFileSync(new URL(`${args.resume}.json`, modelsDir), 'utf8')) : null;
const trackId = args.track ?? model?.trackId ?? TRACK_DEFS[0].id;
const trackDef = TRACK_DEFS.find((t) => t.id === trackId);
if (!trackDef) {
  console.error(`Circuito desconocido "${trackId}". Disponibles: ${TRACK_DEFS.map((t) => t.id).join(', ')}`);
  process.exit(1);
}

const carId = args.car ?? model?.vehicleId ?? DEFAULT_VEHICLE.id, vehicle = VEHICLES.find((v) => v.id === carId);
if (!vehicle) {
  console.error(`Coche desconocido "${carId}". Disponibles: ${VEHICLES.map((v) => v.id).join(', ')}`);
  process.exit(1);
}

const pool = new EvaluatorPool(nodeWorker, +args.workers);
const racing = trackDef.mode === GRID_RACE;
const trainer = new (racing ? RaceTrainer : Trainer)({ track: buildTrack(trackDef, vehicle), pool, populationSize: +args.population, seed: +args.seed, model });
console.log(`${trackDef.name} · ${vehicle.name}: ${trainer.track.length.toFixed(0)} m · población ${args.population} · ${pool.size} hilos · semilla ${args.seed}`);

const total = +args.generations, started = performance.now();
for (let i = 1; i <= total; i++) {
  const g = await trainer.runGeneration();
  const report = i === 1 || i === total || i % Math.max(1, Math.round(total / 20)) === 0;
  if (report && racing) {
    console.log(
      `gen ${String(g.generation).padStart(5)} · ${PHASES[g.phase].label} · recompensa ${g.bestFitness.toFixed(0)} (media ${g.meanFitness.toFixed(0)})` +
      ` · toques ${g.contactsPerMinute.toFixed(2)}/min · adelantamientos ${g.overtakesPerMinute.toFixed(2)}/min`,
    );
  } else if (report) {
    console.log(
      `gen ${String(g.generation).padStart(5)} · mejor ${g.bestTime ? `${g.bestTime.toFixed(3)} s` : `${(g.bestProgress * 100).toFixed(0)} % de pista`}` +
      ` · recompensa ${g.bestFitness.toFixed(0)} (media ${g.meanFitness.toFixed(0)}) · acaban ${(g.finishRate * 100).toFixed(0)} %`,
    );
  }
}
console.log(`${(total / ((performance.now() - started) / 1000)).toFixed(1)} generaciones/s`);

if (!args['no-save']) {
  const saved = await trainer.toModel(args.name ?? model?.name ?? `IA ${trackDef.name} ${vehicle.name} g${trainer.generation}`);
  if (args.id) saved.id = args.id;
  mkdirSync(modelsDir, { recursive: true });
  const file = new URL(`${saved.id}.json`, modelsDir);
  writeFileSync(file, JSON.stringify(saved));
  console.log(`Guardado en ${fileURLToPath(file)}`);
}
pool.dispose();
