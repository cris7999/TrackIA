import { DT } from '../../sim/config.js';
import { wrapAngle } from '../../sim/track.js';
import { DECIDE_EVERY, buildPaceNotes } from '../driver.js';
import { Network, genomeSize } from '../network.js';
import { ROOM, giveRoom } from './give-room.js';
import { Guide, paceSize } from './guide.js';
import { easeOff, recover } from './recover.js';
import { TOW, straightAhead, towShift } from './tow.js';
import { MIRROR_FROM, MIRROR_SIGN, TRAFFIC_INPUTS, senseTraffic } from './traffic.js';

/** Lo que la capa de tráfico ve además del radar: velocidad, posición, orientación, margen y curvas. */
const CONTEXT_INPUTS = 7;
const CONTEXT_MIRROR = [1, -1, -1, -1, 1, -1, -1];
export const TRAFFIC_SHAPE = [TRAFFIC_INPUTS + CONTEXT_INPUTS, 14, 3];
export const TRAFFIC_SIZE = genomeSize(TRAFFIC_SHAPE);
/** Un piloto de carrera completo: los pesos de ritmo, que dependen del circuito, seguidos de los de tráfico. */
export const racerSize = (track) => paceSize(track) + TRAFFIC_SIZE;

const MAX_SHIFT = 8; //       m que puede apartarse de su trazada
const MAX_CORRECTION = 0.5; // volante que añade directamente

/** Cambio máximo por decisión (20 por segundo): sin volantazos, se le ve venir. */
const SHIFT_STEP = 0.05, TURN_STEP = 0.12; // de MAX_SHIFT (8 m/s) y de MAX_CORRECTION

const DECISION = DECIDE_EVERY * DT;
const ASIDE_FADE = 0.93; // por decisión: sin nadie a quien respetar, en medio segundo recupera la mitad de su línea

const PRUDENCE = 6; //     con 1/6 de prudencia o más ya no puede pedir más gas que el de su ritmo
const EDGE = 1; //         m al borde de la pista: hasta ahí se aparta de su trazada para dejar sitio

const toward = (from, to, step) => (to > from + step ? from + step : to < from - step ? from - step : to);
const unit = (x) => (x > 1 ? 1 : x < -1 ? -1 : x);
const pedal = (x) => (x > 1 ? 1 : x < 0 ? 0 : x);

/** Lo que sabe el piloto de cada coche: su hoja de ruta, qué red de tráfico lleva y (abajo) la línea que va siguiendo. */
export const createSeat = (parts) => ({
  plan: null, //                                          trazada y velocidades (ver `Guide.plan`)
  traffic: null, trafficAt: 0, //                         pesos de la red de tráfico
  lane: 0, caution: 0, push: 0, //                        ver `decide` y, para `push`, `Crew.assignLane`
  shift: 0, turn: 0, aside: 0, tow: 0, //                 lo que ya se ha apartado: se mueve poco a poco
  ...parts,
});

/**
 * Piloto de carrera, en dos capas.
 *   - Ritmo (`Guide`): sigue su trazada con su perfil de velocidad. Sabe ir rápido solo.
 *   - Tráfico: una red que mira a los rivales y corrige a la anterior. Le dice por qué línea ir (la
 *     desplaza a un lado) y añade o quita volante, gas y freno.
 * Sin nadie cerca la corrección vale cero: en aire limpio conduce exactamente la capa de ritmo.
 * La red de tráfico se consulta dos veces, con la escena y con su reflejo, y se combinan: así lo que
 * aprende con un rival a la izquierda vale igual a la derecha. Sin eso cogían la manía de irse
 * siempre hacia el mismo lado.
 * Lo que pide la red de tráfico se aplica poco a poco, y por encima de todo manda `giveRoom`: no se
 * invade el sitio de quien ya está al lado o a punto de asomar.
 * El único estado (la línea que lleva cada uno) está en `seat`: una instancia sirve para todos.
 */
