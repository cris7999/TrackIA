import test from 'node:test';
import assert from 'node:assert/strict';
import { TRACK_DEFS, getTrackDef } from '../src/sim/tracks.js';
import { buildTrack, kerbHeight, minClearance } from '../src/sim/track.js';
import { Car, createControls } from '../src/sim/car.js';
import { WORLD } from '../src/sim/config.js';
import { DEFAULT_VEHICLE, VEHICLES } from '../src/sim/vehicles.js';
import { lockedGrip, tireCurve } from '../src/sim/tire.js';
import { buildTimeline, timeAt } from '../src/sim/timeline.js';
import { LapTracker, sectorEnds } from '../src/sim/lap.js';
import { Race } from '../src/sim/race.js';
import { createPose, samplePose, STRIDE } from '../src/sim/recording.js';
import { createRecordedGhost, openGhost } from '../src/sim/ghost.js';
import { Driver, GENOME_SIZE } from '../src/ai/driver.js';
import { DriverInput } from '../src/ui/input.js';

const track = buildTrack(TRACK_DEFS[0]);
const run = (car, controls, ticks) => { for (let i = 0; i < ticks; i++) car.step(controls); };

for (const def of TRACK_DEFS) {
  test(`circuito ${def.id}: cierra, no se solapa y tiene pendientes suaves`, () => {
    const t = buildTrack(def);
    assert.ok(minClearance(t) > 2 * t.halfTotal + 4, 'tramos demasiado juntos');
    assert.ok(Math.max(...t.slope.map(Math.abs)) < 0.2, 'pendiente excesiva');
  });
}

test('las curvas entran y salen progresivamente y peraltan hacia fuera', () => {
  for (const def of TRACK_DEFS) {
    const t = buildTrack(def), sharpest = Math.max(...t.curvature.map(Math.abs));
    assert.ok(1 / sharpest > 20, 'el suavizado no debe cerrar las curvas');
    const limit = ((def.banking ?? 12) * Math.PI) / 180; // el trazado medido trae sus propios peraltes
    for (let i = 0; i < t.count; i++) {
      assert.ok(Math.abs(t.curvature[i + 1] - t.curvature[i]) < 0.35 * sharpest, `${def.id} ${i}: salto de curvatura`);
      assert.ok(Math.abs(t.bank[i]) < limit && Math.abs(t.bank[i + 1] - t.bank[i]) < 0.04);
      if (!def.path && Math.abs(t.curvature[i]) > 0.9 * sharpest) assert.ok(t.bank[i] * t.curvature[i] > 0, 'exterior más alto');
    }
  }
});

test('el peralte da apoyo: la altura cambia de lado a lado y permite curvas más rápidas', () => {
  const layout = 'S2 R9 R9 S2 R9 R9', base = { id: 'óvalo', unit: 8, roadWidth: 60, shoulder: 1, checkpoints: 3, layout };
  const corner = (banking) => {
    const t = buildTrack({ ...base, banking }), car = new Car(t), c = createControls();
    car.placeAt(t.length * 0.15);
    const [cos, sin] = [Math.cos(car.heading), Math.sin(car.heading)];
    car.vx = 38 * cos; car.vy = 38 * sin; car.forwardSpeed = 38;
    c.steer = -1; c.throttle = 0.6;
    let turned = 0, load = 0;
    for (let i = 0; i < 60; i++) { car.step(c); if (i >= 20) { turned -= car.yawRate; load += total(car.load); } }
    return { turned, load, car };
  };
  const plain = corner(0), banked = corner(8);
  assert.ok(banked.load > plain.load * 1.05, 'aprieta el coche contra el suelo');
  assert.ok(banked.turned > plain.turned * 1.04, 'gira más a la misma velocidad');
  const { car } = banked, wall = car.track.bank[car.index];
  assert.ok(wall < 0 && Math.abs(car.surfaceRoll + wall * Math.cos(car.heading - car.track.heading[car.index])) < 0.02);
});

