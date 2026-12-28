import { $, h } from '../ui/dom.js';
import { formatTime } from '../ui/format.js';
import { MiniMap } from '../ui/minimap.js';
import { TRACK_DEFS } from '../sim/tracks.js';
import { GhostCars, RECORD_COLOR } from '../render/ghost-cars.js';
import { RivalPicker } from './rival-picker.js';

/** Menú principal y selector de circuito. De fondo rueda la mejor IA guardada. */
export class MenuMode {
  constructor(app) {
    this.app = app;
    this.angle = 0.6;
    this.showcase = null;
    this.showcaseToken = 0;
    this.picker = new RivalPicker(app, (options) => app.go('race', options), () => this.#showRivals(false));
    for (const button of $('mode-list').children) {
      button.onclick = () => {
        if (button.dataset.mode === 'rivals') this.#showRivals(true);
        else app.go(button.dataset.mode);
      };
    }
  }

  enter() {
    $('menu').hidden = false;
    this.#showRivals(false);
    this.#buildCircuits();
    this.app.stage.setInset(innerWidth > 820 ? -360 : 0);
    this.#loadShowcase();
  }

  exit() {
    $('menu').hidden = true;
    this.picker.hide();
    this.#dropShowcase();
  }

  update(dt) {
    const { stage } = this.app;
    this.angle += dt * 0.05;
    const { x, y, radius } = stage.scenery.bounds;
    const camera = stage.camera, distance = radius * 1.35;
    camera.position.set(x + Math.cos(this.angle) * distance, radius * 0.62, -y + Math.sin(this.angle) * distance);
    camera.lookAt(x, -radius * 0.1, -y);
    stage.setFov(50);
    if (this.showcase) {
      this.showcaseTime = (this.showcaseTime + dt) % (this.showcase.cars[0].ghost.time + 1);
      this.showcase.update(this.showcaseTime);
      const { pose } = this.showcase.cars[0];
      stage.focusShadows(pose.x, pose.h, -pose.y);
    }
  }

  onKey(event, down) {
    if (down && event.code === 'Escape' && !$('rivals').hidden) this.#showRivals(false);
  }

  #showRivals(show) {
    $('rivals').hidden = !show;
    $('mode-list').hidden = show;
    if (show) this.picker.show();
    else this.picker.hide();
  }

  #buildCircuits() {
    const { app } = this;
    const cards = TRACK_DEFS.map((def) => {
      const track = app.trackFor(def.id), record = app.store.record(track), [best] = app.duels.laps(track);
      const input = h('input', { type: 'radio', name: 'circuit', checked: def.id === app.track.id });
      input.onchange = () => {
        app.selectTrack(def.id);
        if (!$('rivals').hidden) this.picker.show();
        this.#loadShowcase();
      };
      return h('label', { className: 'circuit' }, input,
        new MiniMap(track, 76, 64).element,
        h('div', {},
          h('h3', {}, def.name),
          h('p', {}, `${def.difficulty} · ${Math.round(track.length)} m`),
          h('p', { className: 'record' }, record ? `Tú ${formatTime(record.time)}` : 'Sin récord',
            best ? ` · IA ${formatTime(best.time)}` : ''),
        ));
    });
    $('circuits').replaceChildren($('circuits').firstElementChild, ...cards);
  }

  #dropShowcase() {
    this.showcaseToken++;
    this.showcase?.dispose();
    this.showcase = null;
  }

  async #loadShowcase() {
    this.#dropShowcase();
    const { app } = this, token = this.showcaseToken;
    const [best] = app.duels.laps(app.track);
    if (!best) return;
    try {
      const ghost = await app.duels.lapGhost(app.track, best);
      if (token !== this.showcaseToken) return;
      this.showcase = new GhostCars(app.stage.scene, [{ ...ghost, color: RECORD_COLOR }]);
      this.showcaseTime = 0;
      this.showcase.cars[0].mesh.scale.setScalar(2.2); // se ve de lejos
    } catch (error) {
      app.notify(error.message, true);
    }
  }
}
