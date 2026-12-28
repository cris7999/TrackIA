import test from 'node:test';
import assert from 'node:assert/strict';
import { Car, createControls } from '../src/sim/car.js';
import { SLIPSTREAM, WORLD } from '../src/sim/config.js';
import { createRecordedGhost } from '../src/sim/ghost.js';
import { GrandPrix } from '../src/sim/grand-prix.js';
import { wakeAt } from '../src/sim/slipstream.js';
import { buildTrack, withVehicle } from '../src/sim/track.js';
import { TRACK_DEFS } from '../src/sim/tracks.js';
import { CATEGORIES, DEFAULT_VEHICLE, VEHICLES, createVehicle, getVehicle, vehicleIdOf, vehiclesIn } from '../src/sim/vehicles.js';
import { belongsTo } from '../src/ai/model.js';
import { Crew } from '../src/ai/racing/crew.js';
import { straightAhead, towShift } from '../src/ai/racing/tow.js';
import { recordId } from '../src/storage/store.js';

const F1 = getVehicle('f1'), FWD = getVehicle('turismo-fwd'), RWD = getVehicle('turismo-rwd');
const flat = buildTrack({ id: 'llano', unit: 400, roadWidth: 3000, shoulder: 1, checkpoints: 3, layout: 'S9 R1 R1 S9 R1 R1' });
const sum = (values) => values.reduce((a, b) => a + b, 0);
const slipOf = (car) => Math.abs(Math.atan2(car.sideSpeed, car.forwardSpeed)) * 57.3;

function onFlat(vehicle, speed = 0) {
  const car = new Car(flat, vehicle);
  car.placeAt(0);
  car.vx = car.forwardSpeed = speed;
  return [car, createControls()];
}

/** Coche asentado en una curva a fondo de volante y velocidad constante. */
function cornering(vehicle, speed) {
  const [car, c] = onFlat(vehicle, speed);
  c.steer = 1;
  for (let i = 0; i < 100; i++) {
    c.throttle = Math.min(1, Math.max(0, 0.35 + (speed - car.forwardSpeed) * 0.4));
    car.step(c);
  }
  return [car, c];
}

/** Desde pleno apoyo pisa `throttle` durante algo más de un segundo: cuánto gira la trayectoria y cuánto se cruza. */
function squeeze(vehicle, speed, throttle) {
  const [car, c] = cornering(vehicle, speed), from = Math.atan2(car.vy, car.vx);
  let slide = 0, growth = 0, last = slipOf(car);
  c.throttle = throttle;
  for (let i = 0; i < 70; i++) {
    car.step(c);
    const slip = slipOf(car);
    slide = Math.max(slide, car.sideSpeed < 0 ? slip : 0); // sideSpeed < 0 girando a la izquierda: la zaga se va fuera
    growth = Math.max(growth, slip - last);
    last = slip;
  }
  const turned = Math.atan2(car.vy, car.vx) - from;
  return { car, slide, growth, turned: ((turned + 2 * Math.PI) % (2 * Math.PI)) * 57.3 };
}

test('categorías y tracciones: un F1 de propulsión y dos turismos', () => {
  assert.deepEqual(CATEGORIES.map(([id]) => id), ['f1', 'turismo']);
  assert.deepEqual(vehiclesIn('f1').map((v) => v.drive), ['RWD']);
  assert.deepEqual(vehiclesIn('turismo').map((v) => v.drive), ['FWD', 'RWD']);
  assert.equal(getVehicle('no existe'), DEFAULT_VEHICLE);
  assert.ok(RWD.mass > 1.4 * F1.mass && F1.gravityHeight < 0.65 * RWD.gravityHeight && F1.springRate > 1.8 * RWD.springRate);
});

test('cada coche se sostiene en reposo con el peso donde dice su ficha', () => {
  for (const v of VEHICLES) {
    const [car, c] = onFlat(v);
    for (let i = 0; i < 120; i++) car.step(c);
    assert.ok(Math.abs(sum(car.load) - v.mass * WORLD.gravity) < 1, v.id);
    assert.ok(Math.abs(car.heave) < 1e-6 && Math.abs(car.relativePitch) < 1e-6, v.id);
    assert.ok(Math.abs(car.load[0] / sum(car.load) - v.rearAxle / (v.frontAxle + v.rearAxle) / 2) < 1e-3, v.id);
  }
});

