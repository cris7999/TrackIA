import { CONTACT, DT, TICK_RATE } from './config.js';
import { Car } from './car.js';
import { overlap, resolveContacts } from './contact.js';

export const MAX_CARS = 8;
const GRID = Object.freeze({ first: 9, gap: 8, lateral: 3.6 }); // m: de la línea al primero, entre puestos, a cada lado
const MARK_SPACING = 12; // m entre marcas de cronometraje
const GHOST_TICKS = Math.round(1.5 * TICK_RATE); //  transparente tras recolocarse
const LANE_MEMORY = 0.8; // s que se recuerda por dónde iba cada coche, para saber quién se ha cruzado
const CAR_LENGTH = CONTACT.halfLength * 2;

/** Casilla de parrilla: metros por detrás de la línea y a qué lado del eje. */
export const gridPlace = (slot) => ({ back: GRID.first + slot * GRID.gap, lateral: slot % 2 ? -GRID.lateral : GRID.lateral });

/**
 * Carrera en grupo: varios coches que chocan, parrilla, vueltas, rebufo y clasificación. Sin render
 * ni IA: quien llama aporta los mandos de cada coche. La usan el juego y el entrenamiento.
 */
export class GrandPrix {
  constructor(track, size, laps = 3) {
    this.track = track;
    this.size = size;
    this.laps = laps;
    this.cars = Array.from({ length: size }, () => new Car(track));
    this.lane = new Float64Array(size); //      m del eje a los que venía circulando
    this.solid = new Uint8Array(size);
    this.ghost = new Int32Array(size); //       ticks de transparencia restantes
    this.progress = new Float64Array(size); //  m desde la línea de salida, sumando vueltas
    this.lastS = new Float64Array(size);
    this.lap = new Int32Array(size); //         vueltas completadas
    this.lapStart = new Float64Array(size);
    this.lastLap = new Float64Array(size);
    this.bestLap = new Float64Array(size);
    this.time = new Float64Array(size); //      tiempo final, 0 si sigue en carrera
    this.contacts = new Int32Array(size); //    toques con otros coches
    this.fault = new Float64Array(size); //     de ellos, los que ha provocado
    this.touching = new Int32Array(size * size); // último tick en contacto, para contar cada toque una vez
    this.order = Array.from({ length: size }, (_, i) => i);
    this.onContact = null; //                   (a, b, velocidad, culpa de a [0..1])
    this.onWall = null; //                      (a, velocidad)
    this.hit = (a, b, speed) => this.#hit(a, b, speed);
    this.reset();
  }

  /** Parrilla en zigzag. `slots[i]` = puesto de salida del coche i (0 = pole). */
  reset(slots = this.cars.map((_, i) => i)) {
    this.ticks = 0;
    this.clear();
    this.cars.forEach((_, i) => this.placeGrid(i, slots[i]));
    this.#sort();
  }

  /** Tras colocar los coches a mano: fija la clasificación y la vuelta en que está cada uno. */
  settle() {
    for (let i = 0; i < this.size; i++) {
      this.lap[i] = Math.max(Math.floor(this.progress[i] / this.track.length), 0);
      this.lapStart[i] = -1; // sin cronometrar: no empezó la vuelta en la línea
    }
    this.#sort();
  }

  clear() {
    for (const field of [this.ghost, this.lap, this.lapStart, this.lastLap, this.bestLap, this.time, this.contacts, this.fault]) field.fill(0);
    this.touching.fill(-1e6);
    this.solid.fill(1);
    this.ticks = 0;
  }

  placeGrid(i, slot) {
    const { back, lateral } = gridPlace(slot);
    this.place(i, -back, lateral);
  }

  /** Sitúa el coche a `progress` metros de la salida (puede ser negativo) y a `speed` m/s. */
  place(i, progress, lateral, speed = 0) {
    const car = this.cars[i], { length } = this.track;
    car.placeAt(((progress % length) + length) % length, lateral);
    car.vx = Math.cos(car.heading) * speed;
    car.vy = Math.sin(car.heading) * speed;
    car.forwardSpeed = speed;
    car.yawRate = speed * this.track.curvature[car.index];
    car.draft = 0;
    this.lane[i] = car.offset;
    this.progress[i] = progress;
    this.lastS[i] = car.s;
  }