test('los pianos solo están en las curvas, y su relieve no tiene escalones', () => {
  const t = buildTrack(TRACK_DEFS[0]), edge = t.halfRoad;
  t.kerb.forEach((k, i) => {
    assert.ok(k >= 0 && k <= 1);
    if (Math.abs(t.curvature[i]) < 1 / 300) assert.equal(k, 0);
    if (Math.abs(t.curvature[i]) > 1 / 100) assert.equal(k, 1);
  });
  assert.equal(kerbHeight(t, 1, edge - WORLD.kerbWidth), 0);
  assert.equal(kerbHeight(t, 1, edge), WORLD.kerbRise);
  assert.equal(kerbHeight(t, 1, t.halfTotal), 0);
  assert.equal(kerbHeight(t, 0, edge), 0);
});

test('pisar el piano hace vibrar solo las ruedas que lo tocan y resta agarre', () => {
  const drive = (withKerb) => {
    const t = buildTrack({ id: 'o', unit: 8, roadWidth: 14, shoulder: 3, checkpoints: 3, layout: 'S2 L20 L20 S2 L20 L20' });
    if (!withKerb) t.kerb.fill(0);
    const car = new Car(t), c = createControls(), want = 1.4 - t.halfRoad; // ruedas derechas sobre el borde
    car.placeAt(t.length * 0.12);
    car.x -= t.dirY[car.index] * want; car.y += t.dirX[car.index] * want;
    car.vx = 40 * Math.cos(car.heading); car.vy = 40 * Math.sin(car.heading); car.forwardSpeed = 40;
    let shake = 0, last = 0, inside = 0;
    for (let i = 0; i < 100; i++) {
      const error = t.heading[car.index + 3] - car.heading + (want - car.offset) * 0.06;
      c.steer = Math.max(-1, Math.min(1, error * 5));
      c.throttle = car.forwardSpeed < 40 ? 0.6 : 0;
      car.step(c);
      if (i > 40) { shake += Math.abs(car.load[1] - last); inside = Math.max(inside, Math.abs(car.bump[0])); }
      last = car.load[1];
    }
    return { shake: shake / 59, inside, offset: car.offset - want };
  };
  const kerb = drive(true), plain = drive(false);
  assert.ok(Math.abs(kerb.offset) < 0.4, 'se puede ir por el piano sin perder el coche');
  assert.ok(kerb.shake > plain.shake * 4, 'vibra');
  assert.equal(kerb.inside, 0);
});

test('la resistencia del aire limita la punta y frena más cuanto más rápido', () => {
  const [car, c] = flatCar(60);
  c.throttle = 1; run(car, c, 900);
  const top = car.forwardSpeed;
  assert.ok(Math.abs(top - car.vehicle.topSpeed) < 2 && top > 74 && top < 80, `punta ${top.toFixed(1)} m/s`);
  run(car, c, 120);
  assert.ok(Math.abs(car.forwardSpeed - top) < 0.5, 'velocidad estable');
  const lift = (speed) => { const [coasting, idle] = flatCar(speed); run(coasting, idle, 30); return speed - coasting.forwardSpeed; };
  assert.ok(lift(60) > 2.5 * lift(30), 'soltar gas retiene mucho más a alta velocidad');
});

test('un circuito que no cierra da un error claro', () => {
  assert.throws(() => buildTrack({ ...TRACK_DEFS[0], layout: 'S4 R2 S2' }), /no cierra/);
  assert.throws(() => buildTrack({ ...TRACK_DEFS[0], layout: 'S4 Q2' }), /no válido: "Q2"/);
});

/** Recta llana y larguísima, para medir el coche sin que la pista influya. */
const flat = buildTrack({ id: 'llano', unit: 400, roadWidth: 3000, shoulder: 1, checkpoints: 3, layout: 'S9 R1 R1 S9 R1 R1' });
function flatCar(speed = 0) {
  const car = new Car(flat);
  car.placeAt(0);
  car.vx = car.forwardSpeed = speed;
  return [car, createControls()];
}
const total = (values) => values.reduce((a, b) => a + b, 0);

test('en reposo la suspensión sostiene el peso y no se mueve', () => {
  const [car, c] = flatCar();
  run(car, c, 120);
  assert.ok(Math.abs(total(car.load) - car.vehicle.mass * WORLD.gravity) < 1);
  assert.ok(Math.abs(car.heave) < 1e-6 && Math.abs(car.relativePitch) < 1e-6 && Math.abs(car.forwardSpeed) < 1e-6);
});