test('la tracción mueve su eje: solo patinan las ruedas motrices', () => {
  for (const v of VEHICLES) {
    const [car, c] = onFlat(v), most = [0, 0];
    c.throttle = 1;
    for (let i = 0; i < 90; i++) {
      car.step(c);
      most[0] = Math.max(most[0], car.wheelSpin[0]);
      most[1] = Math.max(most[1], car.wheelSpin[2]);
    }
    const [driven, free] = v.drive === 'FWD' ? most : [most[1], most[0]];
    assert.ok(driven > 0.01 && free <= 0.001, `${v.id}: ${most}`);
  }
});

test('F1: la carga aerodinámica da mucho más agarre en rápidas que en lentas; el turismo apenas lo nota', () => {
  const lateral = (v, speed) => { const [car] = cornering(v, speed); return car.forwardSpeed * car.yawRate; };
  assert.ok(lateral(F1, 60) > 1.6 * lateral(F1, 20));
  for (const v of [FWD, RWD]) assert.ok(lateral(v, 50) < 1.15 * lateral(v, 20), v.id);
  assert.ok(lateral(F1, 50) > 1.6 * lateral(RWD, 50));
});

test('los turismos se inclinan y cabecean a la vista; el F1 va casi plano', () => {
  const roll = (v) => cornering(v, 30)[0].relativeRoll;
  const dive = (v) => { const [car, c] = onFlat(v, 40); c.brake = 0.7; for (let i = 0; i < 40; i++) car.step(c); return -car.relativePitch; };
  for (const v of [FWD, RWD]) {
    assert.ok(roll(v) > 3 * roll(F1), v.id);
    assert.ok(dive(v) > 3 * dive(F1), v.id);
  }
});

test('F1: a velocidad de curva lenta el gas a fondo cruza el coche enseguida; dosificando o en rápidas, no', () => {
  for (const speed of [24, 30, 33]) { // las curvas más cerradas de los circuitos se toman a 29–33 m/s
    const slow = squeeze(F1, speed, 1);
    assert.ok(slow.slide > 25, `${speed} m/s: deriva ${slow.slide}°`);
    assert.ok(squeeze(F1, speed, 0.4).slide < 4, `${speed} m/s: dosificando no se cruza`);
  }
  assert.ok(squeeze(F1, 55, 1).slide < 6, 'con carga aerodinámica aguanta');
});

test('turismo FWD: a fondo en curva se va de morro y nunca de atrás', () => {
  for (const speed of [15, 20, 30, 40]) {
    const full = squeeze(FWD, speed, 1), neutral = squeeze(FWD, speed, 0.35);
    assert.ok(full.turned < 0.82 * neutral.turned, `${speed} m/s: gira ${full.turned}° frente a ${neutral.turned}°`);
    assert.ok(full.slide < 4, `${speed} m/s: no se cruza`);
  }
});

test('turismo RWD: se cruza con el gas, poco a poco y menos que el F1; el FWD nunca', () => {
  for (const speed of [22, 26, 30]) { // sus curvas lentas van a 25–28 m/s
    const rwd = squeeze(RWD, speed, 1), f1 = squeeze(F1, speed, 1);
    assert.ok(rwd.slide > 14 && rwd.slide < 0.85 * f1.slide, `${speed} m/s: deriva ${rwd.slide}° frente a ${f1.slide}°`);
    assert.ok(rwd.growth < 0.8 * f1.growth, 'la deriva crece más despacio');
    assert.ok(squeeze(RWD, speed, 0.6).slide < 8, 'con medio gas avisa sin irse');
    assert.ok(squeeze(FWD, speed, 1).slide < 4);
  }
});

