#!/usr/bin/env node
/**
 * Entrenamiento sin interfaz, al máximo de CPU. Guarda en data/models, donde lo lee el juego.
 *
 *   node tools/train.mjs --track valle --generations 500 --population 300 --name "IA nocturna"
 *   node tools/train.mjs --resume ia-xxxx --generations 500
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EvaluatorPool } from '../src/ai/pool.js';
import { Trainer } from '../src/ai/trainer.js';
import { TRACK_DEFS } from '../src/sim/tracks.js';
import { nodeWorker } from './node-pool.mjs';

const { values: args } = parseArgs({
  options: {
    track: { type: 'string' },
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

const pool = new EvaluatorPool(nodeWorker, +args.workers);
const trainer = new Trainer({ trackDef, pool, populationSize: +args.population, seed: +args.seed, model });
console.log(`${trackDef.name}: ${trainer.track.length.toFixed(0)} m · población ${args.population} · ${pool.size} hilos · semilla ${args.seed}`);

const total = +args.generations, started = performance.now();
for (let i = 1; i <= total; i++) {
  const g = await trainer.runGeneration();
  if (i === 1 || i === total || i % Math.max(1, Math.round(total / 20)) === 0) {
    console.log(
      `gen ${String(g.generation).padStart(5)} · mejor ${g.bestTime ? `${g.bestTime.toFixed(3)} s` : `${(g.bestProgress * 100).toFixed(0)} % de pista`}` +
      ` · recompensa ${g.bestFitness.toFixed(0)} (media ${g.meanFitness.toFixed(0)}) · acaban ${(g.finishRate * 100).toFixed(0)} %`,
    );
  }
}
console.log(`${(total / ((performance.now() - started) / 1000)).toFixed(1)} generaciones/s`);

if (!args['no-save']) {
  const saved = trainer.toModel(args.name ?? model?.name ?? `IA ${trackDef.name} g${trainer.generation}`);
  if (args.id) saved.id = args.id;
  mkdirSync(modelsDir, { recursive: true });
  const file = new URL(`${saved.id}.json`, modelsDir);
  writeFileSync(file, JSON.stringify(saved));
  console.log(`Guardado en ${fileURLToPath(file)}`);
}
pool.dispose();
