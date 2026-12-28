import { $, h, segmented } from '../ui/dom.js';
import { formatDelta, formatTime } from '../ui/format.js';
import { preferences } from '../storage/store.js';
import { getTrackDef } from '../sim/tracks.js';
import { openGhost } from '../sim/ghost.js';
import { vehicleIdOf } from '../sim/vehicles.js';
import { ghostFromModel, isCompatible } from '../ai/model.js';
import { closestLaps, lapLabel } from '../ai/rivals.js';
import { GHOST_COLORS, RECORD_COLOR } from '../render/ghost-cars.js';

const MAX_GHOSTS = GHOST_COLORS.length;
const MAX_CANDIDATES = 4;
const ANY = 0; // JSON no guarda Infinity
const MARGINS = [[0.5, '±0,5 s'], [1, '±1 s'], [3, '±3 s'], [ANY, 'Todas']];

const comparison = (rival, mine) => {
  const d = rival - mine;
  if (Math.abs(d) < 0.0005) return 'Tu mismo tiempo';
  return `${Math.abs(d).toFixed(3)} s más ${d < 0 ? 'rápida' : 'lenta'} que tu récord`;
};

/** Panel «Elige rival»: tu récord, IA de tiempo similar, mejor IA o varios fantasmas a la vez. */
export class RivalPicker {
  /** @param onStart recibe las opciones de carrera */
  constructor(app, onStart, onBack) {
    this.app = app;
    this.kind = null;
    this.margin = preferences.get('margin', ANY);
    this.selected = new Map(); // «varios fantasmas»: id → fantasma abierto
    this.token = 0;
    $('rivals-back').onclick = onBack;
    $('rivals-start').onclick = async () => {
      $('rivals-start').disabled = true;
      try {
        onStart(await this.#open());
      } catch (error) {
        this.#note(`${error.message}.`, true);
        $('rivals-start').disabled = false;
      }
    };
  }

  async show() {
    const { app } = this, { track, store, duels } = app, token = ++this.token;
    this.selected.clear();
    this.#note('');
    $('rival-options').replaceChildren(h('p', { className: 'note' }, 'Buscando rivales…'));
    $('rivals-start').disabled = true;
    try {
      await duels.prepare(track);
    } catch (error) {
      this.#note(`No se pudieron comprobar todas las IAs: ${error.message}`, true);
    }
    if (token !== this.token) return;
    this.record = store.record(track);
    this.laps = duels.laps(track);
    this.kind = this.record && this.laps.length ? 'similar' : this.laps.length ? 'best' : this.record ? 'record' : 'custom';
    this.#pickClosest();
    this.#render();
  }

  hide() { this.token++; }

  #note(text, isError = false) {
    $('rival-note').textContent = text;
    $('rival-note').classList.toggle('error', isError);
  }

