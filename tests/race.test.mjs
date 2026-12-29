import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createControls } from '../src/sim/car.js';
import { TICK_RATE } from '../src/sim/config.js';
import { overlap } from '../src/sim/contact.js';
import { GapClock, GrandPrix, MAX_CARS } from '../src/sim/grand-prix.js';
import { buildTrack } from '../src/sim/track.js';
import { VEHICLES } from '../src/sim/vehicles.js';
import { GRID_RACE, TIME_TRIAL, TRACK_DEFS, tracksFor } from '../src/sim/tracks.js';
import { DEFAULT_REWARD } from '../src/ai/fitness.js';
import { isCompatible } from '../src/ai/model.js';
import { collectLaps, staleModels } from '../src/ai/rivals.js';
import { EvaluatorPool } from '../src/ai/pool.js';
import { Trainer } from '../src/ai/trainer.js';
import { Crew, LEVELS, soloLap } from '../src/ai/racing/crew.js';
import { Guide, paceSize, sliceCount } from '../src/ai/racing/guide.js';
import { HEAT, RaceEvaluator } from '../src/ai/racing/race-evaluator.js';
import { RaceDriver, TRAFFIC_SIZE, createSeat, racerSize } from '../src/ai/racing/race-driver.js';
import { isRaceCompatible, modelRacers } from '../src/ai/racing/race-model.js';
import { RACE_REWARD, Referee } from '../src/ai/racing/race-reward.js';
import { ROOM, claim, giveRoom } from '../src/ai/racing/give-room.js';
import { Strategy } from '../src/ai/racing/strategy.js';
import { createRng } from '../src/ai/genetic.js';
import { RaceTrainer } from '../src/ai/racing/race-trainer.js';
import { TRAFFIC_INPUTS, senseTraffic } from '../src/ai/racing/traffic.js';
import { nodeWorker } from '../tools/node-pool.mjs';

const def = tracksFor(GRID_RACE)[0], track = buildTrack(def);
const PACE_SIZE = paceSize(track), RACER_SIZE = racerSize(track);
const STRAIGHT = track.length - 230; // comienzo de la recta de meta

/** Cada circuito de carrera con cada coche. */
const EVENTS = tracksFor(GRID_RACE).flatMap((d) => VEHICLES.map((vehicle) => {
  const t = buildTrack(d, vehicle);
  return { name: `${d.id} con ${vehicle.id}`, t };
}));

/** Pilotos que vienen con el juego para un circuito y un coche. */
function shipped(t) {
  const car = t.vehicle === VEHICLES[0] ? '' : `${t.vehicle.id}-`;
  const model = JSON.parse(readFileSync(new URL(`../data/models/base-${t.id}-${car}parrilla.json`, import.meta.url), 'utf8'));
  assert.equal(model.trackHash, t.hash);
  assert.equal(model.vehicleId, t.vehicle.id);
  return modelRacers(model);
}

/** Coches en la recta: [metros, lateral, velocidad, giro del morro]. */
function scene(...cars) {
  const race = new GrandPrix(track, cars.length, 9);
  race.clear();
  cars.forEach(([along, lateral, speed, turn = 0], i) => {
    race.place(i, STRAIGHT + along, lateral, speed);
    race.cars[i].heading += turn;
  });
  race.settle();
  return race;
}

/** Todos a medio gas y con el morro en la dirección de la pista. Devuelve los peores valores vistos. */
function roll(race, seconds) {
  const controls = race.cars.map(createControls), worst = { yaw: 0, tilt: 0, overlap: 0, hits: [] };
  race.onContact = (a, b, speed, blame, fresh) => { if (fresh) worst.hits.push({ a, b, speed, blame }); };
  for (let t = 0; t < seconds * TICK_RATE; t++) {
    race.cars.forEach((car, i) => {
      controls[i].throttle = 0.4;
      controls[i].steer = Math.min(Math.max(-(car.heading - track.heading[car.index]) * 3, -1), 1);
    });
    race.step(controls);
    for (const car of race.cars) {
      worst.yaw = Math.max(worst.yaw, Math.abs(car.yawRate));
      worst.tilt = Math.max(worst.tilt, Math.abs(car.relativePitch), Math.abs(car.relativeRoll));
      assert.ok(Number.isFinite(car.x + car.y + car.heading));
    }
    for (let a = 0; a < race.size; a++) for (let b = a + 1; b < race.size; b++) worst.overlap = Math.max(worst.overlap, overlap(race.cars[a], race.cars[b]));
  }
  return worst;
}

