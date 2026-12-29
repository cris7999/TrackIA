import { $, h, segmented } from '../ui/dom.js';
import { formatTime } from '../ui/format.js';
import { MiniMap } from '../ui/minimap.js';
import { wrapAngle } from '../sim/track.js';
import { GRID_RACE, TIME_TRIAL, tracksFor } from '../sim/tracks.js';
import { CATEGORIES, vehiclesIn } from '../sim/vehicles.js';
import { GhostCars, RECORD_COLOR } from '../render/ghost-cars.js';
import { preferences } from '../storage/store.js';
import { RaceSetup } from './race-setup.js';
import { RivalPicker } from './rival-picker.js';

const LONG = 800;  //                  m de radio: un circuito así no cabe en una vista, se sobrevuela
const FLIGHT = { speed: 38, back: 42, up: 24, ahead: 24 }; // m/s y m
const DRIVES = { FWD: 'Delantera', RWD: 'Trasera' };

/**
 * Menú principal. Primero la modalidad (contrarreloj o carrera), que decide qué circuitos y qué
 * opciones se enseñan, y el coche, que decide contra qué tiempos y qué IAs se corre. De fondo rueda la
 * mejor IA guardada con ese coche.
 */
export class MenuMode {
  constructor(app) {
    this.app = app;
    this.angle = 0.6;
    this.flown = 0;
    this.flight = null; // punto y rumbo, suavizados, por los que va la cámara
    this.showcase = null;
    this.showcaseToken = 0;
    this.picker = new RivalPicker(app, (options) => app.go('race', options), () => this.#showRivals(false));
    this.setup = new RaceSetup(app, (options) => app.go('grandprix', options));
    $('setup-train').onclick = () => app.go('racelab');
    this.selectDiscipline = segmented($('discipline'), [[TIME_TRIAL, 'Contrarreloj'], [GRID_RACE, 'Carrera']], (mode) => this.#changeDiscipline(mode));
    this.selectCategory = segmented($('category'), CATEGORIES, (category) => this.#changeCar(this.#lastCar(category)));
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
    stage.setRange(1);
    stage.setFov(50);
    if (radius > LONG) this.#fly(dt);
    else {
      const camera = stage.camera, distance = radius * 1.35;
      camera.position.set(x + Math.cos(this.angle) * distance, radius * 0.62, -y + Math.sin(this.angle) * distance);
      camera.lookAt(x, -radius * 0.1, -y);
    }
    if (this.showcase) {
      this.showcaseTime = (this.showcaseTime + dt) % (this.showcase.cars[0].ghost.time + 1);
      this.showcase.update(this.showcaseTime);
      const { pose } = this.showcase.cars[0];
      stage.focusShadows(pose.x, pose.h, -pose.y);
    }
  }

  /** Vuelo bajo siguiendo la pista. Si hay un fantasma de muestra, va detrás de él. */
  #fly(dt) {
    const { stage, track } = this.app, { camera } = stage, lead = this.showcase?.cars[0].pose;
    this.flown = (this.flown + dt * FLIGHT.speed) % track.length;
    const i = Math.floor(this.flown / track.spacing) % track.count;
    const to = lead?.x !== undefined && this.showcaseTime > 0 ? lead : { x: track.px[i], y: track.py[i], h: track.ph[i], heading: track.heading[i] };
    let at = this.flight;
    if (!at || at.track !== track.id || Math.hypot(at.x - to.x, at.y - to.y) > 200) at = this.flight = { track: track.id, x: to.x, y: to.y, h: to.h, heading: to.heading };
    const near = 1 - Math.exp(-3 * dt);
    at.x += (to.x - at.x) * near;
    at.y += (to.y - at.y) * near;
    at.h += (to.h - at.h) * near;
    at.heading += wrapAngle(to.heading - at.heading) * (1 - Math.exp(-0.9 * dt));
    const c = Math.cos(at.heading), s = Math.sin(at.heading), { back, up, ahead } = FLIGHT;
    camera.position.set(at.x - c * back, at.h + up, -(at.y - s * back));
    camera.lookAt(at.x + c * ahead, at.h, -(at.y + s * ahead));
    stage.focusShadows(at.x, at.h, -at.y);
  }

  onKey(event, down) {
    if (down && event.code === 'Escape' && !$('rivals').hidden) this.#showRivals(false);
  }

  get discipline() { return this.app.track.def.mode; }

  /** Al cambiar de modalidad se pasa al último circuito que se usó en ella. */
  #changeDiscipline(mode) {
    if (mode === this.discipline) return;
    const circuits = tracksFor(mode), last = preferences.get(`track/${mode}`, null);
    this.app.selectTrack((circuits.find((t) => t.id === last) ?? circuits[0]).id);
    this.#showRivals(false);
    this.#buildCircuits();
    this.#loadShowcase();
  }

  /** Último coche usado de una categoría, para volver a él al cambiar de una a otra. */
  #lastCar(category) {
    const cars = vehiclesIn(category), last = preferences.get(`vehicle/${category}`, null);
    return cars.find((v) => v.id === last) ?? cars[0];
  }