  #candidates() {
    return this.record ? closestLaps(this.laps, this.record.time, this.margin === ANY ? Infinity : this.margin) : [];
  }

  #pickClosest() { this.lap = this.#candidates()[0] ?? null; }

  // --- Opciones ---

  #render() {
    const { record, laps, lap } = this, best = laps[0];
    const needsRecord = 'Marca antes un tiempo en Jugar';
    const noAi = 'Aún no hay ninguna IA que acabe este circuito con este coche';
    $('rival-options').replaceChildren(
      this.#option('record', 'Mi mejor tiempo', record?.time, record ? 'Tu propio fantasma' : needsRecord, Boolean(record)),
      this.#option('similar', 'IA de tu nivel', lap?.time,
        !record ? needsRecord : !laps.length ? noAi : lap ? `${lapLabel(lap)}. ${comparison(lap.time, record.time)}` : 'Ninguna dentro del margen',
        Boolean(record && laps.length), () => this.#similarOptions()),
      this.#option('best', 'Mejor IA', best?.time,
        best ? `${lapLabel(best)}${record ? `. ${comparison(best.time, record.time)}` : ''}` : noAi, Boolean(best)),
      this.#option('custom', 'Varios fantasmas', null, `Hasta ${MAX_GHOSTS} a la vez`, true, () => this.#customOptions()),
    );
    this.#refreshStart();
  }

  #refreshStart() {
    const ready = { record: this.record, similar: this.lap, best: this.laps[0], custom: this.selected.size };
    $('rivals-start').disabled = !ready[this.kind];
  }

  #option(kind, title, time, detail, enabled, inner) {
    const active = this.kind === kind;
    const input = h('input', { type: 'radio', name: 'rival', checked: active, disabled: !enabled });
    input.onchange = () => {
      this.kind = kind;
      this.#note('');
      this.#render();
      $('rival-options').querySelector('.option > label > input:checked')?.focus();
    };
    return h('div', { className: 'option' },
      h('label', {}, input, h('strong', {}, title), time ? h('time', {}, formatTime(time)) : null, h('small', {}, detail)),
      active && inner ? h('div', { className: 'inner' }, ...inner()) : null);
  }

  #similarOptions() {
    const buttons = h('div', { className: 'segmented', role: 'radiogroup', 'aria-label': 'Margen de tiempo' });
    segmented(buttons, MARGINS, (margin) => {
      this.margin = margin;
      preferences.set('margin', margin);
      this.#pickClosest();
      this.#render();
    })(this.margin);
    const candidates = this.#candidates().slice(0, MAX_CANDIDATES);
    const rows = candidates.map((lap) => {
      const input = h('input', { type: 'radio', name: 'candidate', checked: lap === this.lap });
      input.onchange = () => { this.lap = lap; this.#render(); };
      return h('label', {}, input, h('span', {}, lapLabel(lap)), h('time', {}, formatTime(lap.time)),
        h('span', { className: 'gap' }, formatDelta(lap.time - this.record.time)));
    });
    const [closest] = closestLaps(this.laps, this.record.time);
    const empty = h('p', { className: 'note' },
      `La más cercana está a ${Math.abs(closest.time - this.record.time).toFixed(1)} s: amplía el margen o entrena una IA nueva.`);
    return [h('div', { className: 'margin' }, 'Margen', buttons), rows.length ? h('div', { className: 'picks' }, ...rows) : empty];
  }

  #customOptions() {
    const { store, track, duels, vehicle } = this.app;
    // Solo vueltas del mismo coche: las de otro no serían comparables.
    const models = store.models.filter((m) => isCompatible(m) && vehicleIdOf(m) === vehicle.id);
    const local = models.filter((m) => m.trackId === track.id), foreign = models.filter((m) => m.trackId !== track.id);
    const rows = [
      ...(this.record ? [this.#ghostRow(this.record.id, 'Tu récord', this.record.time,
        async () => openGhost(await store.loadGhost(this.record.id)))] : []),
      ...local.map((m) => {
        const lap = this.laps.find((l) => l.modelId === m.id && l.final);
        return this.#ghostRow(m.id, m.name, lap?.time ?? 0,
          async () => (lap ? duels.lapGhost(track, lap) : this.#modelGhost(m)));
      }),
      ...foreign.map((m) => this.#ghostRow(m.id, `${m.name} (de ${getTrackDef(m.trackId).name})`, 0, () => this.#modelGhost(m))),
    ];
    return [rows.length ? h('div', { className: 'picks' }, ...rows)
      : h('p', { className: 'note' }, 'Aún no hay fantasmas aquí. Entrena una IA o marca un récord.')];
  }

  async #modelGhost({ id }) {
    const ghost = ghostFromModel(await this.app.store.loadModel(id), this.app.track);
    return ghost && openGhost(ghost);
  }

  #ghostRow(id, label, time, load) {
    const input = h('input', { type: 'checkbox', checked: this.selected.has(id) });
    const clock = h('time', {}, time ? formatTime(time) : '–');
    input.onchange = async () => {
      this.#note('');
      if (!input.checked) {
        this.selected.delete(id);
      } else if (this.selected.size >= MAX_GHOSTS) {
        input.checked = false;
        this.#note(`Máximo ${MAX_GHOSTS} fantasmas.`, true);
      } else {
        const { token } = this;
        try {
          const ghost = await load();
          if (token !== this.token) return;
          if (ghost) {
            if (input.checked) this.selected.set(id, { ...ghost, name: label });
            clock.textContent = formatTime(ghost.time);
          } else {
            input.checked = false;
            input.disabled = true;
            this.#note(`«${label}» no llega a la meta en este circuito.`, true);
          }
        } catch (error) {
          input.checked = false;
          this.#note(`${error.message}.`, true);
        }
      }
      this.#refreshStart();
    };
    return h('label', {}, input, h('span', {}, label), clock, h('span', {}));
  }

  // --- Salida a pista ---

  async #open() {
    const { duels, track } = this.app;
    if (this.kind === 'record') return duels.againstRecord(track);
    if (this.kind === 'similar') return duels.againstLap(track, this.lap);
    if (this.kind === 'best') return duels.againstLap(track, this.laps[0]);
    let next = 0;
    const ghosts = [...this.selected.values()]
      .sort((a, b) => a.time - b.time)
      .map((g) => ({ ...g, color: g.source === 'player' ? RECORD_COLOR : GHOST_COLORS[next++] }));
    return { ghosts };
  }
}
