import { $, h, setText } from '../ui/dom.js';
import { formatTime } from '../ui/format.js';
import { DriverInput } from '../ui/input.js';
import { MiniMap } from '../ui/minimap.js';
import { overlay } from '../ui/overlay.js';
import { DT } from '../sim/config.js';
import { GapClock, GrandPrix } from '../sim/grand-prix.js';
import { Crew } from '../ai/racing/crew.js';
import { RACER_SIZE } from '../ai/racing/race-driver.js';
import { ChaseCamera } from '../render/chase-camera.js';
import { AirLines } from '../render/air-lines.js';
import { PLAYER_COLOR } from '../render/car-mesh.js';
import { roughness } from '../render/car-pose.js';
import { Pack } from '../render/pack.js';
import { SkidMarks } from '../render/skid-marks.js';

const COUNTDOWN = 3;
const MAX_STEPS = 6; //      si un frame se atasca, el juego se ralentiza en vez de saltar
const HUD_INTERVAL = 0.2; // s entre refrescos de la clasificación
const RESULT_DELAY = 1.4;
const STUCK_SECONDS = 2.5;
const PLAYER = 0;
const SPREAD = 0.04; //      prudencia que separa al rival más rápido del más lento

/** Rivales de carrera: nombre y color fijos. */
export const RIVALS = [
  ['Alba', '#4cc9f0'], ['Bruma', '#ff6b9d'], ['Cierzo', '#b388ff'], ['Duna', '#ffd23f'],
  ['Eco', '#7ae582'], ['Faro', '#e0e6f5'], ['Gala', '#2f9e8f'],
];

/**
 * Carrera en circuito contra IAs, con contacto real: parrilla, vueltas y clasificación. Aquí no hay
 * fantasmas; el modo contrarreloj está en `race-mode.js`.
 */
export class GrandPrixMode {
  constructor(app) {
    this.app = app;
    this.input = new DriverInput();
    this.camera = new ChaseCamera(app.stage);
  }