test('cada circuito es de una sola modalidad y el de carrera es más ancho y sin saltos', () => {
  for (const d of TRACK_DEFS) assert.ok([TIME_TRIAL, GRID_RACE].includes(d.mode), d.id);
  assert.deepEqual(tracksFor(TIME_TRIAL).map((d) => d.id), ['valle', 'costa', 'cumbre', 'nordschleife', 'imola']);
  assert.deepEqual(tracksFor(GRID_RACE).map((d) => d.id), ['ribera', 'llanura', 'cantera', 'nordschleife-carrera', 'imola-carrera']);
  const widestCar = Math.max(...VEHICLES.map((v) => v.halfWidth * 2));
  const widest = Math.max(...tracksFor(TIME_TRIAL).map((d) => d.roadWidth));
  for (const d of tracksFor(GRID_RACE)) {
    const t = buildTrack(d);
    assert.ok(widestCar * 4 < d.roadWidth, `${d.id}: caben cuatro en paralelo`);
    if (d.path) continue; // un circuito real es como es: más estrecho, y con saltos
    assert.ok(d.roadWidth >= 1.5 * widest, d.id);
    assert.ok(Math.max(...t.crest.map(Math.abs)) * 70 * 70 < 14 * 0.6, `${d.id}: ni a fondo se despega del suelo`);
    // La parrilla de ocho y la salida caben en recta
    const straight = t.curvature.slice(t.count - Math.ceil(75 / t.spacing), t.count);
    assert.ok(Math.max(...straight.map(Math.abs)) < 0.002, `${d.id}: la parrilla está en curva`);
  }
});

test('un roce lateral separa los coches sin hacerles trompear', () => {
  const race = scene([0, 0, 45, 0.08], [0, 2.45, 45]), worst = roll(race, 2);
  assert.ok(worst.hits.length >= 1);
  assert.ok(worst.yaw < 0.8 && worst.tilt < 0.06 && worst.overlap < 0.02, JSON.stringify(worst));
  assert.ok(race.cars.every((car) => car.forwardSpeed > 42));
});

test('en un alcance fuerte se reparte la velocidad y nadie vuelca ni atraviesa a otro', () => {
  const race = scene([0, 0, 60], [20, 0.4, 30]), worst = roll(race, 3);
  assert.ok(worst.hits[0].speed > 20);
  assert.equal(worst.hits[0].blame, 1); // culpa de quien embiste
  assert.ok(worst.tilt < 0.12 && worst.yaw < 2 && worst.overlap < 0.05);
  assert.ok(race.cars[1].forwardSpeed > 40);
});

test('una montonera de ocho coches se deshace sin solapes ni saltos', () => {
  const race = scene(...Array.from({ length: MAX_CARS }, (_, i) => [i * 5.2, ((i % 3) - 1) * 1.5, 60 - i * 7]));
  const worst = roll(race, 4);
  assert.ok(worst.hits.length > 4);
  assert.ok(worst.overlap < 0.12, `solape de ${worst.overlap} m`);
  assert.ok(worst.tilt < 0.15);
});

test('el muro no deja salir de la pista ni atravesarlo entre dos coches', () => {
  const race = scene([0, 9, 45], [1, 6.4, 45, 0.15], [0, 3.8, 45, 0.2]);
  roll(race, 3);
  for (const car of race.cars) assert.ok(!car.off && Math.abs(car.offset) < track.halfTotal - 1);
});