  get seconds() { return this.ticks * DT; }

  step(controls) {
    const { cars, size } = this;
    this.ticks++;
    this.#drafts();
    for (let i = 0; i < size; i++) cars[i].step(controls[i]);
    this.#ghosts();
    resolveContacts(cars, this.solid, this.hit);
    for (let i = 0; i < size; i++) this.#advance(i);
    this.#sort();
  }

  /** Metros que `b` lleva de ventaja a `a` sobre la pista (negativo = va detrás), sin contar vueltas. */
  gap(a, b) {
    const { length } = this.track;
    const d = this.cars[b].s - this.cars[a].s;
    return d > length / 2 ? d - length : d < -length / 2 ? d + length : d;
  }

  position(i) { return this.order.indexOf(i) + 1; }
  finished(i) { return this.time[i] > 0; }

  /** Recoloca un coche atascado en el centro, parado y transparente hasta que tenga sitio. */
  rescue(i) {
    this.place(i, this.progress[i], 0);
    this.ghost[i] = GHOST_TICKS;
    this.solid[i] = 0;
  }

  #advance(i) {
    const { length } = this.track, s = this.cars[i].s;
    let ds = s - this.lastS[i];
    if (ds > length / 2) ds -= length;
    else if (ds < -length / 2) ds += length;
    this.lastS[i] = s;
    this.lane[i] += ((this.cars[i].offset - this.lane[i]) * DT) / LANE_MEMORY;
    this.progress[i] += ds;
    const line = (this.lap[i] + 1) * length;
    if (this.progress[i] < line) return;
    const at = (this.ticks - (ds > 0 ? Math.min((this.progress[i] - line) / ds, 1) : 0)) * DT;
    this.lap[i]++;
    this.lastLap[i] = this.lapStart[i] < 0 ? 0 : at - this.lapStart[i];
    this.lapStart[i] = at;
    if (this.lastLap[i] > 0 && (!this.bestLap[i] || this.lastLap[i] < this.bestLap[i])) this.bestLap[i] = this.lastLap[i];
    if (this.lap[i] === this.laps) this.time[i] = at;
  }

  /** Inserción: casi siempre está ya ordenado. */
  #sort() {
    const { order } = this;
    for (let k = 1; k < order.length; k++) {
      const i = order[k];
      let j = k - 1;
      while (j >= 0 && this.#ahead(i, order[j])) { order[j + 1] = order[j]; j--; }
      order[j + 1] = i;
    }
  }

  #ahead(a, b) {
    if (this.time[a] && this.time[b]) return this.time[a] < this.time[b];
    if (this.time[a] || this.time[b]) return this.time[a] > 0;
    return this.progress[a] > this.progress[b];
  }

  /** Rebufo: menos resistencia del aire cuanto más cerca y más alineado se va detrás de otro. */
  #drafts() {
    const { cars, size } = this;
    for (let a = 0; a < size; a++) {
      let draft = 0;
      if (cars[a].forwardSpeed > 15) {
        for (let b = 0; b < size; b++) {
          if (b === a) continue;
          const gap = this.gap(a, b) - CAR_LENGTH;
          if (gap < -1 || gap > CONTACT.draftLength) continue;
          const aside = Math.abs(cars[b].offset - cars[a].offset) / CONTACT.draftWidth;
          if (aside < 1) draft = Math.max(draft, (1 - Math.max(gap, 0) / CONTACT.draftLength) * (1 - aside * aside));
        }
      }
      cars[a].draft = draft * CONTACT.draftMax;
    }
  }

  #ghosts() {
    for (let i = 0; i < this.size; i++) {
      if (this.solid[i]) continue;
      if (--this.ghost[i] > 0) continue;
      let clear = true; // no se materializa dentro de otro
      for (let j = 0; j < this.size && clear; j++) if (j !== i && overlap(this.cars[i], this.cars[j])) clear = false;
      if (clear) this.solid[i] = 1;
    }
  }

  #hit(a, b, speed) {
    if (b < 0) { this.onWall?.(a, speed); return; }
    const pair = a * this.size + b, fresh = this.ticks - this.touching[pair] > TICK_RATE / 2;
    this.touching[pair] = this.ticks;
    const blame = this.blame(a, b);
    if (fresh) {
      this.contacts[a]++; this.contacts[b]++;
      this.fault[a] += blame; this.fault[b] += 1 - blame;
    }
    this.onContact?.(a, b, speed, blame, fresh);
  }

  /**
   * Culpa de `a` en un toque con `b`, de 0 a 1. Por alcance es del que va detrás, salvo que el de
   * delante se le haya cruzado: porque va de lado ahora mismo o porque venían por carriles distintos y
   * ha sido él quien ha cambiado. En paralelo, del que se mueve hacia el otro: el que mantiene su
   * línea tiene derecho a su hueco.
   */
  blame(a, b) {
    const gap = this.gap(a, b);
    if (Math.abs(gap) > CAR_LENGTH * 0.75) {
      const f = gap > 0 ? b : a, r = gap > 0 ? a : b, front = this.cars[f], rear = this.cars[r];
      const across = lateralSpeed(front) * Math.sign(rear.offset - front.offset) - lateralSpeed(rear) * Math.sign(rear.offset - front.offset);
      let cut = Math.min(Math.max((across - 1.5) / 4, 0), 0.7);
      const apart = this.lane[r] - this.lane[f];
      if (Math.abs(apart) > 1.2) {
        const moved = Math.sign(apart) * (front.offset - this.lane[f] - (rear.offset - this.lane[r]));
        cut = Math.max(cut, Math.min(Math.max(moved - 0.3, 0), 0.9));
      }
      return gap > 0 ? 1 - cut : cut;
    }
    const side = this.cars[b].offset > this.cars[a].offset ? 1 : -1;
    const towardsB = side * lateralSpeed(this.cars[a]), towardsA = -side * lateralSpeed(this.cars[b]);
    const difference = towardsB - towardsA;
    return Math.min(Math.max(0.5 + difference / 2, 0), 1);
  }
}