  /**
   * @param options.racers {racers, count} pilotos de un modelo de carrera
   * @param options.guests {vehicle, racers} otro coche de la categoría y sus pilotos: uno de cada dos rivales lo lleva
   * @param options.rivals número de rivales
   * @param options.slot puesto de salida del jugador, 0 = pole
   * @param options.caution prudencia de los rivales: 0 = al límite (ver `RaceDriver.decide`)
   */
  enter(options) {
    const { stage, track } = this.app, { rivals, laps, guests = null, returnTo = 'menu' } = options;
    this.options = options;
    this.returnTo = returnTo;
    this.track = track;
    this.entries = [{ name: 'Tú', color: PLAYER_COLOR, label: false },
      ...RIVALS.slice(0, rivals).map(([name, color]) => ({ name, color, label: true }))];
    // Con parrilla mixta se alternan: el primer rival lleva el otro coche, el segundo el del jugador…
    this.vehicles = this.entries.map((_, i) => (guests && i % 2 ? guests.vehicle : track.vehicle));
    this.race = new GrandPrix(track, rivals + 1, laps, this.vehicles);
    this.camera.setCar(track.vehicle);
    this.crew = new Crew(this.race);
    this.clock = new GapClock(this.race);
    this.race.onContact = (a, b, speed) => { if (a === PLAYER || b === PLAYER) this.#jolt(speed); };
    this.race.onWall = (a, speed) => { if (a === PLAYER) this.#jolt(speed); };
    this.pack = new Pack(stage.scene, this.race, this.entries);
    this.skids = this.race.cars.map(() => new SkidMarks(stage.scene));
    this.air = new AirLines(stage.scene);
    stage.setInset(0);
    this.map = new MiniMap(track, 170, 150, { outlined: true });
    $('hud-map').replaceChildren(this.map.element);
    this.dots = this.entries.map(() => null);
    for (let i = rivals; i >= 0; i--) this.dots[i] = this.map.addDot(this.entries[i].color, i === PLAYER ? 7 : 5);
    this.#buildHud();
    $('hud-key-return').textContent = 'volver a la pista';
    $('hud').hidden = false;
    $('hud').classList.add('racing');
    this.restart();
  }

  exit() {
    overlay.hide();
    $('hud').hidden = true;
    $('hud').classList.remove('racing');
    this.pack.dispose();
    for (const skids of this.skids) skids.dispose();
    this.air.dispose();
    $('hud-tow').classList.remove('on');
  }

  restart() {
    overlay.hide();
    this.table = null;
    const { race, crew, options } = this;
    // El jugador sale donde ha elegido y los rivales ocupan el resto, barajados.
    const others = race.cars.map((_, i) => i).slice(1);
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    const slot = options.slot < 0 ? Math.floor(Math.random() * race.size) : Math.min(options.slot, race.size - 1);
    const slots = [slot];
    others.forEach((car, k) => { slots[car] = k < slot ? k : k + 1; });
    race.reset(slots);
    crew.release(PLAYER);
    others.forEach((car, k) => {
      const { racers, count } = car % 2 && options.guests ? options.guests.racers : options.racers;
      // Pequeñas diferencias de ritmo: que no vayan todos en fila.
      crew.assign(car, racers, (k % count) * RACER_SIZE, options.caution + (SPREAD * k) / others.length);
    });
    crew.start();
    this.clock.reset();
    this.paused = false;
    this.countdown = COUNTDOWN;
    this.accumulator = 0;
    this.shake = 0;
    this.stuck = 0;
    this.resultDelay = RESULT_DELAY;
    this.hudTimer = 0;
    this.input.release();
    for (const skids of this.skids) skids.clear();
    this.pack.cut();
    this.camera.cut();
    $('hud-keys').classList.remove('faded');
    this.keysTimer = 7;
    this.#refreshHud();
  }

  get done() { return this.race.finished(PLAYER); }

  onKey(event, down) {
    if (this.input.handle(event, down) && !overlay.open) return event.preventDefault();
    if (!down || event.repeat) return;
    if (event.code === 'KeyR') return this.restart();
    if (event.code === 'Escape') return this.done ? this.leave() : this.togglePause();
    if (overlay.open) return;
    if (event.code === 'KeyC') this.camera.nextView();
    if (event.code === 'Enter' && this.countdown <= 0 && !this.done) {
      this.race.rescue(PLAYER);
      this.skids[PLAYER].lift();
      this.pack.cut(PLAYER);
      this.camera.cut();
    }
  }

  onBlur() {
    this.input.release();
    if (!this.paused && !this.done) this.togglePause();
  }

  togglePause() {
    this.paused = !this.paused;
    if (!this.paused) return overlay.hide();
    overlay.show('Pausa', [], [
      { label: 'Seguir', primary: true, run: () => this.togglePause() },
      { label: 'Reiniciar carrera', run: () => this.restart() },
      { label: 'Salir', run: () => this.leave() },
    ]);
  }

  leave() { this.app.go(this.returnTo); }

  #jolt(speed) { this.shake = Math.min(Math.max(this.shake, speed / 6), 1.5); }

  /** En parrilla mixta se indica la tracción de cada uno. */
  #nameOf(i) {
    const { name } = this.entries[i];
    return this.options.guests ? `${name} · ${this.vehicles[i].drive}` : name;
  }

  // --- Bucle ---

  update(dt) {
    if (!this.paused) {
      if (this.countdown > 0) this.countdown -= dt;
      else this.#simulate(dt);
    }
    const car = this.race.cars[PLAYER], own = this.pack.cars[PLAYER];
    this.pack.draw(this.accumulator / DT, this.paused ? 0 : dt, own.pose);
    this.shake *= Math.exp(-7 * dt);
    this.camera.follow(own.pose, car.forwardSpeed, dt, Math.max(roughness(car), this.shake * 2));
    this.air.update(own.model.group, this.done ? 0 : car.wake, car.forwardSpeed, this.paused ? 0 : dt);
    this.#updateHud(dt);
  }

  #simulate(dt) {
    this.accumulator = Math.min(this.accumulator + dt, DT * MAX_STEPS);
    const { race, crew, pack } = this;
    while (this.accumulator >= DT) {
      this.accumulator -= DT;
      const racing = !this.done;
      if (racing) this.input.read(crew.controls[PLAYER]);
      crew.think();
      race.step(crew.controls);
      this.clock.watch();
      pack.capture();
      race.cars.forEach((car, i) => (race.solid[i] ? this.skids[i].update(car) : this.skids[i].lift()));
      // Tras la bandera, una IA lleva el coche del jugador mientras acaban los demás.
      if (racing && this.done) crew.assign(PLAYER, this.options.racers.racers);
    }
    this.stuck = race.cars[PLAYER].forwardSpeed < 3 && !this.done ? this.stuck + dt : 0;
    if (this.done && this.resultDelay > 0 && (this.resultDelay -= dt) <= 0) this.#showResult();
  }

  // --- HUD ---

