import { WORLD } from '../../sim/config.js';
import { lateralSpeed } from '../../sim/grand-prix.js';
import { wrapAngle } from '../../sim/track.js';
import { engineFade } from '../../sim/vehicles.js';
import { Network, genomeSize } from '../network.js';

/**
 * Base de ritmo. Un piloto clásico, sin red, sigue una trazada con un perfil de velocidad; ambos salen de la
 * geometría del circuito y de la ficha del coche. Encima aprende un vector de pesos que retoca cuatro cosas:
 *   - `TRIMS` ajustes de conducción (con qué firmeza corrige, cuánto anticipa…),
 *   - la trazada, en puntos repartidos por la vuelta (`knotCount`: uno cada 38 m como mucho),
 *   - el agarre con que cuenta en cada uno de ellos: por ahí decide dónde frena y a cuánto pasa,
 *   - una red pequeña que corrige volante, gas y freno según cómo se mueve el coche.
 * Con todos los pesos a cero ya completa la vuelta: se aprende a mejorar, no a conducir desde la nada.
 */
const FEWEST_KNOTS = 64, KNOT_PITCH = 38; // m
const CORRECTOR_SHAPE = [16, 8, 3];

/** Ajustes de conducción: valor con el peso a cero. Cada peso lo multiplica por e^(peso · 0,5). */
const TRIMS = Object.freeze({
  pull: 1.5, //       1/s con que vuelve a la trazada
  hold: 3.2, //       1/s con que corrige su velocidad lateral
  yaw: 0.6, //        volante por cada rad/s que le falta por girar
  look: 0.13, //      s de adelanto con que lee la trazada
  braking: 0.62, //   parte de los frenos con la que planea las frenadas
  early: 0.1, //      s de adelanto con que lee la velocidad
  bite: 0.2, //       freno por cada m/s de más
  gas: 0.5, //        gas por cada m/s de menos
  slide: 5, //        cuánto suelta el gas si el coche se cruza
  shy: 0.015, //      parte de la velocidad que se guarda por cada metro que le falta para llegar a su línea
  wide: 0.003, //     y por cada metro que esa línea se aparta de su trazada
});
const TRIM_NAMES = Object.keys(TRIMS), TRIM_VALUES = Object.values(TRIMS);

const LINE_STEP = 4, GRIP_STEP = 0.25; // m de trazada y parte del agarre que mueve un peso de 1
const TRUST = 0.72; //          parte del agarre teórico con la que cuenta de partida
const EDGE = 0.5; //            m que deja entre el coche y el borde de la pista
const CORRECTION = 0.5; //      lo más que puede mover cada mando la red
const LINE_AT = TRIM_NAMES.length;

export const knotCount = (track) => Math.max(FEWEST_KNOTS, Math.round(track.length / KNOT_PITCH));
/** Pesos de la capa de ritmo con tantos nudos, y en un circuito. */
export const guideSize = (knots) => LINE_AT + 2 * knots + genomeSize(CORRECTOR_SHAPE);
export const paceSize = (track) => guideSize(knotCount(track));
/** Forma de esa capa: identifica con qué circuitos es compatible un piloto. */
export const guideShape = (knots) => [LINE_AT, knots, knots, ...CORRECTOR_SHAPE];

/**
 * En una vuelta larga, a cada nudo se le juzga por lo que pasa cerca de él y no por la vuelta entera: si no, una
 * curva mejor se pierde entre otras cien. La vuelta se corta en trozos de `SLICE_KNOTS` nudos.
 */
const SLICE_KNOTS = 16;
/** Trozos en que se puntúa la vuelta. 1 = entera: en los circuitos cortos basta. */
export const sliceCount = (track) => (knotCount(track) > FEWEST_KNOTS ? Math.round(knotCount(track) / SLICE_KNOTS) : 1);
/** Pesos que se juzgan a la vez: los de tres trozos seguidos y los comunes. */
export const weightSpan = (track) => (sliceCount(track) > 1 ? guideSize(3 * SLICE_KNOTS) : paceSize(track));
/** Trozo al que pertenece cada peso; -1 los que valen para toda la vuelta (ajustes y red). */
export function weightSlices(track) {
  const knots = knotCount(track), slices = sliceCount(track), out = new Int16Array(paceSize(track)).fill(-1);
  for (let k = 0; k < knots; k++) out[LINE_AT + k] = out[LINE_AT + knots + k] = Math.floor((k / knots) * slices);
  return out;
}

