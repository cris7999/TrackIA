import { $, h, segmented, setText } from '../ui/dom.js';
import { formatInt, formatPercent, formatTime } from '../ui/format.js';
import { LineChart } from '../ui/line-chart.js';
import { preferences } from '../storage/store.js';
import { openGhost } from '../sim/ghost.js';
import { getTrackDef } from '../sim/tracks.js';
import { DEFAULT_REWARD } from '../ai/fitness.js';
import { belongsTo, ghostFromModel, isCompatible, vehicleNameOf } from '../ai/model.js';
import { isRaceModel } from '../ai/racing/race-model.js';
import { EvaluatorPool, browserWorker } from '../ai/pool.js';
import { Trainer } from '../ai/trainer.js';
import { ChaseCamera } from '../render/chase-camera.js';
import { GHOST_COLORS } from '../render/ghost-cars.js';
import { Swarm } from '../render/swarm.js';

const TURBO = Infinity;
const TURBO_PLAYBACK = 2; // en Máx. se ve una muestra a ×2 mientras los workers van por delante
const TURBO_PREVIEW = 15; // s que se muestran si aún no acaba nadie
const SPEEDS = [[1, '×1'], [2, '×2'], [4, '×4'], [10, '×10'], [TURBO, 'Máx.']];
const MAX_VISIBLE = 300;
const PANEL_WIDTH = 352;
const REFRESH_SECONDS = 0.2;

const REWARD_LABELS = {
  progress: 'Distancia completada',
  finish: 'Prima por acabar',
  timeBonus: 'Por segundo ganado',
  speed: 'Velocidad media (sin acabar)',
  shoulderPenalty: 'Multa por segundo en arcén',
  wallPenalty: 'Multa por golpe al muro',
  jitterPenalty: 'Multa por volantazos',
  stuckSeconds: 'Eliminar si se atasca (s)',
  slowestSpeed: 'Media mínima exigida (m/s)',
};

/**
 * Laboratorio de entrenamiento. Los workers simulan generaciones completas sin render y esta
 * vista reproduce sus trayectorias: acelerar o pausar la imagen no toca la simulación.
 */
export class TrainingMode {
  constructor(app) {
    this.app = app;
    this.sessions = new Map(); // huella de circuito y coche → Trainer; sobreviven a salir del modo
    this.speed = 1;
    this.view = 'follow';
    this.running = false;
    this.busy = false;
    this.queued = null;
    this.camera = new ChaseCamera(app.stage);
    this.camera.view = 1;
    this.unsaved = false;
    this.#buildControls();
    addEventListener('beforeunload', (event) => { if (this.unsaved) event.preventDefault(); });
  }

  get trainer() { return this.sessions.get(this.app.track.hash); }

  enter() {
    const { stage, track } = this.app;
    this.pool ??= new EvaluatorPool(browserWorker, this.threads);
    this.swarm = new Swarm(stage.scene, MAX_VISIBLE, track.vehicle);
    this.camera.setCar(track.vehicle);
    this.swarm.setVisible(this.visible);
    stage.setInset(innerWidth > 820 ? PANEL_WIDTH : 300);
    if (this.trainer) this.trainer.setReward(this.reward); // reconfigura el pool para este circuito
    else this.#install(null);
    $('train-title').textContent = `${track.def.name} · ${track.vehicle.name}`;
    $('training').hidden = false;
    $('load-list').hidden = $('save-form').hidden = true;
    this.queued = this.trainer.last?.chunks ? this.trainer.last : null;
    this.#note('');
    this.#setRunning(false);
    this.#setView(this.view);
    this.#refresh();
  }

  exit() {
    this.#setRunning(false);
    this.queued = null;
    this.swarm.dispose();
    this.app.stage.orbit.enabled = false;
    $('training').hidden = true;
  }