  #buildHud() {
    const { laps } = this.race;
    const line = (label) => { const value = h('dd', {}); return { value, row: h('div', {}, h('dt', {}, label), value) }; };
    this.info = { lap: line('Vuelta'), last: line('Última'), best: line('Mejor') };
    $('hud-sectors').replaceChildren(...Object.values(this.info).map((l) => l.row));
    this.lapText = (n) => `${Math.min(n + 1, laps)} de ${laps}`;
    this.rows = this.entries.map(() => {
      const row = { place: h('em', {}), name: h('b', {}), gap: h('span', {}) };
      row.element = h('li', {}, h('i', {}), row.place, row.name, row.gap);
      return row;
    });
    $('hud-rivals').replaceChildren(...this.rows.map((r) => r.element));
    $('hud-delta').hidden = false;
  }

  #refreshHud() {
    this.hudTimer = HUD_INTERVAL;
    const { race, clock } = this, { order } = race, place = race.position(PLAYER), started = race.ticks > 0;
    order.forEach((i, k) => {
      const { place: number, name, gap, element } = this.rows[k];
      setText(number, String(k + 1));
      setText(name, this.#nameOf(i));
      setText(gap, k === 0 ? (race.time[i] ? formatTime(race.time[i]) : 'Líder') : started ? `+${clock.between(order[0], i).toFixed(1)}` : '');
      element.style.setProperty('--c', this.entries[i].color);
      element.classList.toggle('you', i === PLAYER);
    });
    setText($('hud-time'), `${place}.º`);
    const behind = place > 1, rival = order[behind ? place - 2 : 1];
    if (rival === undefined) $('hud-delta').hidden = true;
    else {
      const seconds = behind ? clock.between(rival, PLAYER) : clock.between(PLAYER, rival);
      setText($('hud-delta-value'), `${behind ? '+' : '−'}${seconds.toFixed(1)}`);
      $('hud-delta-value').className = behind ? 'slower' : 'faster';
      setText($('hud-delta-name'), `${behind ? 'a' : 'sobre'} ${this.entries[rival].name}`);
    }
    setText(this.info.lap.value, this.lapText(race.lap[PLAYER]));
    setText(this.info.last.value, race.lastLap[PLAYER] ? formatTime(race.lastLap[PLAYER]) : '–');
    setText(this.info.best.value, race.bestLap[PLAYER] ? formatTime(race.bestLap[PLAYER]) : '–');
    if (this.table) this.#fillTable();
  }

  #updateHud(dt) {
    const { race } = this, car = race.cars[PLAYER];
    setText($('hud-speed'), String(Math.round(Math.abs(car.forwardSpeed) * 3.6)));
    this.pack.cars.forEach((c, i) => this.map.move(this.dots[i], c.pose));
    this.#showTow(car);
    let text = '', small = false;
    if (this.countdown > 0) text = String(Math.ceil(this.countdown));
    else if (race.seconds < 0.8) text = '¡Ya!';
    else if (this.done) text = overlay.open ? '' : 'Meta';
    else if (this.stuck > STUCK_SECONDS) { text = 'Intro: volver a la pista'; small = true; }
    else if (race.lap[PLAYER] === race.laps - 1 && race.laps > 1 && race.seconds - race.lapStart[PLAYER] < 2) { text = 'Última vuelta'; small = true; }
    const message = $('hud-message');
    setText(message, text);
    message.hidden = text === '';
    message.classList.toggle('small', small);
    if ((this.hudTimer -= dt) <= 0) this.#refreshHud();
    if (this.keysTimer > 0 && (this.keysTimer -= dt) <= 0) $('hud-keys').classList.add('faded');
  }

  /** Rebufo: cuánto se aprovecha. En curva, si el aire sucio quita agarre, avisa de eso. */
  #showTow(car) {
    const tow = $('hud-tow'), on = !this.done && car.wake > (tow.classList.contains('on') ? 0.08 : 0.15);
    tow.classList.toggle('on', on);
    if (!on) return;
    const dirty = car.downforceLoss > 0.05 && Math.abs(car.yawRate) > 0.25;
    tow.classList.toggle('dirty', dirty);
    setText($('hud-tow-name'), dirty ? 'Aire sucio' : 'Rebufo');
    tow.style.setProperty('--tow', `${Math.round(100 * (dirty ? car.downforceLoss / car.vehicle.dirtyAir : car.wake))}%`);
  }

  // --- Clasificación final ---

  #showResult() {
    const { race } = this, place = race.position(PLAYER);
    this.table = h('tbody', {});
    this.#fillTable();
    const touches = race.contacts[PLAYER];
    overlay.show(place === 1 ? 'Has ganado' : `Acabas ${place}.º de ${race.size}`, [
      h('table', { className: 'results' },
        h('thead', {}, h('tr', {}, h('th', {}), h('th', {}, 'Tiempo'), h('th', {}, 'Mejor vuelta'))), this.table),
      h('p', { className: 'note' }, touches ? `${touches} ${touches === 1 ? 'toque' : 'toques'} con otros coches` : 'Carrera limpia, sin tocar a nadie'),
    ], [
      { label: 'Otra carrera (R)', primary: true, run: () => this.restart() },
      { label: this.returnTo === 'menu' ? 'Menú' : 'Volver a entrenar', run: () => this.leave() },
    ]);
  }

  /** Se rellena sola a medida que llegan los demás. */
  #fillTable() {
    const { race } = this, winner = race.time[race.order[0]];
    this.table.replaceChildren(...race.order.map((i, k) => h('tr', { className: i === PLAYER ? 'you' : '' },
      h('td', {}, `${k + 1}. ${this.#nameOf(i)}`),
      h('td', {}, !race.time[i] ? 'En pista' : k === 0 ? formatTime(winner) : `+${(race.time[i] - winner).toFixed(3)}`),
      h('td', {}, race.bestLap[i] ? formatTime(race.bestLap[i]) : '–'))));
  }
}