test('acelera, frena hasta parar y luego da marcha atrás', () => {
  const [car, c] = flatCar();
  c.throttle = 1; run(car, c, 120);
  assert.ok(car.forwardSpeed > 25);
  c.throttle = 0; c.brake = 1; run(car, c, 100);
  assert.ok(car.forwardSpeed <= 0.5);
  run(car, c, 90);
  assert.ok(car.forwardSpeed < -5 && car.forwardSpeed > -15);
});

test('transferencia de pesos: levanta el morro al acelerar, lo hunde al frenar y carga la rueda exterior', () => {
  const [car, c] = flatCar(20);
  c.throttle = 1; run(car, c, 25);
  assert.ok(car.relativePitch > 0.005 && car.load[2] > car.load[0]);
  c.throttle = 0; c.brake = 1; run(car, c, 25);
  assert.ok(car.relativePitch < -0.005 && car.load[0] > car.load[2]);

  const [turning, t] = flatCar(30);
  t.steer = 1; t.throttle = 0.4; run(turning, t, 60);
  assert.ok(turning.yawRate > 0.3, 'steer positivo gira a la izquierda');
  assert.ok(turning.relativeRoll > 0.012, 'la carrocería se inclina hacia fuera');
  assert.ok(turning.load[1] > 1.4 * turning.load[0], 'carga la rueda exterior');
  assert.ok(!turning.drifting, 'con el volante a tope y poco gas no se pierde el coche');
});

test('el freno de mano provoca un derrape que se puede recuperar', () => {
  const [car, c] = flatCar(38);
  c.steer = 1; c.handbrake = 1; c.throttle = 1; run(car, c, 25);
  assert.ok(car.drifting);
  let worst = 0;
  c.handbrake = 0; c.steer = 0; c.throttle = 0.3; // con el gas a fondo seguiría cruzado
  for (let i = 0; i < 90; i++) { car.step(c); worst = Math.max(worst, Math.abs(Math.atan2(car.sideSpeed, car.forwardSpeed))); }
  assert.ok(worst < 0.8, 'no debe acabar en trompo');
  assert.ok(!car.drifting && Math.abs(car.sideSpeed) < 1);
});

test('la curva del neumático tiene un pico y luego conserva parte del agarre', () => {
  const { slideGrip } = DEFAULT_VEHICLE;
  assert.equal(tireCurve(1, slideGrip), 1);
  assert.ok(tireCurve(0.5, slideGrip) < 1 && tireCurve(2, slideGrip) < 1 && tireCurve(20, slideGrip) >= slideGrip);
  assert.equal(tireCurve(-3, slideGrip), -tireCurve(3, slideGrip));
  // Pasado el pico, el F1 pierde el agarre de golpe y los turismos poco a poco.
  for (const v of VEHICLES) if (v.category !== 'f1') assert.ok(v.slideGrip > slideGrip && v.peakSlip > DEFAULT_VEHICLE.peakSlip);
});

/** Metros para frenar desde `speed`; `pedal(car, tick)` devuelve el freno. */
function brakingDistance(speed, pedal) {
  const [car, c] = flatCar(speed), from = car.x;
  for (let i = 0; i < 600 && (i === 0 || car.forwardSpeed > 3); i++) { c.brake = pedal(car, i); car.step(c); }
  return car.x - from;
}

test('la mejor frenada roza el límite: clavar el freno la alarga y quita dirección', () => {
  const locked = (spin) => lockedGrip(spin, DEFAULT_VEHICLE);
  assert.equal(locked(0), 1);
  assert.ok(locked(-1) === locked(1) && locked(1) < 0.8);
  const slam = brakingDistance(40, () => 1);
  const best = Math.min(...[0.6, 0.7, 0.8].map((p) => brakingDistance(40, () => p)));
  assert.ok(slam > best * 1.06 && slam < best * 1.2, `a fondo ${slam.toFixed(1)} m, dosificando ${best.toFixed(1)} m`);

  const turnWhile = (brake) => {
    const [car, c] = flatCar(35);
    c.steer = 1; c.brake = brake; run(car, c, 40);
    return car.heading - flat.heading[0];
  };
  assert.ok(turnWhile(1) < 0.6 * turnWhile(0.6), 'bloqueado apenas gira');
});

