import { TICK_RATE } from '../../sim/config.js';
import { createControls } from '../../sim/car.js';
import { GrandPrix } from '../../sim/grand-prix.js';
import { DECIDE_EVERY } from '../driver.js';
import { driveLane } from './lane-driver.js';
import { RaceDriver, createSeat } from './race-driver.js';

const RESCUE_TICKS = 5 * TICK_RATE, RESCUE_METERS = 6;

/**
 * Pilotos IA de una carrera: reparte cerebros entre los coches, decide por ellos y rescata a los
 * que se quedan atascados. Lo usan igual el juego y el entrenamiento. Si hay coches distintos, a cada uno
 * lo lleva un piloto que conoce su ficha.
 */
export class Crew {
  constructor(race) {
    this.race = race;
    const drivers = new Map();
    this.drivers = race.cars.map(({ vehicle }) => {
      if (!drivers.has(vehicle)) drivers.set(vehicle, new RaceDriver(race.track, vehicle));
      return drivers.get(vehicle);
    });
    this.controls = race.cars.map(createControls);
    this.seats = race.cars.map(() => createSeat());
    this.plans = race.cars.map(() => undefined); // hojas de ruta ya reservadas, para reutilizarlas
    this.mark = new Float64Array(race.size);
    this.rescues = new Int32Array(race.size);
  }

  /** Piloto completo en el coche `i`: ritmo y tráfico seguidos en un mismo array. */
  assign(i, racer, at = 0, caution = 0) {
    this.assignParts(i, racer, at, racer, at + this.drivers[i].guide.size, 0, caution);
  }

  /** Con `traffic` a null el coche va a lo suyo, sin mirar a nadie. */
  assignParts(i, pace, paceAt, traffic, trafficAt, lane = 0, caution = 0) {
    const plan = pace && this.drivers[i].guide.plan(pace, paceAt, caution, this.plans[i]);
    if (plan) this.plans[i] = plan;
    Object.assign(this.seats[i], createSeat({ plan, traffic, trafficAt, lane, caution }));
  }

  /** Rival de prácticas: mantiene su carril, a `lane` metros del eje, y no se aparta (ver `driveLane`). */
  assignLane(i, lane, push) {
    this.assignParts(i, null, 0, null, 0, lane);
    this.seats[i].push = push;
  }

  /** Deja el coche `i` en manos de otro (el jugador). */
  release(i) { this.assignParts(i, null, 0, null, 0); }

  start() {
    this.rescues.fill(0);
    for (const seat of this.seats) seat.shift = seat.turn = seat.aside = seat.tow = 0;
    this.race.cars.forEach((_, i) => { this.mark[i] = this.race.progress[i]; });
  }

  /** Llamar antes de cada `race.step(crew.controls)`. */
  think() {
    const { race, seats, drivers } = this, { ticks } = race;
    for (let i = 0; i < seats.length; i++) {
      const seat = seats[i];
      if (!seat.plan && !seat.push) continue;
      if ((ticks + i) % DECIDE_EVERY === 0 || ticks === 0) {
        if (seat.push) driveLane(race, i, this.controls[i], drivers[i].notes, seat.lane, seat.push);
        else drivers[i].decide(race, i, this.controls[i], seat);
      }
      if ((ticks + 1) % RESCUE_TICKS === 0) {
        // Quien ya ha salido y rueda bien orientado no se recoloca, aunque la marcha atrás le haya restado metros.
        const car = race.cars[i], leaving = car.forwardSpeed > 5 && Math.cos(car.heading - race.track.heading[car.index]) > 0.8;
        if (!leaving && race.progress[i] - this.mark[i] < RESCUE_METERS) { race.rescue(i); this.rescues[i]++; }
        this.mark[i] = race.progress[i];
      }
    }
  }
}

/** Niveles de dificultad: cuánto más lentos ruedan los rivales que al límite. */
export const LEVELS = Object.freeze([
  { id: 'facil', label: 'Fácil', slower: 0.15 },
  { id: 'medio', label: 'Medio', slower: 0.09 },
  { id: 'dificil', label: 'Difícil', slower: 0.04 },
  { id: 'experto', label: 'Experto', slower: 0 },
]);

const MOST_CAUTION = 0.4;
const SPREAD = 0.02; // lo que pierde por vuelta el rival más lento de una parrilla con el más rápido

/**
 * Prudencia con la que estos pilotos ruedan una fracción `slower` más lentos que al límite. La misma cifra frena más a
 * un coche que a otro, así que se busca para cada circuito y coche.
 */
export function cautionFor(track, racers, slower, best = soloLap(track, racers)) {
  if (!slower || !best) return 0;
  let low = 0, high = MOST_CAUTION;
  for (let k = 0; k < 7; k++) {
    const middle = (low + high) / 2, lap = soloLap(track, racers, middle);
    if (lap && lap < best * (1 + slower)) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * Los niveles, calibrados para estos pilotos: que Medio signifique lo mismo en todos los circuitos y coches.
 * @returns {{id: string, caution: number, spread: number, lap: number}[]} `spread`: prudencia de más del rival más lento
 */
export function rateLevels(track, racers) {
  const best = soloLap(track, racers);
  return LEVELS.map(({ id, slower }) => {
    const caution = cautionFor(track, racers, slower, best);
    return { id, caution, spread: cautionFor(track, racers, slower + SPREAD, best) - caution, lap: soloLap(track, racers, caution) };
  });
}

/** Mejor vuelta lanzada de un piloto solo en pista, en segundos (0 si no la completa). */
export function soloLap(track, racers, caution = 0) {
  const race = new GrandPrix(track, 1, 2), crew = new Crew(race);
  crew.assign(0, racers, 0, caution);
  crew.start();
  const limit = Math.max(180, track.length / 10); // s
  while (!race.finished(0) && race.seconds < limit) { crew.think(); race.step(crew.controls); }
  return race.finished(0) ? race.bestLap[0] : 0;
}