/** Copia a otro circuito lo que no depende del trazado: los ajustes y la red. La trazada empieza de cero. */
export function transplant(pace, from, track) {
  const out = new Float32Array(paceSize(track)), net = genomeSize(CORRECTOR_SHAPE);
  out.set(pace.subarray(0, LINE_AT));
  out.set(pace.subarray(LINE_AT + 2 * from, LINE_AT + 2 * from + net), out.length - net);
  return out;
}

/**
 * Prudencia (la dificultad): un piloto prudente apura menos las frenadas y pasa más despacio por las curvas.
 * En recta va a fondo, como todos.
 */
const CAREFUL = Object.freeze({
  corner: 1.25, //  velocidad en curva que resta cada punto de prudencia
  braking: 2.4, //  frenada que resta
  hurry: 6, //      y lo que deja de poder la red dar más gas o menos freno: si no, aprende a anular la prudencia
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const squash = (x) => x / (1 + Math.abs(x));

/** Los cuatro nudos que mandan en cada punto del circuito, con su peso y sus dos derivadas (B-spline cúbica). */
function splineBasis(track) {
  const KNOTS = knotCount(track);
  const { count, length } = track, first = new Int32Array(count), basis = new Float64Array(count * 12), pitch = length / KNOTS;
  for (let i = 0; i < count; i++) {
    const at = (i / count) * KNOTS, t = at - Math.floor(at), u = 1 - t, b = i * 12;
    first[i] = Math.floor(at) + KNOTS - 1;
    basis.set([(u * u * u) / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * u * u * u - 6 * u * u + 4) / 6, (t * t * t) / 6], b);
    basis.set([(-u * u) / 2, (3 * t * t - 4 * t) / 2, (-3 * u * u + 4 * u) / 2, (t * t) / 2].map((x) => x / pitch), b + 4);
    basis.set([u, 3 * t - 2, 3 * u - 2, t].map((x) => x / pitch ** 2), b + 8);
  }
  return { first, basis };
}

/** Trazada de partida: la que menos gira sin salirse de la pista. Mínimos cuadrados con topes, nudo a nudo. */
function straightestLine(track, { first, basis }, limit) {
  const { count, curvature } = track, KNOTS = knotCount(track);
  const A = new Float64Array(KNOTS * KNOTS), B = new Float64Array(KNOTS), knots = new Float64Array(KNOTS);
  for (let i = 0; i < count; i++) {
    const turn = curvature[i], own = [];
    for (let a = 0; a < 4; a++) own.push(basis[i * 12 + 8 + a] + turn * turn * basis[i * 12 + a]);
    for (let a = 0; a < 4; a++) {
      const p = (first[i] + a) % KNOTS;
      B[p] -= own[a] * turn;
      for (let b = 0; b < 4; b++) A[p * KNOTS + ((first[i] + b) % KNOTS)] += own[a] * own[b];
    }
  }
  for (let pass = 0; pass < 1500; pass++) {
    for (let p = 0; p < KNOTS; p++) {
      let rest = B[p];
      for (let d = 1; d < 4; d++) for (const q of [(p + d) % KNOTS, (p + KNOTS - d) % KNOTS]) rest -= A[p * KNOTS + q] * knots[q]; // solo se tocan los vecinos
      knots[p] = clamp(rest / (A[p * KNOTS + p] * 1.0001), -limit, limit);
    }
  }
  return knots;
}

const prepared = new WeakMap(); // circuito → ficha → lo que no depende del piloto

/** Hoja de ruta de un piloto: adónde ir y a qué velocidad en cada punto. La prepara `Guide.plan`. */
const createPlan = (count) => ({
  line: new Float32Array(count), slope: new Float32Array(count), curve: new Float32Array(count), speed: new Float32Array(count),
  trims: new Float64Array(TRIM_NAMES.length), hurry: 1, weights: null, at: 0,
});

export class Guide {
  constructor(track, vehicle = track.vehicle) {
    this.track = track;
    this.vehicle = vehicle;
    this.limit = track.halfRoad - vehicle.halfWidth - EDGE;
    this.net = new Network(CORRECTOR_SHAPE);
    this.size = paceSize(track);
    this.knots = new Float64Array(knotCount(track));
    this.grip = new Float64Array(track.count);
    this.inverseWeight = 1 / (vehicle.mass * WORLD.gravity);
    if (!prepared.has(track)) prepared.set(track, { spline: splineBasis(track), lines: new Map() });
    const { spline, lines } = prepared.get(track);
    if (!lines.has(this.limit)) lines.set(this.limit, straightestLine(track, spline, this.limit));
    this.spline = spline;
    this.base = lines.get(this.limit);
  }

  /**
   * Convierte los pesos de un piloto en su hoja de ruta. Se hace una vez, al sentarlo en el coche.
   * @param caution 0 = al límite (ver `CAREFUL`)
   */
  plan(weights, at, caution = 0, plan = createPlan(this.track.count)) {
    const KNOTS = this.knots.length, GRIP_AT = LINE_AT + KNOTS, NET_AT = GRIP_AT + KNOTS;
    const { track, vehicle, knots, base, limit, grip, spline: { first, basis } } = this, { count, curvature, bank, spacing } = track;
    const { gravity } = WORLD, { line, slope, curve, speed, trims } = plan;
    for (let k = 0; k < trims.length; k++) trims[k] = TRIM_VALUES[k] * Math.exp(clamp(weights[at + k], -4, 4) * 0.5);
    for (let k = 0; k < KNOTS; k++) knots[k] = clamp(base[k] + weights[at + LINE_AT + k] * LINE_STEP, -limit, limit);
    const calm = Math.max(1 - CAREFUL.corner * caution, 0.4);
    for (let i = 0; i < count; i++) {
      let offset = 0, d1 = 0, d2 = 0, trust = 0;
      for (let a = 0, b = i * 12; a < 4; a++, b++) {
        const k = (first[i] + a) % KNOTS;
        offset += basis[b] * knots[k];
        d1 += basis[b + 4] * knots[k];
        d2 += basis[b + 8] * knots[k];
        trust += basis[b] * weights[at + GRIP_AT + k];
      }
      const q = 1 - curvature[i] * offset;
      line[i] = offset;
      slope[i] = d1;
      curve[i] = (curvature[i] * q + d2) / (q * q + d1 * d1);
      // v² · curvatura = agarre a esa velocidad; el peralte empuja hacia dentro y aprieta contra el suelo.
      const usable = grip[i] = vehicle.corneringGrip * TRUST * Math.exp(clamp(trust * GRIP_STEP, -1, 0.7));
      const turn = Math.abs(curve[i]), tilt = curvature[i] * curve[i] > 0 ? Math.abs(bank[i]) : 0, held = usable + tilt;
      const demand = turn * (1 - tilt * held) - usable * vehicle.downforce;
      speed[i] = (demand > 0 ? Math.min(vehicle.topSpeed, Math.sqrt((held * gravity) / demand)) : vehicle.topSpeed) * calm;
    }
    // Con mucha prudencia, en las rectas sigue pudiendo ir a fondo: solo se frena donde hay curva.
    const braking = trims[4] * Math.max(1 - CAREFUL.braking * caution, 0.3) * vehicle.brakeAccel;
    for (let i = 0; i < count; i++) if (Math.abs(curve[i]) < 0.0012) speed[i] = vehicle.topSpeed;
    for (let k = 2 * count - 1; k >= 0; k--) {
      const i = k % count, j = (i + 1) % count, v2 = speed[j] * speed[j];
      const most = grip[j] * (gravity + vehicle.downforce * v2), used = Math.min((Math.abs(curve[j]) * v2) / most, 1);
      const stop = Math.min(braking, most) * Math.max(Math.sqrt(1 - used * used), 0.15);
      speed[i] = Math.min(speed[i], Math.sqrt(v2 + 2 * stop * spacing * (1 - curvature[i] * line[i])));
    }
    plan.hurry = Math.max(1 - CAREFUL.hurry * caution, 0);
    plan.weights = weights;
    plan.at = at + NET_AT;
    return plan;
  }

  /** Velocidad que tocaría llevar en el punto `i` si se rueda a `shift` metros de la trazada. */
  target(plan, i, shift, downforceLoss = 0) {
    const { downforce } = this.vehicle, speed = plan.speed[i], air = downforce * speed * speed;
    return speed * Math.sqrt(clamp(1 - plan.curve[i] * shift, 0.5, 1.15) * (1 - (air * downforceLoss) / (WORLD.gravity + air)));
  }

  /** Mandos para seguir el plan, desplazado `shift` metros a la izquierda. */
  drive(car, plan, controls, shift = 0) {
    const { track, vehicle, net, limit } = this, { count, spacing } = track, { trims } = plan;
    const [pull, hold, yawGain, look, , early, bite, gas, slide, shy, wide] = trims;
    const v = Math.max(car.forwardSpeed, 6), drift = lateralSpeed(car);
    const near = (car.index + Math.round((v * look) / spacing)) % count;
    const edge = limit + 0.3, wanted = clamp(plan.line[near] + shift, -edge, edge), aside = wanted - plan.line[near];
    // Desplazado hasta el borde ya no sigue la forma de su trazada, sino la de la pista
    const follows = wanted === plan.line[near] + shift, shape = follows ? plan.curve[near] : track.curvature[near];
    const curve = shape / clamp(1 - shape * (follows ? aside : wanted), 0.5, 1.5), slope = follows ? plan.slope[near] : 0;
    // Volante: el giro de la trazada más lo que haga falta para volver a ella sin brusquedades
    const grip = vehicle.corneringGrip * (WORLD.gravity + vehicle.downforce * v * v), most = grip / v; // giro máximo a esa velocidad
    const spare = Math.max(1 - Math.abs(curve * v) / most, 0.2); // en plena curva casi no queda agarre para cambiar de línea
    const back = clamp((wanted - (car.offset + drift * look)) * pull, -9 * spare, 9 * spare);
    const yaw = curve * v + ((slope * v + back - drift) * hold) / v;
    const steer = yaw / most + (yaw - car.yawRate) * yawGain;
    // Pedales: el agarre que gasta en girar no lo tiene para empujar ni para frenar
    const calm = 1 - Math.min(shy * Math.max(Math.abs(wanted - car.offset) - 0.5, 0) + wide * Math.abs(aside), 0.3);
    const speed = this.target(plan, (car.index + Math.round((v * early) / spacing)) % count, aside, car.downforceLoss) * calm, extra = speed - car.forwardSpeed;
    const used = Math.min(Math.max(Math.abs(car.yawRate), Math.abs(yaw)) / most, 1), crossed = Math.abs(Math.atan2(car.sideSpeed, v));
    const throttle = extra > 0 ? Math.min(0.35 + extra * gas, 1) * Math.max(Math.sqrt(1 - used ** 4), 0.25) * clamp(1 - slide * (crossed - 0.07), 0, 1) : 0;
    const brake = extra < -0.4 ? Math.min(-extra * bite, 0.9) * Math.max(Math.sqrt(1 - used * used * 0.8), 0.25) : 0;

    const { input } = net, load = car.load[0] + car.load[1] + car.load[2] + car.load[3], far = (car.index + Math.round(v / spacing)) % count;
    input[0] = car.forwardSpeed / 60;
    input[1] = car.sideSpeed / 8;
    input[2] = car.yawRate - curve * v; //                       gira de más o de menos
    input[3] = squash((car.wheelSlip[0] + car.wheelSlip[1]) / 2); // cuánto margen queda delante y detrás
    input[4] = squash((car.wheelSlip[2] + car.wheelSlip[3]) / 2);
    input[5] = load * this.inverseWeight - 1; //                 ligero en las crestas, pesado en las vaguadas
    input[6] = squash((car.wheelSpin[0] + car.wheelSpin[1]) * 5); // bloqueo o patinaje de cada eje
    input[7] = squash((car.wheelSpin[2] + car.wheelSpin[3]) * 5);
    input[8] = clamp((wanted - car.offset) / 4, -2, 2);
    input[9] = wrapAngle(track.heading[car.index] + Math.atan(plan.slope[car.index]) - car.heading) * 3;
    input[10] = car.steer;
    input[11] = clamp(extra / 10, -2, 2);
    input[12] = (plan.curve[near] * grip) / vehicle.corneringGrip / 6; // cuánto exige la curva de aquí y la de dentro de 1 s
    input[13] = plan.curve[far] * 40;
    input[14] = (plan.speed[far] - speed) / 20;
    input[15] = aside / 6;
    net.use(plan.weights, plan.at);
    net.run();
    const turn = squash(net.output[0]), gasMore = squash(net.output[1]), brakeMore = squash(net.output[2]);
    controls.steer = clamp(steer + turn * CORRECTION, -1, 1);
    controls.throttle = clamp(throttle + gasMore * CORRECTION * (gasMore > 0 ? plan.hurry : 1), 0, 1);
    controls.brake = clamp(brake + brakeMore * CORRECTION * (brakeMore < 0 ? plan.hurry : 1), 0, 1);
    if (controls.throttle > 0.05 && brake === 0) controls.brake = 0; // nunca los dos pedales a la vez
  }
}