test('con teclado, soltar el freno un instante acerca a la frenada ideal', () => {
  const tap = (on, off) => {
    const input = new DriverInput(), c = createControls();
    return brakingDistance(40, (car, i) => {
      input.handle({ code: 'ArrowDown' }, i % (on + off) < on);
      input.read(c);
      return c.brake;
    });
  };
  assert.ok(tap(10, 1) < tap(999, 1) * 0.98);
});

test('soltar gas en pleno apoyo hace rotar el coche sin perderlo', () => {
  for (const speed of [30, 45]) {
    const [car, c] = flatCar(speed);
    c.steer = 1;
    for (let i = 0; i < 90; i++) { c.throttle = car.forwardSpeed < speed ? 0.7 : 0.1; car.step(c); }
    const before = car.yawRate;
    let most = 0, slide = 0;
    c.throttle = 0;
    for (let i = 0; i < 36; i++) {
      car.step(c);
      most = Math.max(most, car.yawRate);
      slide = Math.max(slide, Math.abs(car.sideSpeed / car.forwardSpeed));
    }
    assert.ok(most > before * 1.1, `a ${speed} m/s rota`);
    assert.ok(slide < 0.25, `a ${speed} m/s no se cruza`);
  }
});

test('la simulación es estable con mandos absurdos', () => {
  for (const def of TRACK_DEFS) for (const vehicle of VEHICLES) {
    const race = new Race(buildTrack(def, vehicle)), c = createControls();
    let seed = 7;
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 6000; i++) {
      if (i % 9 === 0) {
        c.steer = random() * 2 - 1; c.throttle = random() < 0.7 ? 1 : 0;
        c.brake = random() < 0.2 ? 1 : 0; c.handbrake = random() < 0.2 ? 1 : 0;
      }
      race.step(c);
      const { car } = race;
      assert.ok(Math.abs(car.relativePitch) < 0.3 && Math.abs(car.relativeRoll) < 0.3 && Math.abs(car.heave) < 0.4,
        `${def.id} ${vehicle.id} tick ${i}: carrocería fuera de rango`);
      assert.ok(Math.hypot(car.vx, car.vy) < 90);
    }
  }
});

test('ir hacia atrás por la salida no cuenta como vuelta', () => {
  const lap = new LapTracker(track);
  lap.reset(0);
  for (let s = track.length; s > 5; s -= 2) lap.step(s);
  assert.ok(lap.progress < 0 && lap.nextCheckpoint === 0 && !lap.finished);
});

test('los sectores acaban en la meta', () => {
  for (const def of TRACK_DEFS) assert.equal(sectorEnds(def.checkpoints)[2], def.checkpoints - 1);
});

test('salirse provoca caída y reaparición sin parar el reloj', () => {
  const race = new Race(track), c = createControls();
  c.throttle = 1;
  let ticks = 0;
  while (race.respawns === 0 && ticks < 1200) { race.step(c); ticks++; }
  assert.equal(race.respawns, 1);
  assert.equal(race.lap.ticks, ticks);
  assert.equal(race.car.forwardSpeed, 0);
  assert.ok(!race.car.off);
});

/** Conductor sencillo que persigue el eje: completa vueltas sin IA. */
function cruise(race, speed) {
  const c = createControls(), { car } = race;
  for (let i = 0; i < Math.max(12000, race.track.length * 5) && !race.finished; i++) {
    const t = race.track, ahead = t.heading[car.index + 4];
    const error = Math.atan2(Math.sin(ahead - car.heading), Math.cos(ahead - car.heading)) - car.offset * 0.04;
    c.steer = Math.max(-1, Math.min(1, error * 4));
    c.throttle = car.forwardSpeed < speed ? 0.8 : 0;
    race.step(c);
  }
}