  #changeCar(vehicle) {
    if (vehicle.id === this.app.vehicle.id) return;
    this.app.selectVehicle(vehicle.id);
    this.#showRivals(false);
    this.#buildCircuits();
    this.#loadShowcase();
  }

  /** Categoría y, si en ella hay dónde elegir, tracción. */
  #showGarage() {
    const { vehicle } = this.app, cars = vehiclesIn(vehicle.category);
    preferences.set(`vehicle/${vehicle.category}`, vehicle.id);
    this.selectCategory(vehicle.category);
    $('drive').hidden = cars.length < 2;
    segmented($('drive'), cars.map((v) => [v.id, DRIVES[v.drive]]), (id) => this.#changeCar(cars.find((v) => v.id === id)))(vehicle.id);
    $('car-note').textContent = vehicle.blurb;
  }

  /** Enseña el panel de rivales fantasma, o las opciones propias de la modalidad. */
  #showRivals(show) {
    const racing = this.discipline === GRID_RACE;
    this.selectDiscipline(this.discipline);
    $('discipline').hidden = $('garage').hidden = show;
    this.#showGarage();
    $('rivals').hidden = !show;
    $('mode-list').hidden = show || racing;
    $('race-setup').hidden = !racing;
    if (racing) this.setup.show();
    if (show) this.picker.show();
    else this.picker.hide();
  }

  #buildCircuits() {
    const { app } = this;
    const racing = this.discipline === GRID_RACE;
    preferences.set(`track/${this.discipline}`, app.track.id);
    const cards = tracksFor(this.discipline).map((def) => {
      const track = app.trackFor(def.id), record = app.store.record(track), [best] = app.duels.laps(track);
      const input = h('input', { type: 'radio', name: 'circuit', checked: def.id === app.track.id });
      input.onchange = () => {
        app.selectTrack(def.id);
        preferences.set(`track/${def.mode}`, def.id);
        if (racing) this.setup.show();
        this.#showBlurb();
        if (!$('rivals').hidden) this.picker.show();
        this.#loadShowcase();
      };
      return h('label', { className: 'circuit', title: def.credit ?? '' }, input,
        new MiniMap(track, 76, 64).element,
        h('div', {},
          h('h3', {}, def.name),
          h('p', {}, racing ? def.difficulty : `${def.difficulty} · ${Math.round(track.length)} m`),
          ...(racing ? [h('p', { className: 'record' }, `${Math.round(track.length)} × ${def.roadWidth} m`)] : [
            h('p', { className: 'record' }, record ? `Tú ${formatTime(record.time)}` : 'Sin récord'),
            h('p', { className: 'record' }, best ? `IA ${formatTime(best.time)}` : 'Sin IA'),
          ]),
        ));
    });
    $('circuits').replaceChildren($('circuits').firstElementChild, ...cards);
    this.#showBlurb();
  }

  /** En carrera, cómo es el circuito elegido: en una línea aparte, que en las fichas no cabe. */
  #showBlurb() {
    $('circuit-blurb').hidden = this.discipline !== GRID_RACE;
    $('circuit-blurb').textContent = this.app.track.def.blurb;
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
    if (!best || this.discipline === GRID_RACE) return;
    try {
      const ghost = await app.duels.lapGhost(app.track, best);
      if (token !== this.showcaseToken) return;
      this.showcase = new GhostCars(app.stage.scene, [{ ...ghost, color: RECORD_COLOR }], app.vehicle);
      this.showcaseTime = 0;
      this.showcase.cars[0].mesh.scale.setScalar(2.2); // se ve de lejos
    } catch (error) {
      app.notify(error.message, true);
    }
  }
}
