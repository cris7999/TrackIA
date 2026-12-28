import { CONTACT, DT } from '../../sim/config.js';
import { lateralSpeed } from '../../sim/grand-prix.js';
import { BESIDE } from './traffic.js';

/** Recompensa de la IA de carrera. Tres puntos equivalen a un metro de ventaja. */
export const RACE_REWARD = Object.freeze({
  pace: 3, //             por metro recorrido en la manga
  overtake: 600, //        por adelantamiento limpio (una vez por rival)
  position: 80, //        por puesto ganado o perdido entre la salida y el final de la manga
  defend: 400, //         por tapar la línea a quien ataca por detrás (hasta esta cifra por rival)
  contact: 900, //        por toque provocado (se multiplica por la culpa, de 0 a 1)
  impact: 25, //          por m/s de fuerza de ese golpe
  pushing: 300, //        por segundo apoyado en otro coche, según la culpa
  victim: 20, //          por toque recibido sin culpa: que evite líos ajenos
  squeeze: 200, //        por segundo cerrándose sobre un coche que ya está al lado
  wall: 80, //            por golpe contra el muro
  shoulder: 15, //        por segundo en el arcén
});

const CAR_WIDTH = CONTACT.halfWidth * 2;
const ROOM = 0.9; //      m de aire que hay que dejar a cada lado de un coche en paralelo
const DEFEND_RANGE = 25, DEFEND_WIDTH = 4; // m por detrás y a los lados en que se puede tapar a alguien
const DEFEND_SECONDS = 2; // de defensa perfecta para cobrar el premio entero
const CLEAN_TICKS = 90; // un adelantamiento es limpio si no se han tocado en el último 1,5 s

/** Árbitro de una manga: observa la carrera tick a tick y lleva la cuenta de cada coche. */
export class Referee {
  constructor(race) {
    this.race = race;
    const n = race.size;
    this.from = new Float64Array(n);
    this.place = new Int32Array(n);
    this.points = new Float64Array(n); //  penalizaciones acumuladas (negativas)
    this.overtakes = new Int32Array(n);
    this.squeezed = new Float64Array(n); // s cerrando el hueco a otro
    this.walls = new Int32Array(n);
    this.side = new Int8Array(n * n); //   1 = i va por delante de j, -1 = detrás, 0 = sin decidir
    this.passed = new Uint8Array(n * n);
    this.defended = new Float64Array(n * n); // parte ya cobrada del premio por defenderse de cada rival
    this.lastWall = new Int32Array(n);
    race.onContact = (a, b, speed, blame, fresh) => {
      this.#contact(a, speed, blame, fresh);
      this.#contact(b, speed, 1 - blame, fresh);
    };
    race.onWall = (a) => {
      if (race.ticks - this.lastWall[a] > 30) { this.walls[a]++; this.points[a] -= this.reward.wall; }
      this.lastWall[a] = race.ticks;
    };
  }

  /** @param severity parte de las multas por contacto que se aplica (ver `PHASES`) */
  start(reward, severity = 1) {
    this.reward = reward;
    this.severity = severity;
    const { race } = this, n = race.size;
    for (const field of [this.points, this.overtakes, this.squeezed, this.walls, this.passed, this.defended]) field.fill(0);
    this.lastWall.fill(-1e6);
    for (let i = 0; i < n; i++) {
      this.from[i] = race.progress[i];
      this.place[i] = race.position(i);
      for (let j = 0; j < n; j++) this.side[i * n + j] = Math.sign(race.progress[i] - race.progress[j]);
    }
  }

  #contact(i, speed, blame, fresh) {
    const { reward, severity } = this;
    let fine = blame * reward.pushing * DT;
    if (fresh) fine += blame * (reward.contact + speed * reward.impact) + (1 - blame) * reward.victim;
    this.points[i] -= fine * severity;
  }

  /** Llamar tras cada `race.step`. */
  watch() {
    const { race, reward } = this, { cars, size: n, track } = race;
    for (let i = 0; i < n; i++) {
      if (cars[i].onShoulder) this.points[i] -= reward.shoulder * DT;
      for (let j = i + 1; j < n; j++) {
        const gap = race.gap(i, j);
        if (gap > -BESIDE && gap < BESIDE) {
          this.#squeeze(i, j, track.halfRoad);
          this.#squeeze(j, i, track.halfRoad);
          continue;
        }
        if (gap > 40 || gap < -40) continue;
        if (gap > 0) this.#defend(j, i, gap);
        else this.#defend(i, j, -gap);
        const now = gap < 0 ? 1 : -1, before = this.side[i * n + j];
        if (now === before) continue;
        this.side[i * n + j] = now;
        const winner = now > 0 ? i : j, loser = now > 0 ? j : i, pair = winner * n + loser;
        if (before === 0 || this.passed[pair]) continue;
        if (race.ticks - race.touching[i * n + j] < CLEAN_TICKS) continue;
        this.passed[pair] = 1;
        this.overtakes[winner]++;
        this.points[winner] += reward.overtake;
      }
    }
  }

  /**
   * `j` viene por detrás más rápido y `i` le tapa la línea: cuanto más alineado, menos hueco le deja.
   * Solo cuenta antes de que asome; con el rival ya al lado manda `#squeeze`. El premio por rival está
   * limitado: sin tope aprendían a rodar despacio para tener siempre a alguien a quien tapar.
   */
  #defend(i, j, gap) {
    if (gap > DEFEND_RANGE) return;
    const a = this.race.cars[i], b = this.race.cars[j];
    const closing = Math.min((b.forwardSpeed - a.forwardSpeed) / 3, 1);
    if (closing <= 0 || a.forwardSpeed < 15) return;
    const covered = 1 - Math.abs(b.offset - a.offset) / DEFEND_WIDTH, pair = i * this.race.size + j;
    if (covered <= 0 || this.defended[pair] >= 1) return;
    const share = (covered * closing * DT) / DEFEND_SECONDS;
    this.defended[pair] += share;
    this.points[i] += share * this.reward.defend;
  }

  /** `i` se cierra sobre `j`: le deja menos aire del debido y sigue yendo hacia él. */
  #squeeze(i, j, halfRoad) {
    const { cars } = this.race, a = cars[i], b = cars[j];
    const across = b.offset - a.offset, side = across > 0 ? 1 : -1;
    const room = Math.abs(across) - CAR_WIDTH;
    if (room > ROOM) return;
    const towards = side * lateralSpeed(a) - Math.max(side * lateralSpeed(b), 0);
    // Pista que le queda al otro entre su costado y el borde
    const edge = halfRoad - side * b.offset - CONTACT.halfWidth;
    const pinned = edge < ROOM;
    if (towards < 0.3 && !(pinned && side * lateralSpeed(a) > -0.2)) return;
    const amount = (1 - Math.max(room, 0) / ROOM) * DT;
    this.squeezed[i] += amount;
    this.points[i] -= amount * this.reward.squeeze * this.severity;
  }

  score(i) {
    const { race, reward } = this;
    return (race.progress[i] - this.from[i]) * reward.pace + (this.place[i] - race.position(i)) * reward.position + this.points[i];
  }
}