test('vuelta completa: checkpoints crecientes y grabación reproducible', () => {
  for (const def of TRACK_DEFS) {
    const race = new Race(buildTrack(def));
    cruise(race, 18);
    assert.ok(race.finished, `${def.id}: no acaba`);
    assert.equal(race.respawns, 0);
    const splits = Array.from(race.lap.splits);
    assert.deepEqual(splits, [...splits].sort((a, b) => a - b));
    assert.equal(splits.at(-1), race.lap.time);

    const ghost = openGhost(createRecordedGhost({
      track: race.track, name: 'x', source: 'player', time: race.lap.time, splits, data: race.recording,
    }));
    const pose = createPose();
    samplePose(ghost.data, 0, ghost.samples, 0, pose);
    assert.ok(Math.hypot(pose.x - race.track.px[0], pose.y - race.track.py[0]) < 0.01);
    samplePose(ghost.data, 0, ghost.samples, ghost.time + 5, pose);
    assert.ok(Math.hypot(pose.x - race.car.x, pose.y - race.car.y) < 0.01);
    assert.equal(ghost.data.length % STRIDE, 0);

    // El diferencial en vivo coincide con los tiempos oficiales en cada checkpoint.
    const timeline = buildTimeline(ghost, race.track);
    race.track.checkpoints.forEach((s, i) => assert.ok(Math.abs(timeAt(timeline, race.track, s) - splits[i]) < 0.015));
    for (let i = 1; i < timeline.length; i++) assert.ok(timeline[i] >= timeline[i - 1]);
  }
});

test('Nordschleife: medidas reales, los mismos metros en las dos modalidades y sin caídas', () => {
  const [solo, grid] = ['nordschleife', 'nordschleife-carrera'].map((id) => buildTrack(getTrackDef(id)));
  assert.ok(Math.abs(solo.length - 20832) < 100, `${solo.length} m`);
  assert.deepEqual(solo.px, grid.px);
  const climb = Math.max(...solo.ph) - Math.min(...solo.ph);
  assert.ok(climb > 280 && climb < 310, `${climb} m de desnivel`);
  const at = (name) => solo.blockOf.findIndex((b) => solo.blocks[b].name === name) * solo.spacing;
  assert.ok(at('Hatzenbach') < at('Fuchsröhre') && at('Fuchsröhre') < at('Karussell') && at('Karussell') < at('Döttinger Höhe'));
  // Con guardarraíles, ni a fondo contra ellos se sale nadie
  const race = new Race(solo), c = createControls();
  c.throttle = 1;
  for (let i = 0; i < 1800; i++) race.step(c);
  assert.ok(race.respawns === 0 && !race.car.off && race.car.x !== solo.px[0]);
});

test('Imola: medidas reales y los mismos metros en las dos modalidades', () => {
  const [solo, grid] = ['imola', 'imola-carrera'].map((id) => buildTrack(getTrackDef(id)));
  assert.ok(Math.abs(solo.length - 4909) < 25, `${solo.length} m`);
  assert.deepEqual(solo.px, grid.px);
  const climb = Math.max(...solo.ph) - Math.min(...solo.ph);
  assert.ok(climb > 32 && climb < 37, `${climb} m de desnivel`);
  const at = (name) => solo.blockOf.findIndex((b) => solo.blocks[b].name === name) * solo.spacing;
  assert.ok(at('Tamburello') < at('Tosa') && at('Tosa') < at('Piratella') && at('Piratella') < at('Rivazza'));
  assert.ok(solo.heading[solo.count] - solo.heading[0] > 6, 'se corre en sentido antihorario');
});

test('el diferencial sobrevive a caídas y reapariciones del fantasma', () => {
  const race = new Race(track);
  const c = createControls();
  c.throttle = 1;
  while (race.respawns === 0) race.step(c); // se cae en la primera curva
  cruise(race, 22);
  const ghost = openGhost(createRecordedGhost({
    track, name: 'x', source: 'player', time: race.lap.time, splits: race.lap.splits, data: race.recording,
  }));
  const timeline = buildTimeline(ghost, track);
  track.checkpoints.forEach((s, i) => assert.ok(Math.abs(timeAt(timeline, track, s) - race.lap.splits[i]) < 0.03));
});

test('la visión de la IA es válida en todo el circuito, incluida la meta', () => {
  for (const vehicle of VEHICLES) {
    const t = buildTrack(getTrackDef('costa'), vehicle), car = new Car(t), driver = new Driver(t);
    driver.net.use(new Float32Array(GENOME_SIZE));
    for (let s = 0; s < t.length; s += 3) {
      car.placeAt(s);
      driver.decide(car, createControls());
      assert.ok(driver.net.input.every((v) => Number.isFinite(v) && Math.abs(v) < 6), `${vehicle.id} s=${s}: ${driver.net.input}`);
    }
  }
});
