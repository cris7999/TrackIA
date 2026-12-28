import { $, h, segmented } from '../ui/dom.js';
import { formatTime } from '../ui/format.js';
import { preferences } from '../storage/store.js';
import { MAX_CARS } from '../sim/grand-prix.js';
import { soloLap } from '../ai/racing/crew.js';
import { isRaceCompatible, isRaceModel, modelRacers } from '../ai/racing/race-model.js';

/**
 * Dificultad = prudencia de los rivales: cuanto más fácil, antes frenan y más despacio toman las
 * curvas. El coche es el mismo que el del jugador.
 */
const LEVELS = [['facil', 'Fácil', 0.22], ['medio', 'Medio', 0.15], ['dificil', 'Difícil', 0.06], ['experto', 'Experto', 0]];
const LAPS = [1, 3, 5, 10];
const GRID = [['first', 'Primero'], ['middle', 'Mitad'], ['last', 'Último'], ['random', 'Al azar']];

/** Panel «Carrera»: rivales, puesto de salida, vueltas, nivel y qué IA conduce. */
export class RaceSetup {
  /** @param onStart recibe las opciones de `GrandPrixMode` */
  constructor(app, onStart) {
    this.app = app;
    this.choice = { rivals: 5, grid: 'last', laps: 3, level: 'medio', model: null, ...preferences.get('grandprix', {}) };
    this.choice.rivals = Math.min(Math.max(this.choice.rivals, 1), MAX_CARS - 1);
    this.laps = new Map(); // modelo → tiempo por vuelta en cada nivel
    this.onStart = onStart;
    $('setup-start').onclick = () => this.#start();
  }

  models() {
    const { store, track } = this.app;
    return store.models.filter((m) => isRaceCompatible(m) && m.trackId === track.id);
  }

  show() {
    const { choice } = this, models = this.models();
    if (!models.some((m) => m.id === choice.model)) choice.model = models[0]?.id ?? null;
    const rivals = h('input', { type: 'range', min: 1, max: MAX_CARS - 1, step: 1, value: choice.rivals, id: 'setup-rivals' });
    const count = h('output', {}, String(choice.rivals));
    rivals.oninput = () => { count.textContent = rivals.value; this.#set('rivals', +rivals.value); };
    const pilots = h('select', { id: 'setup-model' }, ...models.map((m) => h('option', { value: m.id, selected: m.id === choice.model },
      `${m.name}${m.time ? ` · ${formatTime(m.time)}` : ''}`)));
    pilots.onchange = () => { this.#set('model', pilots.value); this.#showPace(); };
    this.pace = h('p', { className: 'note pace' });
    $('setup-options').replaceChildren(
      this.#choices('Dificultad', 'level', LEVELS),
      this.pace,
      h('label', { className: 'slider' }, 'Rivales ', count, rivals),
      this.#choices('Sales', 'grid', GRID),
      this.#choices('Vueltas', 'laps', LAPS.map((n) => [n, String(n)])),
      ...(models.length > 1 ? [h('label', { className: 'field' }, 'Pilotos', pilots)] : []),
    );
    this.#showPace();
    $('setup-start').disabled = !models.length;
    $('setup-note').textContent = models.length ? '' : this.app.store.models.some(isRaceModel)
      ? 'Las IAs de carrera guardadas son de otra versión. Entrena una nueva.'
      : 'Aún no hay ninguna IA de carrera. Entrena una para poder competir.';
    $('setup-note').classList.remove('error');
  }

  #choices(label, key, options) {
    const buttons = h('div', { className: 'segmented', role: 'radiogroup', 'aria-label': label });
    segmented(buttons, options, (value) => this.#set(key, value))(this.choice[key]);
    return h('div', { className: 'field' }, h('span', {}, label), buttons);
  }

  /** Cuánto tardan por vuelta en el nivel elegido: se simula al momento, son unos milisegundos. */
  async #showPace() {
    const { model } = this.choice, { track, store } = this.app;
    if (!model) return;
    try {
      if (!this.laps.has(model)) {
        const { racers } = modelRacers(await store.loadModel(model));
        this.laps.set(model, new Map(LEVELS.map(([id, , caution]) => [id, soloLap(track, racers, caution)])));
      }
      const lap = this.laps.get(model).get(this.choice.level);
      if (model === this.choice.model) this.pace.textContent = lap ? `Ruedan en ${formatTime(lap)} por vuelta` : '';
    } catch (error) {
      console.warn('No se pudo calcular el ritmo de los rivales', error);
    }
  }

  #set(key, value) {
    this.choice[key] = value;
    if (key === 'level') this.#showPace();
    preferences.set('grandprix', this.choice);
  }

  async #start() {
    const { choice } = this, button = $('setup-start');
    button.disabled = true;
    try {
      const racers = modelRacers(await this.app.store.loadModel(choice.model));
      this.onStart(raceOptions(choice, racers));
    } catch (error) {
      $('setup-note').textContent = `No se pudo preparar la carrera: ${error.message}`;
      $('setup-note').classList.add('error');
      button.disabled = false;
    }
  }
}

function raceOptions({ rivals, grid, laps, level }, racers) {
  const slot = { first: 0, middle: Math.floor(rivals / 2), last: rivals, random: -1 }[grid] ?? rivals;
  const [, , caution] = LEVELS.find(([id]) => id === level) ?? LEVELS[1];
  return { rivals, laps, slot, caution, racers };
}