export class RaceDriver {
  constructor(track, vehicle = track.vehicle) {
    this.guide = new Guide(track, vehicle);
    this.notes = buildPaceNotes(track, vehicle); // velocidad orientativa por el eje, para ceder sitio
    this.track = track;
    this.bands = [0, 30, 90].map((d) => Math.round(d / track.spacing)); // m por delante en los que mira cuánto gira la pista
    this.traffic = new Network(TRAFFIC_SHAPE);
    this.halfRoad = track.halfRoad;
    this.straight = straightAhead(track);
    this.scene = new Float32Array(TRAFFIC_SHAPE[0]);
  }

  /**
   * @param seat de `Crew`. `lane`: metros que se aparta siempre de su trazada. La prudencia (`caution`) ya
   * está en su hoja de ruta; aquí solo limita cuánto se deja apretar por los demás.
   */
  decide(race, me, controls, seat) {
    if (!recover(race.cars[me], controls)) this.#drive(race, me, controls, seat);
    easeOff(race.cars[me], controls);
  }

  #drive(race, me, controls, seat) {
    const { guide, traffic, track, halfRoad, bands } = this, car = race.cars[me];
    const { plan, traffic: trafficWeights, trafficAt, lane, caution } = seat;
    if (!trafficWeights) { guide.drive(car, plan, controls, lane); return; }
    const input = this.scene;
    const weight = senseTraffic(race, me, input, 0);
    if (weight === 0 && seat.shift === 0 && seat.turn === 0 && seat.tow === 0 && Math.abs(seat.aside) < 0.05) {
      guide.drive(car, plan, controls);
      return;
    }
    const { heading } = track, here = heading[car.index], soon = heading[car.index + bands[1]], later = heading[car.index + bands[2]];
    let i = TRAFFIC_INPUTS;
    input[i++] = car.forwardSpeed / 60;
    input[i++] = car.yawRate;
    input[i++] = car.offset / halfRoad;
    input[i++] = wrapAngle(here - car.heading) * 2;
    input[i++] = (car.forwardSpeed - guide.target(plan, car.index, car.offset - plan.line[car.index])) / 15; // margen sobre su ritmo
    input[i++] = (soon - here) * 1.5; //  curva inmediata
    input[i++] = (later - soon) * 1.5; // la que viene
    traffic.use(trafficWeights, trafficAt);
    const out = traffic.output;
    traffic.input.set(input);
    traffic.run();
    let shift = out[0], turn = out[1], push = out[2];
    for (let k = 0; k < TRAFFIC_INPUTS; k++) traffic.input[k] = input[MIRROR_FROM[k]] * MIRROR_SIGN[k];
    for (let k = 0; k < CONTEXT_INPUTS; k++) traffic.input[TRAFFIC_INPUTS + k] = input[TRAFFIC_INPUTS + k] * CONTEXT_MIRROR[k];
    traffic.run();
    shift = unit((shift - out[0]) / 2) * weight;
    turn = unit((turn - out[1]) / 2) * weight;
    push = unit((push + out[2]) / 2) * weight;
    // Que le ataquen no le hace más rápido: el prudente sigue a su ritmo también con alguien detrás.
    if (push > 0) push *= Math.max(1 - caution * PRUDENCE, 0);
    shift = seat.shift = toward(seat.shift, shift, SHIFT_STEP);
    turn = seat.turn = toward(seat.turn, turn, TURN_STEP);
    seat.tow = toward(seat.tow, towShift(race, me, this.straight), TOW.step);
    guide.drive(car, plan, controls, shift * MAX_SHIFT + seat.aside + seat.tow);
    controls.steer = unit(controls.steer + turn * MAX_CORRECTION);
    controls.throttle = pedal(controls.throttle + push);
    controls.brake = pedal(controls.brake - (push > 0 ? push : push < -0.25 ? (push + 0.25) * 1.3 : 0));
    let excess = giveRoom(race, me, controls, this.notes);
    if (halfRoad - Math.sign(excess) * car.offset - car.vehicle.halfWidth < EDGE) excess = 0;
    seat.aside = Math.min(Math.max(seat.aside * ASIDE_FADE + excess * ROOM.yield * DECISION, -MAX_SHIFT), MAX_SHIFT);
  }
}