  onKey(event, down) {
    if (!down || event.repeat || event.target.matches?.('input, button, summary')) return;
    if (event.code === 'Space') { event.preventDefault(); this.#setRunning(!this.running); }
    if (event.code === 'KeyC') this.#setView(this.view === 'follow' ? 'free' : 'follow');
  }

  // --- Bucle ---

  update(dt) {
    const { swarm, app } = this;
    const speed = this.speed === TURBO ? TURBO_PLAYBACK : this.speed;
    if (this.queued && swarm.done) {
      // En Máx. no espera a los rezagados: basta con ver llegar al mejor.
      const { bestTime } = this.queued;
      swarm.load(this.queued, this.speed === TURBO ? (bestTime || TURBO_PREVIEW) + 0.5 : Infinity);
      setText($('train-watching'), `Viendo la generación ${formatInt(this.queued.generation)}`);
      this.queued = null;
      this.camera.cut();
      this.#launch();
    }
    swarm.advance(this.running ? dt * speed : 0);
    if (this.view === 'follow') this.camera.follow(swarm.runs.length ? swarm.leaderPose : this.#startPose(), swarm.leaderSpeed, dt);
    else app.stage.orbit.update(dt);

    this.sinceRefresh += dt;
    if (this.stale && this.sinceRefresh > REFRESH_SECONDS) this.#refresh();
  }

  #startPose() {
    const { track } = this.app;
    return { x: track.px[0], y: track.py[0], h: track.ph[0], heading: track.heading[0], pitch: 0, roll: -track.bank[0] };
  }

  /** Calcula generaciones: una por delante de la que se ve, o sin parar en Máx. */
  async #launch() {
    if (this.busy || !this.running || (this.queued && this.speed !== TURBO)) return;
    const { trainer } = this;
    this.busy = true;
    try {
      this.pool.resize(this.threads);
      trainer.populationSize = this.populationSize;
      // En Máx. solo se graba cuando la vista está libre: así enseña siempre lo más reciente.
      const record = this.speed === TURBO ? this.swarm.done && !this.queued : true;
      const summary = await trainer.runGeneration({ record });
      this.unsaved = true;
      if (trainer === this.trainer && !$('training').hidden) {
        if (summary.chunks) this.queued = summary;
        this.stale = true;
      }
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
    $('train-toggle').textContent = running ? 'Pausar' : this.trainer?.last ? 'Continuar' : 'Iniciar';
    this.#launch();
  }

  #setSpeed(speed) {
    this.speed = speed;
    if (speed === TURBO) { // salta lo que se estaba viendo: quedará viejo enseguida
      this.queued = null;
      this.swarm?.skip();
    }
    this.#launch();
  }

