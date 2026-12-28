import { $, h, segmented, setText } from '../ui/dom.js';
import { formatInt, formatTime } from '../ui/format.js';
import { LineChart } from '../ui/line-chart.js';
import { preferences } from '../storage/store.js';
import { DT } from '../sim/config.js';
import { GrandPrix } from '../sim/grand-prix.js';
import { getTrackDef } from '../sim/tracks.js';
import { isCompatible, vehicleNameOf } from '../ai/model.js';
import { EvaluatorPool, browserWorker } from '../ai/pool.js';
import { Crew } from '../ai/racing/crew.js';
import { RACER_SIZE } from '../ai/racing/race-driver.js';
import { PHASES } from '../ai/racing/race-evaluator.js';
import { isRaceCompatible, isRaceModel, modelRacers } from '../ai/racing/race-model.js';
import { RACE_REWARD } from '../ai/racing/race-reward.js';
import { RaceTrainer } from '../ai/racing/race-trainer.js';
import { ChaseCamera } from '../render/chase-camera.js';
import { Pack } from '../render/pack.js';
import { RIVALS } from './grand-prix-mode.js';

const DEMO_CARS = 6, DEMO_SECONDS = 45;
const DEMO_CAUTION = [0.1, 0.02, 0.08, 0, 0.05, 0]; // ritmos distintos: habrá adelantamientos
const SPEEDS = [[1, '×1'], [2, '×2'], [4, '×4']];
const REFRESH_SECONDS = 0.25;
const PANEL_WIDTH = 352;

const REWARD_LABELS = {
  pace: 'Por metro recorrido',
  overtake: 'Por adelantamiento limpio',
  position: 'Por puesto ganado',
  defend: 'Por defenderse de un rival',
  contact: 'Multa por toque provocado',
  impact: 'Multa por m/s del golpe',
  pushing: 'Multa por segundo empujando',
  invade: 'Extra por quitarle el sitio a otro',
  victim: 'Multa por toque recibido',
  squeeze: 'Multa por segundo cerrando el hueco',
  jerk: 'Multa por volantazos',
  wall: 'Multa por golpe al muro',
  shoulder: 'Multa por segundo en arcén',
};

/**
 * Laboratorio de la IA de carrera. Los workers entrenan sin parar; aquí se ve una carrera de
 * demostración, simulada en vivo, con los mejores pilotos de la última generación.
 */
export class RaceLabMode {
  constructor(app) {
    this.app = app;
    this.sessions = new Map(); // huella de circuito y coche → RaceTrainer
    this.camera = new ChaseCamera(app.stage);
    this.camera.view = 1;
    this.view = 'follow';
    this.speed = 1;
    this.running = false;
    this.busy = false;
    this.unsaved = false;
    this.#buildControls();
    addEventListener('beforeunload', (event) => { if (this.unsaved) event.preventDefault(); });
  }

  get trainer() { return this.sessions.get(this.app.track.hash); }

  enter() {
    const { stage, track } = this.app;
    this.pool ??= new EvaluatorPool(browserWorker, this.threads);
    stage.setInset(innerWidth > 820 ? PANEL_WIDTH : 300);
    this.race = new GrandPrix(track, DEMO_CARS, 99);
    this.crew = new Crew(this.race);
    this.camera.setCar(track.vehicle);
    this.pack = new Pack(stage.scene, this.race, RIVALS.map(([name, color]) => ({ name, color, label: false })));
    if (!this.trainer) this.#install(null);
    $('race-lab').hidden = false;
    $('lab-title').textContent = `${track.def.name} · ${track.vehicle.name}`;
    $('lab-load-list').hidden = $('lab-save-form').hidden = true;
    this.#note('');
    this.#setRunning(false);
    this.#restartDemo();
    this.#setView(this.view);
    this.#refresh();
  }

  exit() {
    this.#setRunning(false);
    this.pack.dispose();
    this.app.stage.orbit.enabled = false;
    $('race-lab').hidden = true;
  }

  onKey(event, down) {
    if (!down || event.repeat || event.target.matches?.('input, button, summary')) return;
    if (event.code === 'Space') { event.preventDefault(); this.#setRunning(!this.running); }
    if (event.code === 'KeyC') this.#setView(this.view === 'follow' ? 'free' : 'follow');
  }

  // --- Demostración ---

  #restartDemo() {
    const { race, crew, trainer } = this, demo = trainer.showcase();
    this.demo = demo;
    this.accumulator = 0;
    race.reset();
    race.cars.forEach((_, i) => {
      if (demo) crew.assign(i, demo.racers, (i % demo.count) * RACER_SIZE, DEMO_CAUTION[i]);
      else crew.release(i);
    });
    crew.start();
    this.pack.cut();
    this.camera.cut();
    setText($('lab-watching'), demo ? `Viendo la generación ${formatInt(demo.generation)}` : '');
  }

