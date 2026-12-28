import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACK_DEFS } from '../src/sim/tracks.js';
import { buildTrack } from '../src/sim/track.js';
import { DEFAULT_REWARD, scoreRun, timeLimit } from '../src/ai/fitness.js';
import { RESULT } from '../src/ai/evaluator.js';
import { EvaluatorPool } from '../src/ai/pool.js';
import { Trainer } from '../src/ai/trainer.js';
import { MODEL_FORMAT, ghostFromModel, retimeLaps } from '../src/ai/model.js';
import { NET_SHAPE } from '../src/ai/driver.js';
import { closestLaps, collectLaps, lapLabel, staleModels } from '../src/ai/rivals.js';
import { STRIDE } from '../src/sim/recording.js';
import { History } from '../src/ai/history.js';
import { nodeWorker } from '../tools/node-pool.mjs';

const trackDef = TRACK_DEFS[0];

async function withPool(size, fn) {
  const pool = new EvaluatorPool(nodeWorker, size);
  try { return await fn(pool); } finally { pool.dispose(); }
}

test('acabar siempre puntúa más que no acabar, y antes más que después', () => {
  const track = buildTrack(trackDef), base = { shoulderTime: 0, jitter: 0 };
  const limit = timeLimit(track, DEFAULT_REWARD);
  const almost = scoreRun({ ...base, progress: track.length * 0.999, finished: false, time: 15 }, track, DEFAULT_REWARD);
  const slow = scoreRun({ ...base, progress: track.length, finished: true, time: limit }, track, DEFAULT_REWARD);
  const fast = scoreRun({ ...base, progress: track.length, finished: true, time: 25 }, track, DEFAULT_REWARD);
  assert.ok(almost < slow && slow < fast);
});

test('el resultado no depende del número de hilos', async () => {
  const trainWith = (workers) => withPool(workers, async (pool) => {
    const trainer = new Trainer({ trackDef, pool, populationSize: 60, seed: 7 });
    let last;
    for (let i = 0; i < 6; i++) last = await trainer.runGeneration();
    return Array.from(last.results);
  });
  assert.deepEqual(await trainWith(1), await trainWith(3));
});

test('aprende a completar el circuito, y se guarda, carga y continúa', async () => {
  await withPool(4, async (pool) => {
    const trainer = new Trainer({ trackDef, pool, populationSize: 300, seed: 1 });
    let best = -Infinity;
    for (let i = 0; i < 80; i++) {
      const g = await trainer.runGeneration();
      assert.ok(g.bestFitness >= best - 1e-3, 'el elitismo no debe perder al campeón');
      best = g.bestFitness;
    }
    assert.ok(trainer.last.bestTime > 0, 'ningún coche ha terminado en 80 generaciones');

    const model = JSON.parse(JSON.stringify(trainer.toModel('Prueba')));
    assert.ok(Math.abs(model.time - trainer.last.bestTime) < 1e-3);

    // Guardar mientras otra generación está en vuelo devuelve la última completa.
    const inFlight = trainer.runGeneration();
    assert.equal(trainer.toModel('En vuelo').elites, model.elites);
    await inFlight;

    const resumed = new Trainer({ trackDef, pool, populationSize: 120, seed: 2, model });
    const next = await resumed.runGeneration();
    assert.equal(next.generation, model.generation + 1);
    assert.ok(next.bestFitness >= best - 1e-3, 'al cargar se pierde nivel');

    // Cambiar el tamaño de la población en marcha.
    resumed.populationSize = 300;
    assert.equal((await resumed.runGeneration()).size, 300);

    // El fantasma guardado y el recalculado por la red son la misma vuelta.
    const stored = ghostFromModel(model, trackDef);
    const recomputed = ghostFromModel({ ...model, ghost: null }, trackDef);
    assert.equal(stored.time, recomputed.time);
    assert.equal(stored.data, recomputed.data);

    // Archivo de vueltas: de más lenta a más rápida, la última es la del campeón y todas se reproducen.
    assert.ok(model.laps.length > 1);
    assert.equal(model.laps.at(-1).time, model.time);
    model.laps.forEach(({ time }, i) => {
      if (i) assert.ok(time < model.laps[i - 1].time);
      assert.ok(Math.abs(ghostFromModel(model, trackDef, i).time - time) < 1e-3);
    });
    retimeLaps(model, trackDef).forEach((lap, i) => assert.ok(Math.abs(lap.time - model.laps[i].time) < 1e-3));
  });
});

test('las trayectorias empaquetadas coinciden con las muestras declaradas', async () => {
  await withPool(3, async (pool) => {
    const trainer = new Trainer({ trackDef, pool, populationSize: 50, seed: 3 });
    const { results, chunks } = await trainer.runGeneration({ record: true });
    for (const { from, count, poses } of chunks) {
      let samples = 0;
      for (let g = from; g < from + count; g++) samples += results[g * RESULT.STRIDE + RESULT.samples];
      assert.equal(poses.length, samples * STRIDE);
    }
  });
});

test('emparejamiento: elige la IA de tiempo más cercano y respeta el margen', () => {
  const track = buildTrack(trackDef);
  const model = (id, times, extra = {}) => ({
    id, name: id, format: MODEL_FORMAT, shape: NET_SHAPE, trackId: track.id, trackHash: track.hash,
    laps: times.map((time, i) => ({ time, generation: (i + 1) * 10 })), ...extra,
  });
  const stale = model('vieja', [24.9], { trackHash: 'otra' });
  const models = [
    model('A', [30, 25, 21]), model('B', [30, 27]), stale,
    model('de otro circuito', [25.1], { trackId: 'costa' }), model('formato antiguo', [25.05], { format: 1 }),
  ];
  const laps = collectLaps(models, track);
  assert.deepEqual(laps.map((l) => l.time), [21, 25, 27, 30]);
  const label = (time, margin) => closestLaps(laps, time, margin).map(lapLabel);
  assert.equal(label(25.6)[0], 'A · gen. 20');
  assert.equal(label(26.5)[0], 'B');
  assert.deepEqual(label(23, 0.5), []);
  assert.deepEqual(staleModels(models, track), [stale]);
  // Un modelo con tiempos de otra física entra cuando se le recalculan.
  const retimed = new Map([['vieja', [{ time: 24.4, generation: 5 }]]]);
  assert.equal(closestLaps(collectLaps(models, track, retimed), 24.5)[0].name, 'vieja');
});

test('el historial no crece sin límite y conserva el principio', () => {
  const history = new History();
  for (let g = 1; g <= 20000; g++) history.push(g, g, g, 0.5, 20);
  assert.ok(history.points.length <= 600);
  assert.equal(history.points[0][0], 1);
  assert.ok(history.points.at(-1)[0] > 19000);
});
