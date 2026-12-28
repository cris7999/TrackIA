import { DT } from '../../sim/config.js';
import { claim, intrusion } from './give-room.js';
import { parallelRange } from './traffic.js';

/** Recompensa de la IA de carrera. Tres puntos equivalen a un metro de ventaja. */
export const RACE_REWARD = Object.freeze({
  pace: 3, //             por metro recorrido en la manga
  overtake: 1000, //       por adelantamiento limpio (una vez por rival)
  position: 80, //        por puesto ganado o perdido entre la salida y el final de la manga
  defend: 400, //         por tapar la línea a quien ataca por detrás (hasta esta cifra por rival)
  contact: 800, //        por toque provocado (se multiplica por la culpa, de 0 a 1)
  impact: 25, //          por m/s de fuerza de ese golpe
  pushing: 300, //        por segundo apoyado en otro coche, según la culpa
  invade: 700, //         extra si el toque es a un coche que ya tenía ese sitio (de lado o cruzándose)
  victim: 20, //          por toque recibido sin culpa: que evite líos ajenos
  squeeze: 200, //        por segundo cerrándose sobre un coche que ya está al lado o a punto de asomar
  jerk: 25, //            por cada giro del volante de 0 a tope: movimientos suaves y previsibles
  wall: 150, //            por golpe contra el muro
  shoulder: 60, //        por segundo en el arcén
});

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
    this.wheel = new Float64Array(n); //    volante en el tick anterior
    race.onContact = (a, b, speed, blame, fresh) => {
      this.#contact(a, b, speed, blame, fresh);
      this.#contact(b, a, speed, 1 - blame, fresh);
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
    for (const field of [this.points, this.overtakes, this.squeezed, this.walls, this.passed, this.defended, this.wheel]) field.fill(0);
    this.lastWall.fill(-1e6);
    for (let i = 0; i < n; i++) {
      this.from[i] = race.progress[i];
      this.place[i] = race.position(i);
      for (let j = 0; j < n; j++) this.side[i * n + j] = Math.sign(race.progress[i] - race.progress[j]);
    }
  }

  #contact(i, j, speed, blame, fresh) {
    const { reward, severity } = this;
    let fine = blame * reward.pushing * DT;
    if (fresh) fine += blame * (reward.contact + speed * reward.impact) + (1 - blame) * reward.victim;
    this.points[i] -= fine * severity;
    // Quitarle el sitio a quien ya lo tenía se paga entero desde los primeros duelos.
    if (fresh) this.points[i] -= blame * claim(this.race, i, j) * reward.invade;
  }

  /** Llamar tras cada `race.step`, con los mandos que se le dieron. */
  watch(controls) {
    const { race, reward } = this, { cars, size: n } = race, parallel = parallelRange(race);
    if (controls) this.#wheels(controls);
    for (let i = 0; i < n; i++) {
      if (cars[i].onShoulder) this.points[i] -= reward.shoulder * DT;
      for (let j = i + 1; j < n; j++) {
        const gap = race.gap(i, j);
        if (gap > -parallel && gap < parallel) {
          this.#squeeze(i, j);
          this.#squeeze(j, i);
          continue;
        }
        if (gap > 40 || gap < -40) continue;
        if (gap > 0) this.#guard(j, i, gap);
        else this.#guard(i, j, -gap);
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

  #wheels(controls) {
    const { race, wheel, reward } = this;
    for (let i = 0; i < race.size; i++) {
      const { steer } = controls[i], change = Math.abs(steer - wheel[i]);
      wheel[i] = steer;
      this.points[i] -= change * reward.jerk;
    }
  }

  /**
   * `j` viene por detrás más rápido y `i` le tapa la línea: cuanto más alineado, menos hueco le deja.
   * Solo cuenta hasta que el rival se gana el carril (`claim`): desde ahí cerrarse es falta. El premio por rival está
   * limitado: sin tope aprendían a rodar despacio para tener siempre a alguien a quien tapar.
   */
  #guard(i, j, gap) {
    if (gap > DEFEND_RANGE) return;
    if (claim(this.race, i, j) > 0) { this.#squeeze(i, j); return; }
    const a = this.race.cars[i], b = this.race.cars[j];
    const closing = Math.min((b.forwardSpeed - a.forwardSpeed) / 3, 1);
    if (closing <= 0 || a.forwardSpeed < 15) return;
    const covered = 1 - Math.abs(b.offset - a.offset) / DEFEND_WIDTH, pair = i * this.race.size + j;
    if (covered <= 0 || this.defended[pair] >= 1) return;
    const share = (covered * closing * DT) / DEFEND_SECONDS;
    this.defended[pair] += share;
    this.points[i] += share * this.reward.defend;
  }

  /** `i` se cierra sobre `j`, que tiene derecho a su sitio. */
  #squeeze(i, j) {
    const right = claim(this.race, i, j);
    if (right === 0) return;
    const excess = intrusion(this.race, i, j, right);
    if (excess < 0.3) return;
    const amount = Math.min(excess / 2, 1) * right * DT;
    this.squeezed[i] += amount;
    this.points[i] -= amount * this.reward.squeeze;
  }

  score(i) {
    const { race, reward } = this;
    return (race.progress[i] - this.from[i]) * reward.pace + (this.place[i] - race.position(i)) * reward.position + this.points[i];
  }
}
