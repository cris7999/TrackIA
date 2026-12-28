import { TICK_RATE } from '../../sim/config.js';
import { createControls } from '../../sim/car.js';
import { GrandPrix } from '../../sim/grand-prix.js';
import { DECIDE_EVERY } from '../driver.js';
import { driveLane } from './lane-driver.js';
import { PACE_SIZE, RaceDriver, createSeat } from './race-driver.js';

const RESCUE_TICKS = 5 * TICK_RATE, RESCUE_METERS = 6;

/**
 * Pilotos IA de una carrera: reparte cerebros entre los coches, decide por ellos y rescata a los
 * que se quedan atascados. Lo usan igual el juego y el entrenamiento.
 */
export class Crew {
  constructor(race) {
    this.race = race;
    this.driver = new RaceDriver(race.track);
    this.controls = race.cars.map(createControls);
    this.seats = race.cars.map(() => createSeat());
    this.mark = new Float64Array(race.size);
    this.rescues = new Int32Array(race.size);
  }

  /** Piloto completo en el coche `i`: ritmo y tráfico seguidos en un mismo array. */
  assign(i, racer, at = 0, caution = 0) {
    this.assignParts(i, racer, at, racer, at + PACE_SIZE, 0, caution);
  }

  /** Con `traffic` a null el coche va a lo suyo, sin mirar a nadie. */
  assignParts(i, pace, paceAt, traffic, trafficAt, lane = 0, caution = 0) {
    Object.assign(this.seats[i], createSeat({ pace, paceAt, traffic, trafficAt, lane, caution }));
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
    for (const seat of this.seats) seat.shift = seat.turn = seat.aside = 0;
    this.race.cars.forEach((_, i) => { this.mark[i] = this.race.progress[i]; });
  }

  /** Llamar antes de cada `race.step(crew.controls)`. */
  think() {
    const { race, seats } = this, { ticks } = race;
    for (let i = 0; i < seats.length; i++) {
      const seat = seats[i];
      if (!seat.pace && !seat.push) continue;
      if ((ticks + i) % DECIDE_EVERY === 0 || ticks === 0) {
        if (seat.push) driveLane(race, i, this.controls[i], this.driver.pace.pace, seat.lane, seat.push);
        else this.driver.decide(race, i, this.controls[i], seat);
      }
      if ((ticks + 1) % RESCUE_TICKS === 0) {
        if (race.progress[i] - this.mark[i] < RESCUE_METERS) { race.rescue(i); this.rescues[i]++; }
        this.mark[i] = race.progress[i];
      }
    }
  }
}

/** Mejor vuelta lanzada de un piloto solo en pista, en segundos (0 si no la completa). */
export function soloLap(track, racers, caution = 0) {
  const race = new GrandPrix(track, 1, 2), crew = new Crew(race);
  crew.assign(0, racers, 0, caution);
  crew.start();
  while (!race.finished(0) && race.seconds < 180) { crew.think(); race.step(crew.controls); }
  return race.finished(0) ? race.bestLap[0] : 0;
}