/** Velocidad con que el coche se desplaza a lo ancho de la pista, positiva hacia la izquierda. */
export function lateralSpeed(car) {
  const t = car.track, i = car.index;
  return t.dirX[i] * car.vy - t.dirY[i] * car.vx;
}

/**
 * Diferencias en segundos entre coches: apunta cuándo pasa cada uno por cada marca de la pista, así
 * la distancia entre dos es exacta aunque vayan a velocidades distintas.
 */
export class GapClock {
  constructor(race, laps = race.laps) {
    this.race = race;
    this.marks = Math.ceil(((laps + 1) * race.track.length) / MARK_SPACING) + 2;
    this.times = new Float32Array(race.size * this.marks);
    this.next = new Int32Array(race.size);
  }

  reset() { this.next.fill(0); }

  /** Llamar tras cada `race.step`. */
  watch() {
    const { race, next, marks } = this;
    for (let i = 0; i < race.size; i++) {
      while (next[i] < marks && race.progress[i] >= next[i] * MARK_SPACING) this.times[i * marks + next[i]++] = race.seconds;
    }
  }

  /** Segundos que `behind` va por detrás de `ahead`; 0 si aún no ha pasado por ninguna marca. */
  between(ahead, behind) {
    const { race, marks } = this;
    if (race.time[ahead] && race.time[behind]) return race.time[behind] - race.time[ahead];
    const mark = this.next[behind] - 1;
    if (mark < 0 || mark >= this.next[ahead]) return 0;
    return Math.max(this.times[behind * marks + mark] - this.times[ahead * marks + mark], 0);
  }
}
