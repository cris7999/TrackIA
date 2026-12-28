import { $ } from './ui/dom.js';
import { overlay } from './ui/overlay.js';
import { openStore, preferences } from './storage/store.js';
import { buildTrack, withVehicle } from './sim/track.js';
import { TIME_TRIAL, getTrackDef, tracksFor } from './sim/tracks.js';
import { VEHICLES, getVehicle } from './sim/vehicles.js';
import { Stage } from './render/stage.js';
import { Duels } from './modes/duels.js';
import { MenuMode } from './modes/menu-mode.js';
import { RaceMode } from './modes/race-mode.js';
import { TrainingMode } from './modes/training-mode.js';
import { GrandPrixMode } from './modes/grand-prix-mode.js';
import { RaceLabMode } from './modes/race-lab-mode.js';

/** Estado compartido y cambio entre modos (menú, contrarreloj, carrera y sus entrenamientos). */
class App {
  constructor(stage, store) {
    this.stage = stage;
    this.store = store;
    this.duels = new Duels(store);
    this.tracks = new Map(); // «circuito/coche» → circuito listo para ese coche
    this.vehicle = getVehicle(preferences.get('vehicle', ''));
    this.selectTrack(preferences.get('track', 'valle'));
    this.modes = {
      menu: new MenuMode(this),
      race: new RaceMode(this), //          contrarreloj
      train: new TrainingMode(this),
      grandprix: new GrandPrixMode(this), // carrera con contacto
      racelab: new RaceLabMode(this),
    };
    this.mode = null;
  }

  /** Circuito con el coche elegido. Su huella (`hash`) separa récords, fantasmas e IAs de cada coche. */
  trackFor(id, vehicle = this.vehicle) {
    const key = `${id}/${vehicle.id}`;
    if (!this.tracks.has(key)) {
      const built = this.tracks.get(id) ?? buildTrack(getTrackDef(id));
      this.tracks.set(id, built).set(key, withVehicle(built, vehicle));
    }
    return this.tracks.get(key);
  }

  selectTrack(id) {
    this.track = this.trackFor(getTrackDef(id).id);
    this.stage.setTrack(this.track);
    preferences.set('track', this.track.id);
  }

  /** Cambia de coche en el mismo circuito: el escenario no se toca. */
  selectVehicle(id) {
    this.vehicle = getVehicle(id);
    this.track = this.trackFor(this.track.id);
    preferences.set('vehicle', this.vehicle.id);
  }

  go(name, options) {
    document.activeElement?.blur();
    this.mode?.exit();
    this.notify('');
    this.mode = this.modes[name];
    this.mode.enter(options);
  }

  /** Avisos generales, visibles en el menú. */
  notify(text, isError = false) {
    $('menu-note').textContent = text;
    $('menu-note').classList.toggle('error', isError);
  }

  frame(dt) {
    this.mode.update(dt);
    this.stage.render(dt);
  }
}

async function start() {
  const [store] = await Promise.all([
    openStore(),
    // El canvas de las etiquetas necesita la fuente ya cargada.
    document.fonts.load('700 44px "Barlow Condensed"'),
  ]);
  await store.refresh();
  const app = new App(new Stage($('view')), store);
  addEventListener('keydown', (e) => app.mode.onKey(e, true));
  addEventListener('keyup', (e) => app.mode.onKey(e, false));
  addEventListener('blur', () => app.mode.onBlur?.());
  // Si se ha retocado la física, los tiempos de las IAs guardadas se recalculan aquí.
  for (const vehicle of VEHICLES) {
    for (const { id } of tracksFor(TIME_TRIAL)) await app.duels.prepare(app.trackFor(id, vehicle)).catch(console.warn);
  }
  app.go('menu');

  let last = performance.now();
  app.stage.renderer.setAnimationLoop((now) => {
    const dt = Math.min(Math.max((now - last) / 1000, 0), 0.25);
    last = now;
    app.frame(dt);
  });
  return app;
}

start().then((app) => { globalThis.trackia = app; }, (error) => {
  console.error(error);
  overlay.show('No se puede iniciar TrackIA', [Object.assign(document.createElement('p'), {
    textContent: `${error.message}. Comprueba que el navegador tiene WebGL 2 activado.`,
  })], [{ label: 'Reintentar', primary: true, run: () => location.reload() }]);
});