  #setView(view) {
    this.view = view;
    this.selectView(view);
    this.app.stage.orbit.enabled = false;
    if (view === 'free') this.app.stage.showOverview();
    else this.camera.cut();
  }

  /** Crea un entrenador nuevo, opcionalmente a partir de un modelo guardado. */
  #install(model) {
    const trainer = new Trainer({
      track: this.app.track, pool: this.pool, populationSize: this.populationSize, reward: this.reward, model,
    });
    this.sessions.set(this.app.track.hash, trainer);
    this.unsaved = false;
    this.queued = null;
    this.swarm.clear();
    setText($('train-watching'), '');
    this.#setRunning(false);
    this.#refresh();
  }

  // --- Panel ---

  #refresh() {
    const { last, generation, history } = this.trainer;
    this.stale = false;
    this.sinceRefresh = 0;
    setText($('t-generation'), formatInt(generation));
    const previous = history.points.at(-1);
    const best = last ? last.bestTime : previous?.[4];
    const unfinished = last && !best;
    setText($('t-best-label'), unfinished ? 'Pista recorrida' : 'Mejor tiempo');
    setText($('t-best'), best ? formatTime(best) : unfinished ? formatPercent(last.bestProgress) : '–');
    setText($('t-finish'), formatPercent(last?.finishRate ?? previous?.[3] ?? 0));
    setText($('t-reward'), last ? formatInt(last.bestFitness) : previous ? formatInt(previous[1]) : '–');
    for (const chart of this.charts) chart.update(history.points);
    for (const id of ['train-save', 'train-new']) $(id).disabled = !last;
    $('train-challenge').disabled = !last?.bestTime;
  }

  #note(text, isError = false) {
    $('train-note').textContent = text;
    $('train-note').classList.toggle('error', isError);
  }

  #slider(id, value, onChange) {
    const input = $(id);
    const show = () => { $(`${id}-out`).textContent = input.value; };
    input.value = value;
    show();
    input.oninput = () => { onChange(+input.value); show(); };
  }

  #buildControls() {
    const cores = navigator.hardwareConcurrency || 4;
    this.populationSize = preferences.get('population', 300);
    this.visible = Math.min(preferences.get('visible', 200), this.populationSize);
    this.threads = Math.min(preferences.get('threads', Math.min(Math.max(cores - 2, 1), 8)), cores);
    this.reward = { ...DEFAULT_REWARD, ...preferences.get('reward', {}) };

    $('threads').max = cores;
    const setVisible = (n) => {
      this.visible = n;
      this.swarm?.setVisible(n);
      preferences.set('visible', n);
    };
    this.#slider('population', this.populationSize, (n) => {
      this.populationSize = n;
      preferences.set('population', n);
      const max = Math.min(n, MAX_VISIBLE);
      $('visible').max = max;
      if (this.visible > max) setVisible(max);
      $('visible-out').textContent = this.visible;
    });
    $('visible').max = Math.min(this.populationSize, MAX_VISIBLE);
    this.#slider('visible', this.visible, setVisible);
    this.#slider('threads', this.threads, (n) => { this.threads = n; preferences.set('threads', n); });

    segmented($('train-speed'), SPEEDS, (speed) => this.#setSpeed(speed))(this.speed);
    this.selectView = segmented($('train-camera'), [['follow', 'Seguir al mejor'], ['free', 'Vista libre']], (v) => this.#setView(v));

    this.charts = [
      new LineChart({
        title: 'Mejor tiempo (s)', format: (v) => v.toFixed(2), empty: 'Aún no llega nadie a la meta',
        series: [{ label: 'Mejor', color: 'var(--series-best)', value: (p) => p[4] || null }],
      }),
      new LineChart({
        title: 'Coches que llegan a meta', format: formatPercent, range: [0, 1], empty: 'Pulsa Iniciar',
        series: [{ label: 'Llegan', color: 'var(--series-best)', value: (p) => p[3] }],
      }),
      new LineChart({
        title: 'Recompensa', format: formatInt, empty: 'Pulsa Iniciar',
        series: [
          { label: 'Mejor', color: 'var(--series-best)', value: (p) => p[1] },
          { label: 'Media', color: 'var(--series-mean)', value: (p) => p[2] },
        ],
      }),
    ];
    $('train-charts').replaceChildren(...this.charts.map((c) => c.element));

    this.#buildReward();
    $('reward-reset').onclick = () => { this.reward = { ...DEFAULT_REWARD }; this.#rewardChanged(); this.#buildReward(); };
    $('train-toggle').onclick = () => this.#setRunning(!this.running);
    $('train-exit').onclick = () => this.app.go('menu');
    $('train-new').onclick = () => {
      if (this.unsaved && !confirm('Se perderá el entrenamiento sin guardar. ¿Empezar de cero?')) return;
      this.#install(null);
      this.#note('Población nueva, sin experiencia.');
    };
    $('train-challenge').onclick = () => this.#challenge();
    $('train-save').onclick = () => this.#openSave();
    $('save-form').onsubmit = (event) => { event.preventDefault(); this.#save($('save-name').value.trim()); };
    $('train-load').onclick = () => {
      $('save-form').hidden = true;
      $('load-list').hidden = !$('load-list').hidden;
      if (!$('load-list').hidden) this.#buildLoadList();
    };
  }

  #buildReward() {
    $('reward-fields').replaceChildren(...Object.entries(REWARD_LABELS).map(([key, label]) => {
      const minimum = key === 'stuckSeconds' || key === 'slowestSpeed' ? 1 : 0;
      const input = h('input', { type: 'number', min: minimum, step: 'any', value: this.reward[key] });
      input.onchange = () => {
        if (!input.checkValidity() || input.value === '') { input.value = this.reward[key]; return; }
        this.reward[key] = +input.value;
        this.#rewardChanged();
      };
      return h('label', {}, label, input);
    }));
  }

  #rewardChanged() {
    preferences.set('reward', this.reward);
    this.trainer?.setReward(this.reward);
    this.#note('Recompensa aplicada desde la próxima generación.');
  }

  // --- Guardar, cargar y competir ---

  #openSave() {
    $('load-list').hidden = true;
    $('save-form').hidden = false;
    $('save-name').value = `IA ${this.app.track.def.name} ${this.app.vehicle.name} g${this.trainer.generation}`;
    $('save-name').select();
  }

  async #save(name) {
    const { store } = this.app;
    if (!name) return;
    try {
      const model = this.trainer.toModel(name);
      await store.saveModel(model);
      this.unsaved = false;
      $('save-form').hidden = true;
      this.#note(`«${name}» guardada en ${store.location}.`);
    } catch (error) {
      this.#note(`No se pudo guardar: ${error.message}`, true);
    }
  }

  #buildLoadList() {
    const { store, track } = this.app;
    const here = (m) => (isCompatible(m) ? 0 : 4) + (vehicleNameOf(m) === track.vehicle.name ? 0 : 2) + (m.trackId === track.id ? 0 : 1);
    const models = store.models.filter((m) => !isRaceModel(m)).sort((a, b) => here(a) - here(b));
    if (!models.length) this.#note('No hay ninguna IA guardada todavía.');
    $('load-list').replaceChildren(...models.map((m) => {
      const usable = isCompatible(m);
      const detail = `${getTrackDef(m.trackId).name} · ${vehicleNameOf(m)} · gen. ${formatInt(m.generation)}${usable ? '' : ' · física anterior'}`;
      return h('li', {},
        h('button', { type: 'button', disabled: !usable, onclick: () => this.#load(m) },
          h('span', {}, m.name),
          h('time', {}, m.time ? formatTime(m.time) : formatPercent(m.progress)),
          h('small', {}, detail)),
        h('button', { type: 'button', className: 'quiet', title: `Borrar ${m.name}`, onclick: () => this.#delete(m) }, 'Borrar'));
    }));
  }

  async #load({ id, name }) {
    if (this.unsaved && !confirm('Se perderá el entrenamiento sin guardar. ¿Cargar de todos modos?')) return;
    try {
      const model = await this.app.store.loadModel(id);
      this.#install(model);
      $('load-list').hidden = true;
      this.#note(belongsTo(model, this.app.track)
        ? `«${name}» cargada. Pulsa Iniciar para seguir mejorándola.`
        : `«${name}» viene de otro circuito o de otro coche: parte de lo que ya sabe.`);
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

  #challenge() {
    const model = this.trainer.toModel(`IA gen. ${this.trainer.generation}`);
    const ghost = ghostFromModel(model, this.app.track);
    if (!ghost) return this.#note('Esta IA todavía no llega a la meta.', true);
    this.app.go('race', { ghosts: [{ ...openGhost(ghost), color: GHOST_COLORS[0] }], returnTo: 'train' });
  }
}