  update(dt) {
    const { race, crew, pack } = this;
    if (this.demo) {
      this.accumulator = Math.min(this.accumulator + dt * this.speed, DT * 6 * this.speed);
      while (this.accumulator >= DT) {
        this.accumulator -= DT;
        crew.think();
        race.step(crew.controls);
        pack.capture();
      }
    }
    if (race.seconds > DEMO_SECONDS || (!this.demo && this.trainer.last)) this.#restartDemo();
    pack.draw(this.accumulator / DT, dt * this.speed);
    if (this.view === 'follow') {
      const shown = race.order[Math.min(2, race.size - 1)]; // desde media tabla se ven los duelos
      if (shown !== this.shown && race.seconds - (this.shownAt ?? 0) > 6) { this.shown = shown; this.shownAt = race.seconds; }
      if (race.seconds < 1) { this.shown = shown; this.shownAt = 0; }
      this.camera.follow(pack.cars[this.shown].pose, race.cars[this.shown].forwardSpeed, dt);
    } else this.app.stage.orbit.update(dt);
    this.sinceRefresh += dt;
    if (this.stale && this.sinceRefresh > REFRESH_SECONDS) this.#refresh();
  }

  // --- Entrenamiento ---

  async #launch() {
    if (this.busy || !this.running) return;
    const { trainer } = this;
    this.busy = true;
    try {
      this.pool.resize(this.threads);
      trainer.populationSize = this.populationSize;
      await trainer.runGeneration();
      this.unsaved = true;
      this.stale = true;
    } catch (error) {
      this.#setRunning(false);
      this.#note(`El entrenamiento se ha detenido: ${error.message}`, true);
    } finally {
      this.busy = false;
    }
    this.#launch();
  }

  #setRunning(running) {
    this.running = running;
    $('lab-toggle').textContent = running ? 'Pausar' : this.trainer?.last ? 'Continuar' : 'Iniciar';
    this.#launch();
  }

  #setView(view) {
    this.view = view;
    this.selectView(view);
    this.app.stage.orbit.enabled = false;
    if (view === 'free') this.app.stage.showOverview();
    else this.camera.cut();
  }

  #install(model) {
    this.sessions.set(this.app.track.hash, new RaceTrainer({
      track: this.app.track, pool: this.pool, populationSize: this.populationSize, reward: this.reward, model,
    }));
    this.unsaved = false;
    this.#setRunning(false);
    this.#restartDemo();
    this.#refresh();
  }

  // --- Panel ---

  #refresh() {
    const { last, generation, history, phase } = this.trainer;
    this.stale = false;
    this.sinceRefresh = 0;
    setText($('l-generation'), formatInt(generation));
    setText($('l-phase'), `${phase + 1} de ${PHASES.length}`);
    setText($('l-phase-name'), PHASES[phase].label);
    setText($('l-contacts'), last && phase ? last.faultPerMinute.toFixed(2) : '–');
    setText($('l-overtakes'), last && phase ? last.overtakesPerMinute.toFixed(2) : '–');
    for (const chart of this.charts) chart.update(history.points);
    for (const id of ['lab-save', 'lab-new', 'lab-challenge']) $(id).disabled = !last;
    $('lab-advance').disabled = !last || this.trainer.isLastPhase;
  }

  #note(text, isError = false) {
    $('lab-note').textContent = text;
    $('lab-note').classList.toggle('error', isError);
  }

  #slider(id, key, value, max) {
    const input = $(id);
    if (max) input.max = max;
    input.value = value;
    this[key] = value;
    $(`${id}-out`).textContent = value;
    input.oninput = () => {
      this[key] = +input.value;
      $(`${id}-out`).textContent = input.value;
      preferences.set(key, this[key]);
    };
  }

  #buildControls() {
    const cores = navigator.hardwareConcurrency || 4;
    this.#slider('lab-population', 'populationSize', preferences.get('populationSize', 300));
    this.#slider('lab-threads', 'threads', Math.min(preferences.get('threads', Math.min(Math.max(cores - 2, 1), 8)), cores), cores);
    this.reward = { ...RACE_REWARD, ...preferences.get('raceReward2', {}) };
    segmented($('lab-speed'), SPEEDS, (speed) => { this.speed = speed; })(this.speed);
    this.selectView = segmented($('lab-camera'), [['follow', 'Seguir el duelo'], ['free', 'Vista libre']], (v) => this.#setView(v));
    this.charts = [
      new LineChart({
        title: 'Recompensa media', format: formatInt, empty: 'Pulsa Iniciar',
        series: [{ label: 'Media', color: 'var(--series-best)', value: (p) => p[2] }],
      }),
      new LineChart({
        title: 'Toques por minuto y coche', format: (v) => v.toFixed(2), empty: 'Empieza en la fase 2',
        series: [{ label: 'Toques', color: 'var(--series-best)', value: (p) => p[3] || null }],
      }),
    ];
    $('lab-charts').replaceChildren(...this.charts.map((c) => c.element));
    this.#buildReward();
    $('lab-reward-reset').onclick = () => { this.reward = { ...RACE_REWARD }; this.#rewardChanged(); this.#buildReward(); };
    $('lab-toggle').onclick = () => this.#setRunning(!this.running);
    $('lab-exit').onclick = () => this.app.go('menu');
    $('lab-new').onclick = () => {
      if (this.unsaved && !confirm('Se perderá el entrenamiento sin guardar. ¿Empezar de cero?')) return;
      this.#install(null);
      this.#note('Población nueva, sin experiencia.');
    };
    $('lab-advance').onclick = () => {
      this.trainer.skip();
      this.#note('Pasará a la fase siguiente, con los mejores de esta, en la próxima generación.');
    };
    $('lab-challenge').onclick = () => this.#challenge();
    $('lab-save').onclick = () => {
      $('lab-load-list').hidden = true;
      $('lab-save-form').hidden = false;
      $('lab-save-name').value = `Pilotos ${this.app.track.def.name} ${this.app.vehicle.name} g${this.trainer.generation}`;
      $('lab-save-name').select();
    };
    $('lab-save-form').onsubmit = (event) => { event.preventDefault(); this.#save($('lab-save-name').value.trim()); };
    $('lab-load').onclick = () => {
      $('lab-save-form').hidden = true;
      $('lab-load-list').hidden = !$('lab-load-list').hidden;
      if (!$('lab-load-list').hidden) this.#buildLoadList();
    };
  }

  #buildReward() {
    $('lab-reward').replaceChildren(...Object.entries(REWARD_LABELS).map(([key, label]) => {
      const input = h('input', { type: 'number', min: 0, step: 'any', value: this.reward[key] });
      input.onchange = () => {
        if (!input.checkValidity() || input.value === '') { input.value = this.reward[key]; return; }
        this.reward[key] = +input.value;
        this.#rewardChanged();
      };
      return h('label', {}, label, input);
    }));
  }

  #rewardChanged() {
    preferences.set('raceReward2', this.reward);
    this.trainer?.setReward(this.reward);
    this.#note('Recompensa aplicada desde la próxima generación.');
  }

  // --- Guardar, cargar y competir ---

  /** El examen final usa los mismos hilos: espera a que acabe la generación en curso. */
  async #examine(name) {
    this.#setRunning(false);
    this.#note('Examinando a los mejores pilotos…');
    while (this.busy) await new Promise((resolve) => setTimeout(resolve, 50));
    return this.trainer.toModel(name);
  }

  async #save(name) {
    if (!name) return;
    const { store } = this.app;
    try {
      await store.saveModel(await this.#examine(name));
      this.unsaved = false;
      $('lab-save-form').hidden = true;
      this.#note(`«${name}» guardada en ${store.location}.`);
    } catch (error) {
      this.#note(`No se pudo guardar: ${error.message}`, true);
    }
  }

  /** Primero los pilotos de carrera; las IAs de contrarreloj sirven como punto de partida. */
  #buildLoadList() {
    const { store } = this.app;
    const racers = store.models.filter(isRaceCompatible), solo = store.models.filter(isCompatible);
    if (!racers.length && !solo.length) this.#note('No hay ninguna IA guardada todavía.');
    const item = (m, detail) => h('li', {},
      h('button', { type: 'button', onclick: () => this.#load(m) },
        h('span', {}, m.name), h('time', {}, m.time ? formatTime(m.time) : '–'), h('small', {}, detail)),
      isRaceModel(m)
        ? h('button', { type: 'button', className: 'quiet', title: `Borrar ${m.name}`, onclick: () => this.#delete(m) }, 'Borrar') : null);
    $('lab-load-list').replaceChildren(
      ...racers.map((m) => item(m, `Carrera, ${getTrackDef(m.trackId).name} · ${vehicleNameOf(m)} · gen. ${formatInt(m.generation)}`)),
      ...solo.map((m) => item(m, `Contrarreloj, ${getTrackDef(m.trackId).name} · ${vehicleNameOf(m)} · como punto de partida`)));
  }

  async #load({ id, name }) {
    if (this.unsaved && !confirm('Se perderá el entrenamiento sin guardar. ¿Cargar de todos modos?')) return;
    try {
      const model = await this.app.store.loadModel(id);
      this.#install(model);
      $('lab-load-list').hidden = true;
      this.#note(isRaceCompatible(model)
        ? `«${name}» cargada. Pulsa Iniciar para seguir mejorándola.`
        : `«${name}» ya sabe conducir: afinará el ritmo aquí y luego aprenderá a competir.`);
    } catch (error) {
      this.#note(`No se pudo cargar: ${error.message}`, true);
    }
  }

  async #delete({ id, name }) {
    if (!confirm(`¿Borrar «${name}» del disco?`)) return;
    try {
      await this.app.store.deleteModel(id);
      this.#note(`«${name}» borrada.`);
      this.#buildLoadList();
    } catch (error) {
      this.#note(`No se pudo borrar: ${error.message}`, true);
    }
  }

  async #challenge() {
    try {
      const racers = modelRacers(await this.#examine('Entrenamiento'));
      this.app.go('grandprix', { rivals: 5, laps: 3, slot: 5, caution: 0, racers, returnTo: 'racelab' });
    } catch (error) {
      this.#note(`No se pudo preparar la carrera: ${error.message}`, true);
    }
  }
}