test('un derrape de gas se corrige soltando y contravolanteando, sin latigazo ni trompo', () => {
  for (const v of [F1, RWD]) {
    const [car, c] = cornering(v, 27);
    c.throttle = 1;
    let ticks = 0;
    while (slipOf(car) < 14 && ticks++ < 120) car.step(c);
    assert.ok(ticks < 120, `${v.id}: no llega a cruzarse`);
    for (let i = 0; i < 12; i++) car.step(c); // reacción del jugador
    let worst = 0, back = 0;
    for (let i = 0; i < 60; i++) {
      c.throttle = 0;
      c.steer = slipOf(car) > 4 && car.sideSpeed < 0 ? -1 : 0;
      car.step(c);
      worst = Math.max(worst, slipOf(car));
      if (car.sideSpeed > 0) back = Math.max(back, slipOf(car));
    }
    assert.ok(worst < 50 && back < 14 && slipOf(car) < 4, `${v.id}: máximo ${worst}°, rebote ${back}°, final ${slipOf(car)}°`);
  }
});

test('círculo de fricción: acelerar le quita agarre lateral al eje motriz, y solo a ese', () => {
  const sideForce = (v, throttle) => { // fuerza lateral de cada eje con el mismo deslizamiento
    const [car, c] = cornering(v, 27);
    c.throttle = throttle;
    for (let i = 0; i < 12; i++) car.step(c);
    return Math.abs(car.wheelSlip[2] + car.wheelSlip[3]) / Math.max(Math.abs(car.wheelSlip[0] + car.wheelSlip[1]), 0.1);
  };
  // Con gas, el eje que empuja tiene que deslizar más para sujetar lo mismo.
  for (const v of [F1, RWD]) assert.ok(sideForce(v, 1) > 1.5 * sideForce(v, 0.2), v.id);
  assert.ok(sideForce(FWD, 1) < 1.1 * sideForce(FWD, 0.2));
});

test('el F1 corre más y acelera más que los turismos, y todos frenan recto', () => {
  const sprint = (v) => { const [car, c] = onFlat(v); c.throttle = 1; let i = 0; while (car.forwardSpeed < 50) { car.step(c); i++; } return i; };
  assert.ok(F1.topSpeed > 1.25 * RWD.topSpeed && sprint(F1) < 0.8 * sprint(RWD) && sprint(RWD) < sprint(FWD));
  for (const v of VEHICLES) {
    const [car, c] = onFlat(v, 50), side = car.y;
    c.brake = 1;
    for (let i = 0; i < 150; i++) car.step(c);
    assert.ok(Math.abs(car.y - side) < 0.5, `${v.id} se desvía ${car.y - side} m frenando`);
  }
});

test('cada coche tiene su huella, su récord y sus IAs, y comparte la geometría del circuito', () => {
  for (const def of TRACK_DEFS) {
    const base = buildTrack(def), tracks = VEHICLES.map((v) => withVehicle(base, v));
    assert.equal(new Set(tracks.map((t) => t.hash)).size, VEHICLES.length);
    assert.equal(new Set(tracks.map(recordId)).size, VEHICLES.length);
    tracks.forEach((t, i) => {
      assert.equal(t.hash, buildTrack(def, VEHICLES[i]).hash, 'la huella no depende de cómo se construya');
      assert.equal(t.px, base.px);
      const ghost = createRecordedGhost({ track: t, name: 'x', source: 'ai', time: 1, splits: [], data: new Float32Array(7) });
      tracks.forEach((other, j) => assert.equal(belongsTo(ghost, other), i === j));
    });
  }
  assert.equal(vehicleIdOf({}), 'f1'); // lo guardado antes de que hubiera categorías
});

test('retocar un coche solo invalida los tiempos de ese coche', () => {
  const base = buildTrack(TRACK_DEFS[0]);
  const tuned = createVehicle({ id: 'turismo-rwd' }, { ...RWD.tuning, grip: RWD.grip + 0.01 });
  assert.notEqual(withVehicle(base, tuned).hash, withVehicle(base, RWD).hash);
  assert.equal(withVehicle(base, F1).hash, base.hash);
});

