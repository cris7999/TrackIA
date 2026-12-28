import { Network, genomeSize } from './network.js';
import { PHYSICS, VEHICLE } from '../sim/config.js';
import { CORNERING_GRIP } from '../sim/tire.js';
import { wrapAngle } from '../sim/track.js';

/** La IA decide cada N ticks (20 veces por segundo). */
export const DECIDE_EVERY = 3;

/** Límites (m) de las franjas de visión: la red recibe cuánto gira la pista en cada una. */
const BANDS = [0, 8, 18, 30, 45, 65, 90, 125];
const STATE_INPUTS = 14;
/** Entradas que la IA de carrera retoca: velocidad y margen sobre el ritmo (en m/s ÷ SPEED_SCALE y ÷ MARGIN_SCALE). */
export const SPEED_INPUT = 0, MARGIN_INPUT = 13;
export const SPEED_SCALE = 60, MARGIN_SCALE = 15;
/** Entrada con la posición a lo ancho: la IA de carrera la desplaza para cambiar de trazada. */
export const OFFSET_INPUT = 8;
/** Metros por delante a los que se lee el peralte: es donde apoyará el coche al reaccionar. */
const BANK_AHEAD = 15;

/**
 * Salidas: volante, gas y freno. El freno de mano se queda para el jugador: con él como cuarta
 * salida solo 7 de 15 poblaciones acababan el circuito en 90 generaciones; sin él, 14 de 15.
 */
export const NET_SHAPE = [STATE_INPUTS + BANDS.length - 1, 16, 3];
export const GENOME_SIZE = genomeSize(NET_SHAPE);

const INVERSE_WEIGHT = 1 / (VEHICLE.mass * PHYSICS.gravity);
/** Punta real: donde la resistencia del aire iguala al motor. */
export const TOP_SPEED = (() => {
  const { engineAccel, maxSpeed, airDrag } = PHYSICS, fade = engineAccel / maxSpeed;
  return airDrag > 0 ? (Math.sqrt(fade * fade + 4 * airDrag * engineAccel) - fade) / (2 * airDrag) : maxSpeed;
})();
const squash = (x) => x / (1 + Math.abs(x)); // un trompo no debe saturar la red

/**
 * "Notas de copiloto": velocidad orientativa en cada punto para poder tomar por el eje las
 * curvas que vienen, contando la distancia de frenada. La red la usa como referencia (puede
 * ir más rápido abriendo la trazada), pero sin ella muchas poblaciones tardan muchísimo más
 * en descubrir que hay que frenar antes de una horquilla.
 */
function buildPaceNotes(track) {
  const { count, curvature, bank, spacing } = track;
  const braking = 22; // m/s² de frenada cómoda
  const pace = new Float64Array(count);
  const { gravity, downforce } = PHYSICS;
  for (let i = 0; i < count; i++) {
    // v² · curvatura = agarre a esa velocidad. Lo aumentan la carga aerodinámica y el peralte, que
    // empuja hacia dentro y además aprieta el coche contra el suelo.
    const turn = Math.abs(curvature[i]), tilt = Math.abs(bank[i]), hold = CORNERING_GRIP + tilt;
    const demand = turn * (1 - tilt * hold) - CORNERING_GRIP * downforce;
    pace[i] = demand > 0 ? Math.min(TOP_SPEED, Math.sqrt((hold * gravity) / demand)) : TOP_SPEED;
  }
  for (let pass = 0; pass < 2; pass++) { // dos pasadas: el circuito es cerrado
    for (let i = count - 1; i >= 0; i--) {
      const ahead = pace[(i + 1) % count];
      pace[i] = Math.min(pace[i], Math.sqrt(ahead * ahead + 2 * braking * spacing));
    }
  }
  return pace;
}

/** Conecta un coche con una red: sensores de entrada y mandos de salida. */
export class Driver {
  constructor(track) {
    this.track = track;
    this.net = new Network(NET_SHAPE);
    this.pace = buildPaceNotes(track);
    this.bankAhead = Math.round(BANK_AHEAD / track.spacing);
    this.bandIndex = BANDS.map((d) => Math.round(d / track.spacing));
  }

  decide(car, controls) {
    this.sense(car);
    this.act(controls);
  }

  /** Rellena las entradas de la red con lo que percibe el coche. */
  sense(car) {
    const { track, bandIndex } = this;
    const input = this.net.input, heading = track.heading;
    const load = car.load[0] + car.load[1] + car.load[2] + car.load[3];
    // Movimiento
    input[SPEED_INPUT] = car.forwardSpeed / SPEED_SCALE;
    input[1] = car.sideSpeed / 15;
    input[2] = car.yawRate;
    // Neumáticos: cuánto margen queda delante (subviraje) y detrás (sobreviraje)
    input[3] = squash((car.wheelSlip[0] + car.wheelSlip[1]) / 2);
    input[4] = squash((car.wheelSlip[2] + car.wheelSlip[3]) / 2);
    input[5] = load * INVERSE_WEIGHT - 1; // coche ligero en las crestas, pesado en las vaguadas
    input[6] = squash((car.wheelSpin[0] + car.wheelSpin[1]) * 5); // bloqueo delantero
    input[7] = squash((car.wheelSpin[2] + car.wheelSpin[3]) * 5); // bloqueo o patinaje trasero
    // Posición y mandos
    input[OFFSET_INPUT] = car.offset / track.halfRoad;
    input[9] = wrapAngle(heading[car.index] - car.heading) * 2;
    input[10] = car.steer;
    input[11] = car.slope * 6;
    input[12] = track.bank[(car.index + this.bankAhead) % track.count] * 10;
    input[MARGIN_INPUT] = (car.forwardSpeed - this.pace[car.index]) / MARGIN_SCALE;
    let from = heading[car.index];
    for (let b = 1; b < bandIndex.length; b++) {
      const to = heading[car.index + bandIndex[b]];
      input[STATE_INPUTS + b - 1] = (to - from) * 1.5;
      from = to;
    }
  }

  /** Ejecuta la red y convierte sus salidas en mandos. */
  act(controls) {
    this.net.run();
    const out = this.net.output;
    controls.steer = out[0] > 1 ? 1 : out[0] < -1 ? -1 : out[0];
    controls.throttle = out[1] > 1 ? 1 : out[1] < 0 ? 0 : out[1];
    controls.brake = out[2] > 1 ? 1 : out[2] < 0 ? 0 : out[2];
  }
}