test('la parrilla sale sin tocarse y los coches parados no se mueven', () => {
  const race = new GrandPrix(track, MAX_CARS, 3), controls = race.cars.map(createControls);
  const before = race.cars.map((car) => [car.x, car.y]);
  for (let t = 0; t < 60; t++) race.step(controls);
  race.cars.forEach((car, i) => assert.ok(Math.hypot(car.x - before[i][0], car.y - before[i][1]) < 0.05));
  for (const c of controls) c.throttle = 1;
  for (let t = 0; t < 120; t++) race.step(controls);
  assert.equal(race.contacts.reduce((a, b) => a + b), 0);
  assert.deepEqual(race.order, [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('recolocado, un coche es transparente hasta que no tiene a nadie encima', () => {
  const race = scene([0, 0, 0], [0, 3, 0]), controls = race.cars.map(createControls);
  race.cars[1].x = race.cars[0].x; race.cars[1].y = race.cars[0].y;
  race.rescue(0);
  for (let t = 0; t < 200; t++) race.step(controls);
  assert.equal(race.solid[0], 0);
  race.place(1, STRAIGHT + 20, 0);
  race.step(controls);
  assert.equal(race.solid[0], 1);
});

test('la culpa: en paralelo, de quien se cierra; por alcance, de quien va detrás', () => {
  const beside = scene([0, 0, 50], [0, 2.6, 50]);
  beside.cars[0].vy += track.dirX[beside.cars[0].index] * 2; beside.cars[0].vx -= track.dirY[beside.cars[0].index] * 2;
  assert.ok(beside.blame(0, 1) > 0.9);
  const behind = scene([0, 0, 50], [5, 0, 40]);
  assert.equal(behind.blame(0, 1), 1);
  assert.equal(behind.blame(1, 0), 0);
});

test('la culpa: si venían por carriles distintos y el de delante se cruza, es suya aunque le den por detrás', () => {
  const race = scene([5, 0, 45], [0, 4, 50]);
  race.place(0, STRAIGHT + 5, 3.4, 45); // ha invadido el carril de quien le adelantaba
  race.lane[0] = 0;
  assert.ok(race.blame(0, 1) >= 0.9);
});

test('derecho de paso: lo tiene quien va al lado o a punto de asomar por otro carril', () => {
  assert.equal(claim(scene([0, 0, 50], [1, 4, 50]), 0, 1), 1, 'en paralelo');
  assert.equal(claim(scene([0, 0, 50], [-4.5, 4, 50]), 0, 1), 1, 'solo asoma el morro');
  const near = claim(scene([0, 0, 50], [-10, 4, 55]), 0, 1), far = claim(scene([0, 0, 50], [-15, 4, 55]), 0, 1);
  assert.ok(near > far && far > 0, 'a punto de asomar, más cuanto más cerca');
  assert.equal(claim(scene([0, 0, 50], [-30, 4, 55]), 0, 1), 0, 'todavía lejos: se puede defender');
  assert.equal(claim(scene([0, 0, 50], [-10, 0.5, 55]), 0, 1), 0, 'justo detrás no hay carril que respetar');
  assert.equal(claim(scene([0, 0, 50], [-10, 4, 45]), 0, 1), 0, 'si se queda atrás, tampoco');
});

test('dejar espacio: contiene a quien se cierra, por los dos lados, y no toca a quien mantiene su línea', () => {
  const pace = new Float64Array(track.count).fill(80);
  const act = (side, sideways, back = -3) => {
    const race = scene([0, 0, 50], [back, side * (track.vehicle.halfWidth * 2 + ROOM.margin + 0.8), 53]), car = race.cars[0], i = car.index;
    car.vx -= track.dirY[i] * sideways * side; car.vy += track.dirX[i] * sideways * side;
    const controls = { ...createControls(), throttle: 1 };
    giveRoom(race, 0, controls, pace);
    return controls;
  };
  assert.deepEqual(act(1, 0), { ...createControls(), throttle: 1 });
  const left = act(1, 4), right = act(-1, 4);
  assert.ok(left.steer < -0.3 && Math.abs(left.steer + right.steer) < 1e-6, `${left.steer} ${right.steer}`);
  assert.ok(act(1, 4, -11).steer < -0.1, 'también antes de que asome');
  assert.equal(act(1, 4, -40).steer, 0, 'con el rival lejos es libre de moverse');
});

test('dejar espacio: por dentro de una curva y con alguien por fuera, afloja', () => {
  const at = track.curvature.findIndex((k, i) => k > 0.015 && track.curvature[i + 10] > 0.015) * track.spacing;
  const pace = new RaceDriver(track).notes;
  const act = (other) => {
    const race = new GrandPrix(track, 2, 9);
    race.clear();
    const fast = pace[Math.round(at / track.spacing)] * 1.15;
    race.place(0, at, 1, fast); race.place(1, at, 1 + other, fast);
    race.settle();
    const controls = { ...createControls(), throttle: 1 };
    giveRoom(race, 0, controls, pace);
    return controls;
  };
  assert.ok(act(-ROOM.beside).throttle < 0.5, 'coche por fuera');
  assert.equal(act(ROOM.beside).throttle, 1, 'coche por dentro');
});

test('de morro contra el muro sabe salir solo, sin esperar a que lo recoloquen', () => {
  for (const { name, t } of EVENTS) {
    const { racers } = shipped(t), race = new GrandPrix(t, 1, 99), crew = new Crew(race);
    for (const side of [-1, 1]) for (const turn of [0.7, 1.2, 1.7]) for (const at of [0.1, 0.45, 0.8]) {
      race.clear();
      race.place(0, at * t.length, side * (t.halfTotal - 3));
      race.cars[0].heading += side * turn;
      race.settle();
      crew.assign(0, racers);
      crew.start();
      const from = race.progress[0];
      for (let q = 0; q < 8 * TICK_RATE; q++) { crew.think(); race.step(crew.controls); }
      assert.equal(crew.rescues[0], 0, `${name} ${side} ${turn} ${at}`);
      assert.ok(race.progress[0] - from > 70, `${name} ${side} ${turn} ${at}: ${race.progress[0] - from} m`);
    }
  }
});

test('un jugador que adelanta por su carril no se lleva golpes', () => {
  for (const { name, t } of EVENTS) {
    const { racers, count, size } = shipped(t), race = new GrandPrix(t, 2, 99), crew = new Crew(race);
    const pace = crew.drivers[0].notes, n = 40;
    let hits = 0, passes = 0;
    for (let k = 0; k < n; k++) {
      const lane = (k % 2 ? 1 : -1) * (4 + (k % 5) * 0.5), at = (k / n) * t.length;
      race.clear();
      for (const [i, d, o] of [[0, 0, 0], [1, -18, lane]]) {
        race.place(i, at + d, o);
        race.place(i, at + d, o, pace[race.cars[i].index] * 0.8);
      }
      race.settle();
      crew.assign(0, racers, (k % count) * size, 0.24);
      crew.assignLane(1, lane, 0.93);
      crew.start();
      for (let q = 0; q < 30 * TICK_RATE && !race.contacts[0]; q++) {
        crew.think();
        race.step(crew.controls);
        if (race.progress[1] - race.progress[0] > 7) { passes++; break; }
      }
      if (race.contacts[0]) hits++;
    }
    assert.ok(hits <= n * 0.1, `${name}: ${hits} golpes en ${n} adelantamientos`);
    assert.ok(passes >= n * 0.2, `${name}: solo ${passes} adelantamientos de ${n}`);
  }
});

test('el rebufo solo ayuda a quien va detrás y alineado', () => {
  const race = scene([0, 0, 60], [12, 0, 60], [12, 8, 60]), controls = race.cars.map(createControls);
  for (let i = 0; i < 20; i++) race.step(controls); // entra poco a poco
  assert.ok(race.cars[0].draft > 0.2);
  assert.equal(race.cars[1].draft + race.cars[2].draft, 0);
});

test('vueltas, clasificación y diferencias', () => {
  const race = new GrandPrix(track, 2, 2), crew = new Crew(race), clock = new GapClock(race);
  const pace = new Float32Array(RACER_SIZE); // sin red: se conduce a mano
  assert.equal(pace.length, PACE_SIZE + TRAFFIC_SIZE);
  while (!race.time.every((t) => t > 0) && race.seconds < 300) {
    race.cars.forEach((car, i) => {
      const c = crew.controls[i], ahead = track.heading[(car.index + 5) % track.count];
      const turn = Math.atan2(Math.sin(ahead - car.heading), Math.cos(ahead - car.heading));
      c.steer = Math.min(Math.max(turn * 2.5 - (car.offset - (i ? 4 : -4)) * 0.04, -1), 1);
      c.throttle = car.forwardSpeed < (i ? 21 : 24) ? 0.7 : 0;
    });
    race.step(crew.controls);
    clock.watch();
  }
  assert.deepEqual(race.order, [0, 1]);
  assert.equal(race.lap[0], 2);
  assert.ok(race.time[0] < race.time[1]);
  assert.ok(Math.abs(clock.between(0, 1) - (race.time[1] - race.time[0])) < 1e-9);
  assert.ok(race.bestLap[0] < race.time[0] / 2 + 1);
});

test('el radar distingue delante, detrás y ángulos muertos, y en aire limpio no pesa nada', () => {
  const input = new Float32Array(TRAFFIC_INPUTS);
  assert.equal(senseTraffic(scene([0, 0, 50]), 0, input, 0), 0);
  assert.equal(senseTraffic(scene([0, 0, 50], [150, 0, 50]), 0, input, 0), 0);
  const weight = senseTraffic(scene([20, 0, 50], [35, 2, 40], [8, -3, 55], [20, 3.5, 50]), 0, input, 0);
  assert.equal(weight, 1);
  assert.ok(input[0] > 0.5 && input[1] > 0 && input[2] > 0, 'delante, a la izquierda y más lento');
  assert.ok(input[6] > 0.5 && input[7] < 0 && input[8] > 0, 'detrás, a la derecha y más rápido');
  assert.ok(input[9] > 0.7 && input[11] === 0, 'alguien a la izquierda, nadie a la derecha');
  assert.ok(input[13] < input[14], 'queda más pista a la derecha');
});

/** Un asiento con pesos cualesquiera, como los que prepara `Crew`. */
const seatOf = (driver, weights, traffic) =>
  createSeat({ plan: driver.guide.plan(weights, 0), traffic, trafficAt: PACE_SIZE });

test('en aire limpio el piloto de carrera conduce igual que su capa de ritmo', () => {
  const race = scene([0, 1, 50]), driver = new RaceDriver(track);
  const weights = Float32Array.from({ length: RACER_SIZE }, (_, i) => Math.sin(i * 7.3) * 0.5);
  const a = createControls(), b = createControls();
  driver.decide(race, 0, a, seatOf(driver, weights, weights));
  driver.decide(race, 0, b, seatOf(driver, weights, null));
  assert.deepEqual(a, b);
});

test('reacciona igual a un rival por la izquierda que por la derecha', () => {
  // Recta de meta: solo cambia el lado. La trazada va por el eje para ver únicamente la red de tráfico.
  const weights = Float32Array.from({ length: RACER_SIZE }, (_, i) => (i < PACE_SIZE ? 0 : Math.sin(i * 7.3) * 0.5));
  const react = (side) => {
    const controls = createControls(), driver = new RaceDriver(track), seat = seatOf(driver, weights, weights);
    for (const field of ['line', 'slope', 'curve']) seat.plan[field].fill(0);
    driver.decide(scene([20, 0, 50], [32, side * 2, 44], [6, side * -1, 54], [21, side * 3.4, 50]), 0, controls, seat);
    return controls;
  };
  const left = react(1), right = react(-1);
  assert.ok(Math.abs(left.steer) > 0.001 && Math.abs(left.steer + right.steer) < 1e-3, `${left.steer} ${right.steer}`);
  assert.ok(Math.abs(left.throttle - right.throttle) < 1e-3 && Math.abs(left.brake - right.brake) < 1e-3);
});

test('sin haber aprendido nada, la capa de ritmo ya completa la vuelta en todos los circuitos', () => {
  for (const { name, t } of EVENTS) assert.ok(soloLap(t, new Float32Array(racerSize(t))) > 0, name);
});

test('la trazada de partida cabe en la pista y gira menos que el eje', () => {
  for (const { name, t } of EVENTS) {
    const { line, curve } = new Guide(t).plan(new Float32Array(paceSize(t)), 0);
    const turning = (list) => list.reduce((sum, k) => sum + k * k, 0);
    assert.ok(line.every((x) => Math.abs(x) + t.vehicle.halfWidth < t.halfRoad), name);
    assert.ok(turning(curve) < turning(t.curvature.slice(0, t.count)) * 0.75, name);
  }
});

test('todos los candidatos de una generación corren las mismas escenas', () => {
  const evaluator = new RaceEvaluator(track, { reward: RACE_REWARD }), n = 3, scenes = 4;
  const one = Float32Array.from({ length: TRAFFIC_SIZE }, (_, i) => Math.sin(i * 3.1) * 0.2), genomes = new Float32Array(n * TRAFFIC_SIZE);
  for (let g = 0; g < n; g++) genomes.set(one, g * TRAFFIC_SIZE);
  const task = { genomes, pace: new Float32Array(PACE_SIZE), careful: 0.1, rival: new Float32Array(TRAFFIC_SIZE), phase: 1, scenes, seed: 8 };
  const { results } = evaluator.run({ ...task, from: 0, to: n * scenes }), size = scenes * HEAT.STRIDE;
  const marks = (g) => Array.from(results.subarray(g * size, (g + 1) * size)).filter((_, i) => i % HEAT.STRIDE !== HEAT.genome);
  assert.deepEqual(marks(1), marks(0));
  assert.deepEqual(marks(2), marks(0));
  assert.ok(new Set(marks(0).filter((_, i) => i % (HEAT.STRIDE - 1) === 0)).size > 1, 'las escenas son distintas entre sí');
});

test('la recompensa castiga embestir y premia adelantar limpio', () => {
  const judge = (setup, seconds) => {
    const race = scene(...setup), referee = new Referee(race), controls = race.cars.map(createControls);
    referee.start(RACE_REWARD);
    for (let t = 0; t < seconds * TICK_RATE; t++) {
      for (const c of controls) c.throttle = 0.5;
      race.step(controls);
      referee.watch();
    }
    return [referee.points[0], referee.points[1], referee.overtakes[0]];
  };
  const [rammer, victim] = judge([[0, 0, 60], [10, 0, 45]], 1.5);
  assert.ok(rammer < -RACE_REWARD.contact && victim > rammer / 4);
  const [clean, , passes] = judge([[0, -4, 65], [6, 4, 45]], 1.5);
  assert.equal(passes, 1);
  assert.ok(clean >= RACE_REWARD.overtake * 0.99);
});

test('la estrategia evolutiva encuentra el óptimo aunque la nota tenga mucho ruido', () => {
  const n = 40, rng = createRng(5), goal = Array.from({ length: n }, () => rng.gaussian() * 0.5);
  const strategy = new Strategy(120, new Float32Array(n), rng);
  const error = (g) => goal.reduce((sum, x, i) => sum + (strategy.genomes[g * n + i] - x) ** 2, 0);
  const start = error(0);
  for (let k = 0; k < 120; k++) {
    const score = Array.from({ length: strategy.size }, (_, g) => -error(g) + rng.gaussian());
    strategy.breed(score.map((_, g) => g).sort((a, b) => score[b] - score[a]));
  }
  assert.ok(error(0) < start * 0.05, `${error(0)} de ${start}`);
});

test('defenderse tapando la línea puntúa, pero con tope por rival', () => {
  const race = scene([18, 0, 40], [0, 0, 50]), referee = new Referee(race);
  const earn = (lateral) => {
    referee.start(RACE_REWARD);
    for (let k = 0; k < 600; k++) { // siempre a la misma distancia y siempre más rápido
      race.place(0, STRAIGHT + 18, 0, 40);
      race.place(1, STRAIGHT, lateral, 50);
      referee.watch();
    }
    return referee.points[0];
  };
  assert.ok(Math.abs(earn(0) - RACE_REWARD.defend) < RACE_REWARD.defend * 0.05);
  assert.equal(earn(6), 0);
});

async function withPool(size, fn) {
  const pool = new EvaluatorPool(nodeWorker, size);
  try { return await fn(pool); } finally { pool.dispose(); }
}

test('el entrenamiento de carrera no depende del número de hilos, pasa de fase y se guarda aparte', { concurrency: true }, async () => {
  const run = (workers) => withPool(workers, async (pool) => {
    const trainer = new RaceTrainer({ track, pool, populationSize: 60, seed: 3 });
    const seen = [];
    for (let i = 0; i < 4; i++) {
      seen.push((await trainer.runGeneration()).meanFitness);
      trainer.skip();
    }
    assert.equal(trainer.last.phase, 2);
    const model = await trainer.toModel('Prueba');
    const resumed = new RaceTrainer({ track, pool, populationSize: 60, seed: 4, model });
    assert.equal(resumed.phase, 2);
    assert.equal((await resumed.runGeneration()).generation, model.generation + 1);
    return { seen, model };
  });
  const [one, three] = await Promise.all([run(1), run(3)]);
  assert.deepEqual(one.seen, three.seen);
  const { model } = one;
  assert.ok(isRaceCompatible(model) && !isCompatible(model));
  assert.equal(modelRacers(model).count, 8);
  // Ni aparece entre las vueltas de contrarreloj ni se intenta cronometrar como si lo fuera.
  for (const d of TRACK_DEFS) {
    const t = buildTrack(d);
    assert.equal(collectLaps([{ ...model, trackId: d.id, laps: [] }], t).length + staleModels([{ ...model, trackId: d.id }], t).length, 0);
  }
});

test('las parrillas que vienen con el juego corren limpias y acaban en todos los niveles', () => {
  for (const { name, t } of EVENTS) {
    const { racers, count, size, levels } = shipped(t);
    const laps = levels.map(({ caution }) => soloLap(t, racers, caution)), best = laps.at(-1);
    LEVELS.forEach(({ id, slower }, i) => {
      assert.equal(levels[i].id, id);
      assert.ok(laps[i] > 0 && Math.abs(laps[i] / best - 1 - slower) < 0.02, `${name}, ${id}: ${laps.join(' ')}`);
    });
    let contacts = 0;
    const [races, rounds] = t.length > 10000 ? [2, 1] : [6, 2], limit = Math.max(200, (t.length * rounds) / 20);
    for (let k = 0; k < races; k++) {
      const race = new GrandPrix(t, 6, rounds), crew = new Crew(race);
      race.reset(race.cars.map((_, i) => (i + k) % 6));
      race.cars.forEach((_, i) => crew.assign(i, racers, (i % count) * size, i * 0.02));
      crew.start();
      while (!race.time.every((x) => x > 0) && race.seconds < limit) { crew.think(); race.step(crew.controls); }
      assert.ok(race.time.every((x) => x > 0), `${name}: alguien no acaba`);
      assert.equal(crew.rescues.reduce((x, y) => x + y), 0, `${name}: alguien se atasca`);
      contacts += race.contacts.reduce((x, y) => x + y) / 2;
    }
    const km = (races * rounds * t.length) / 1000;
    assert.ok(contacts <= Math.max(24, km), `${name}: ${contacts} toques en ${km.toFixed(0)} km de carrera`);
  }
});