test('rebufo: cono que se abre y se debilita; quien va detrás gana punta y alcanza', () => {
  assert.equal(wakeAt(0, 0), 1);
  assert.ok(wakeAt(10, 0) > wakeAt(30, 0) && wakeAt(30, 0) > 0 && wakeAt(SLIPSTREAM.length + 1, 0) === 0);
  assert.ok(wakeAt(10, 1) < wakeAt(10, 0) && wakeAt(10, 1) === wakeAt(10, -1));
  assert.ok(wakeAt(2, 2.3) === 0 && wakeAt(35, 2.3) > 0, 'más ancha cuanto más lejos');
  for (const v of VEHICLES) {
    const chase = (lateral) => {
      const race = new GrandPrix(flat, 2, 1, [v, v]), c = race.cars.map(createControls), speed = v.topSpeed * 0.8;
      race.clear();
      race.place(0, 400, 0, speed);
      race.place(1, 370 - race.carLength, lateral, speed);
      race.settle();
      c[0].throttle = c[1].throttle = 1;
      for (let i = 0; i < 300; i++) race.step(c);
      return race.cars[1].forwardSpeed - race.cars[0].forwardSpeed;
    };
    assert.ok(chase(0) > 3, `${v.id}: ${chase(0)} m/s`);
    assert.ok(Math.abs(chase(6)) < 0.01, `${v.id}: fuera de la estela no hay ventaja`);
  }
});

test('aire sucio: solo el F1 pierde carga aerodinámica, y solo pegado', () => {
  const loss = (v, gap) => {
    const race = new GrandPrix(flat, 2, 1, [v, v]), c = race.cars.map(createControls);
    race.clear();
    race.place(0, 400, 0, 50);
    race.place(1, 400 - race.carLength - gap, 0, 50);
    race.settle();
    for (let i = 0; i < 40; i++) race.step(c);
    return race.cars[1].downforceLoss;
  };
  assert.ok(loss(F1, 3) > 0.12 && loss(F1, 3) <= F1.dirtyAir && loss(F1, 30) === 0);
  assert.equal(loss(RWD, 3), 0);
});

test('en recta la IA busca la estela y sale a adelantar cuando se acerca', () => {
  const track = buildTrack(TRACK_DEFS.find((d) => d.id === 'llanura'), RWD), straight = straightAhead(track);
  const from = straight.indexOf(Math.max(...straight)) * track.spacing;
  const shift = (gap, lateral, extra) => {
    const race = new GrandPrix(track, 2, 9);
    race.clear();
    race.place(0, from + 20, 0, 45 + extra);
    race.place(1, from + 20 + race.carLength + gap, lateral, 45);
    race.settle();
    return towShift(race, 0, straight);
  };
  assert.ok(Math.abs(shift(35, 2, 0) - 2) < 0.1, 'se alinea con quien va delante');
  assert.ok(Math.abs(shift(8, 0, 4)) > RWD.halfWidth * 2, 'y sale de detrás con sitio para pasar');
  assert.equal(shift(60, 2, 0), 0, 'fuera de la estela no hace nada');
});

test('parrilla mixta: cada turismo conserva su física, su piloto y su sitio', () => {
  const track = buildTrack(TRACK_DEFS.find((d) => d.id === 'ribera'), RWD), cars = [RWD, FWD, RWD, FWD];
  const race = new GrandPrix(track, 4, 2, cars), crew = new Crew(race);
  assert.deepEqual(race.cars.map((car) => car.vehicle), cars);
  assert.equal(crew.drivers[0], crew.drivers[2]);
  assert.notEqual(crew.drivers[0], crew.drivers[1]);
  assert.ok(FWD.halfLength === RWD.halfLength && FWD.halfWidth === RWD.halfWidth);
  for (const c of crew.controls) c.throttle = 1;
  for (let i = 0; i < 120; i++) race.step(crew.controls);
  assert.ok(race.cars[1].wheelSpin[2] <= 0.001 && race.cars[0].wheelSpin[0] <= 0.001);
  assert.equal(sum(race.contacts), 0);
});
