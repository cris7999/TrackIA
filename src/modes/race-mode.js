import { $, h, setText } from '../ui/dom.js';
import { deltaClass, formatDelta, formatTime } from '../ui/format.js';
import { DriverInput } from '../ui/input.js';
import { MiniMap } from '../ui/minimap.js';
import { overlay } from '../ui/overlay.js';
import { DT } from '../sim/config.js';
import { createControls } from '../sim/car.js';
import { sectorEnds } from '../sim/lap.js';
import { wrapAngle } from '../sim/track.js';
import { Race } from '../sim/race.js';
import { createPose } from '../sim/recording.js';
import { createRecordedGhost, openGhost } from '../sim/ghost.js';
import { buildTimeline, timeAt } from '../sim/timeline.js';
import { recordId } from '../storage/store.js';
import { ChaseCamera } from '../render/chase-camera.js';
import { PlayerCar } from '../render/car-mesh.js';
import { GhostCars, RECORD_COLOR } from '../render/ghost-cars.js';
import { SkidMarks } from '../render/skid-marks.js';
import { applyPose } from '../render/space.js';

const COUNTDOWN = 1.5; // 3 · 2 · 1, medio segundo cada uno
const PLAYER_COLOR = '#ff5a36';
const MAX_STEPS = 6; // si un frame se atasca, el juego se ralentiza en vez de saltar

const DELTA_INTERVAL = 0.1; // s entre refrescos del diferencial, para que se pueda leer

const createCarPose = () => ({ ...createPose(), heave: 0 });

/** Lee del coche todo lo que hace falta para dibujarlo. */
function readPose(car, pose) {
  pose.x = car.x; pose.y = car.y; pose.h = car.h;
  pose.heading = car.heading;
  pose.pitch = car.surfacePitch;
  pose.roll = car.surfaceRoll;
  pose.heave = car.heave;
  pose.bodyPitch = car.relativePitch;
  pose.bodyRoll = car.relativeRoll;
}

/** Fracción de ruedas sobre un piano o el arcén. */
function roughness(car) {
  let wheels = 0;
  for (let w = 0; w < 4; w++) if (car.bump[w] !== 0) wheels++;
  return wheels / 4;
}

function mixPose(a, b, t, out) {
  for (const key in out) out[key] = a[key] + (b[key] - a[key]) * t;
}

/**
 * Carrera del jugador, con o sin fantasmas. El «objetivo» es el rival del diferencial en vivo: el
 * primer fantasma o, si se corre solo, el propio récord.
 */
export class RaceMode {
  constructor(app) {
    this.app = app;
    this.input = new DriverInput();
    this.controls = createControls();
    this.coast = { steer: 0, throttle: 0, brake: 0.5, handbrake: 0 };
    this.previous = createCarPose();
    this.current = createCarPose();
    this.pose = createCarPose();
    this.camera = new ChaseCamera(app.stage);
  }

  /**
   * @param options.ghosts fantasmas abiertos y con color
   * @param options.duel {kind: 'record' | 'ai', lap}, si se corre contra un único rival
   * @param options.returnTo modo al salir
   */
  enter({ ghosts = [], duel = null, returnTo = 'menu' } = {}) {
    const { stage, track, store } = this.app;
    this.returnTo = returnTo;
    this.track = track;
    this.sectors = sectorEnds(track.checkpoints.length);
    this.record = store.record(track);
    this.newRecord = null;
    this.race = new Race(track);
    this.playerCar = new PlayerCar(PLAYER_COLOR);
    stage.scene.add(this.playerCar.group);
    this.duel = duel;
    this.skids = new SkidMarks(stage.scene);
    stage.setInset(0);

    this.#setGhosts(ghosts);
    if (!ghosts.length && this.record) this.#targetRecord();
    $('hud').hidden = false;
    this.restart();
  }

  /** Coloca los fantasmas y rehace lo que depende de ellos: mapa, lista y objetivo. */
  #setGhosts(ghosts) {
    const { track } = this;
    this.ghosts?.dispose();
    this.ghostList = ghosts;
    this.ghosts = new GhostCars(this.app.stage.scene, ghosts);
    this.timelines = ghosts.map((g) => buildTimeline(g, track));
    this.map = new MiniMap(track, 170, 150, { outlined: true });
    $('hud-map').replaceChildren(this.map.element);
    this.ghostDots = ghosts.map((g) => this.map.addDot(g.color, 5));
    this.playerDot = this.map.addDot(PLAYER_COLOR, 7);
    this.#setTarget(ghosts.length ? { ghost: ghosts[0], timeline: this.timelines[0] } : null);
    this.#buildHud();
  }

  #setTarget(target) {
    this.target = target;
    $('hud-delta-name').textContent = target ? `vs ${target.ghost.name}` : '';
  }

  /** Corriendo solo no se ve ningún fantasma, pero el diferencial compara con el récord. */
  async #targetRecord() {
    const { race } = this;
    try {
      const ghost = openGhost(await this.app.store.loadGhost(this.record.id));
      if (race === this.race && !this.target) this.#setTarget({ ghost, timeline: buildTimeline(ghost, this.track) });
    } catch (error) {
      console.warn('Sin diferencial: no se pudo leer el récord', error);
    }
  }

  exit() {
    overlay.hide();
    $('hud').hidden = true;
    this.playerCar.dispose();
    this.ghosts.dispose();
    this.ghosts = null;
    this.skids.dispose();
    this.app.stage.scenery.setProgress(0);
  }

  restart() {
    overlay.hide();
    this.paused = false;
    if (this.newRecord) { // el récord recién batido pasa a ser el rival
      const ghost = { ...openGhost(this.newRecord), color: RECORD_COLOR };
      if (this.duel?.kind === 'record') this.#setGhosts([ghost]);
      else if (!this.ghostList.length) this.#setTarget({ ghost, timeline: buildTimeline(ghost, this.track) });
      this.newRecord = null;
    }
    this.race.restart();
    this.countdown = COUNTDOWN;
    this.accumulator = 0;
    this.clock = 0; // tiempo de los fantasmas; sigue corriendo cuando el jugador ya ha acabado
    this.resultDelay = 0;
    this.deltaTimer = 0;
    this.skids.clear();
    this.camera.cut();
    readPose(this.race.car, this.previous);
    readPose(this.race.car, this.current);
    this.app.stage.scenery.setProgress(0);
    this.#refreshSectors();
    this.#refreshDeltas();
  }

  onKey(event, down) {
    if (this.input.handle(event, down) && !overlay.open) return event.preventDefault();
    if (!down || event.repeat) return;
    if (event.code === 'KeyR') return this.restart();
    if (event.code === 'Escape') return this.race.finished ? this.leave() : this.togglePause();
    if (overlay.open) return;
    if (event.code === 'KeyC') this.camera.nextView();
    if (event.code === 'Enter' && this.countdown <= 0) {
      this.race.respawn();
      this.camera.cut();
      readPose(this.race.car, this.previous);
      readPose(this.race.car, this.current);
      this.skids.lift();
    }
  }

  onBlur() {
    this.input.release();
    if (!this.paused && !this.race.finished) this.togglePause();
  }

  togglePause() {
    this.paused = !this.paused;
    if (!this.paused) return overlay.hide();
    overlay.show('Pausa', [], [
      { label: 'Seguir', primary: true, run: () => this.togglePause() },
      { label: 'Reiniciar vuelta', run: () => this.restart() },
      { label: 'Salir', run: () => this.leave() },
    ]);
  }

  leave() { this.app.go(this.returnTo); }

  // --- Bucle ---

  update(dt) {
    if (!this.paused) {
      if (this.countdown > 0) this.countdown -= dt;
      else this.#simulate(dt);
    }
    const { car } = this.race, { pose } = this;
    mixPose(this.previous, this.current, this.accumulator / DT, pose);
    applyPose(this.playerCar.group, pose);
    if (!this.paused) this.playerCar.animate(pose, car, dt);
    this.camera.follow(pose, car.forwardSpeed, dt, this.race.falling ? 0 : roughness(car));
    this.ghosts.update(this.clock + this.accumulator, pose);
    this.#updateHud(dt);
  }

  #simulate(dt) {
    this.accumulator = Math.min(this.accumulator + dt, DT * MAX_STEPS);
    const { race } = this;
    while (this.accumulator >= DT) {
      this.accumulator -= DT;
      this.clock += DT;
      Object.assign(this.previous, this.current);
      if (race.finished) {
        this.#coast(race.car);
      } else {
        this.input.read(this.controls);
        const respawns = race.respawns, crossed = race.step(this.controls);
        if (crossed >= 0) this.#checkpoint(crossed);
        if (race.respawns !== respawns) {
          this.camera.cut();
          readPose(race.car, this.previous);
        }
        if (race.falling) this.skids.lift();
        else this.skids.update(race.car);
      }
      readPose(race.car, this.current);
    }
    if (race.finished && this.resultDelay > 0 && (this.resultDelay -= dt) <= 0) this.#showResult();
  }

  /** Tras la meta el coche frena siguiendo la pista; la vuelta ya está grabada. */
  #coast(car) {
    if (car.forwardSpeed < 1 || car.off) return;
    const error = wrapAngle(this.track.heading[car.index + 4] - car.heading) - car.offset * 0.03;
    this.coast.steer = Math.min(Math.max(error * 3, -1), 1);
    car.step(this.coast);
  }

  #checkpoint(index) {
    this.app.stage.scenery.setProgress(index + 1);
    this.#refreshSectors();
    this.#refreshDeltas();
    if (this.race.finished) this.#finish();
  }

  #finish() {
    const { race, track, app } = this, time = race.lap.time;
    this.resultDelay = 0.9;
    this.previousRecord = this.record?.time ?? 0;
    this.isRecord = !this.record || time < this.record.time;
    if (!this.isRecord) return;
    const ghost = createRecordedGhost({
      track, name: 'Tu récord', source: 'player', time, splits: race.lap.splits, data: race.recording,
    });
    ghost.id = recordId(track);
    this.record = this.newRecord = ghost;
    app.store.saveRecord(ghost).catch((error) => app.notify(`No se pudo guardar el récord: ${error.message}`, true));
  }

  // --- HUD ---

  #buildHud() {
    this.sectorRows = this.sectors.map((_, i) => {
      const time = h('dd', {}), delta = h('dd', {});
      return { row: h('div', {}, h('dt', {}, `Sector ${i + 1}`), time, delta), time, delta };
    });
    this.recordCell = h('dd', {});
    $('hud-sectors').replaceChildren(
      ...this.sectorRows.map((s) => s.row),
      h('div', { className: 'record' }, h('dt', {}, 'Récord'), this.recordCell));
    this.rivalRows = this.ghostList.map((g) => {
      const gap = h('span', {});
      return { gap, row: h('li', { style: { '--c': g.color } }, h('i', {}), h('b', {}, g.name), gap) };
    });
    $('hud-rivals').replaceChildren(...this.rivalRows.map((r) => r.row));
    $('hud-keys').classList.remove('faded');
    this.keysTimer = 7;
  }

  #sectorTime(splits, i) {
    return splits[this.sectors[i]] - (i ? splits[this.sectors[i - 1]] : 0);
  }

  #refreshSectors() {
    const { lap } = this.race, reference = this.target?.ghost ?? this.record;
    this.sectorRows.forEach(({ time, delta }, i) => {
      const done = lap.nextCheckpoint > this.sectors[i];
      time.textContent = done ? this.#sectorTime(lap.splits, i).toFixed(3) : '–';
      const diff = done && reference ? this.#sectorTime(lap.splits, i) - this.#sectorTime(reference.splits, i) : null;
      delta.textContent = diff === null ? '' : formatDelta(diff);
      delta.className = diff === null ? '' : deltaClass(diff);
    });
    this.recordCell.textContent = this.record ? formatTime(this.record.time) : '–';
  }

  /** Segundos de ventaja (−) o desventaja (+) en el punto exacto de la pista donde está el jugador. */
  #gapTo(ghost, timeline) {
    const { lap } = this.race;
    return lap.finished ? lap.time - ghost.time : lap.time - timeAt(timeline, this.track, lap.progress);
  }

  #refreshDeltas() {
    this.deltaTimer = DELTA_INTERVAL;
    const racing = this.race.lap.time > 0, digits = this.race.finished ? 3 : 2;
    this.rivalRows.forEach(({ gap }, i) => {
      const ghost = this.ghostList[i];
      const diff = racing ? this.#gapTo(ghost, this.timelines[i]) : 0;
      setText(gap, racing ? formatDelta(diff, digits) : formatTime(ghost.time));
      gap.className = racing ? deltaClass(diff, digits) : '';
    });
    $('hud-delta').hidden = !this.target;
    if (!this.target) return;
    const diff = racing ? this.#gapTo(this.target.ghost, this.target.timeline) : 0;
    setText($('hud-delta-value'), formatDelta(diff, digits));
    $('hud-delta-value').className = deltaClass(diff, digits);
  }

  #updateHud(dt) {
    const { race } = this, { lap, car } = race;
    setText($('hud-time'), formatTime(lap.time));
    setText($('hud-speed'), String(Math.round(Math.abs(car.forwardSpeed) * 3.6)));
    this.map.move(this.playerDot, this.pose);
    this.ghosts.cars.forEach((g, i) => this.map.move(this.ghostDots[i], g.pose));

    const message = $('hud-message');
    let text = '';
    if (this.countdown > 0) text = String(Math.ceil((this.countdown / COUNTDOWN) * 3));
    else if (lap.time < 0.6 && !race.finished) text = '¡Ya!';
    else if (race.falling) text = 'Fuera de pista';
    setText(message, text);
    message.hidden = text === '';
    message.classList.toggle('small', race.falling > 0);

    if (!race.finished && (this.deltaTimer -= dt) <= 0) this.#refreshDeltas();
    if (this.keysTimer > 0 && (this.keysTimer -= dt) <= 0) $('hud-keys').classList.add('faded');
  }

  // --- Resumen de meta ---

  #showResult() {
    const { time } = this.race.lap, rivals = this.ghostList.length;
    const title = rivals === 1 ? this.#duelTitle(time - this.ghostList[0].time)
      : rivals > 1 ? this.#standingsTitle()
        : this.isRecord ? 'Nuevo récord' : 'Vuelta completada';
    overlay.show(title, [
      h('p', { className: 'final-time' }, formatTime(time)),
      this.#recordLine(time),
      rivals > 1 ? this.#standingsTable() : this.#sectorTable(),
    ], [
      { label: 'Otra vuelta (R)', primary: true, run: () => this.restart() },
      ...this.#nextRival(time),
      { label: this.returnTo === 'train' ? 'Volver a entrenar' : 'Menú', run: () => this.leave() },
    ]);
  }

  #duelTitle(difference) {
    const seconds = `${Math.abs(difference).toFixed(3)} s`;
    if (Math.abs(difference) < 0.0005) return 'Empate';
    if (this.duel?.kind === 'record') return difference < 0 ? `Mejoras ${seconds}` : `A ${seconds} de tu récord`;
    return difference < 0 ? `Ganas por ${seconds}` : `Pierdes por ${seconds}`;
  }

  #recordLine(time) {
    if (!this.previousRecord) {
      return h('p', { className: 'note' }, 'Primer tiempo en este circuito: ya puedes medirte con una IA de tu nivel.');
    }
    const difference = time - this.previousRecord;
    return h('p', { className: `final-delta ${deltaClass(difference)}` },
      this.isRecord ? `Nuevo récord: ${formatDelta(difference)}` : `${formatDelta(difference)} respecto a tu récord`);
  }

  /** Sectores propios, comparados con el objetivo si lo hay. */
  #sectorTable() {
    const { splits, time } = this.race.lap, rival = this.target?.ghost;
    const row = (label, mine, theirs, className = '') => h('tr', { className },
      h('td', {}, label), h('td', {}, mine.toFixed(3)),
      ...(rival ? [h('td', {}, theirs.toFixed(3)),
        h('td', { className: deltaClass(mine - theirs) }, formatDelta(mine - theirs))] : []));
    return h('table', {},
      rival ? h('thead', {}, h('tr', {}, h('th', {}), h('th', {}, 'Tú'), h('th', {}, rival.name), h('th', {}, 'Dif.'))) : null,
      h('tbody', {},
        ...this.sectors.map((_, i) => row(`Sector ${i + 1}`, this.#sectorTime(splits, i), rival && this.#sectorTime(rival.splits, i))),
        row('Vuelta', time, rival?.time, 'total')));
  }

  #standings() {
    return [
      { name: 'Tú', time: this.race.lap.time, you: true },
      ...this.ghostList.map((g) => ({ name: g.name, time: g.time })),
    ].sort((a, b) => a.time - b.time);
  }

  #standingsTitle() {
    const standings = this.#standings(), place = standings.findIndex((s) => s.you) + 1;
    return place === 1 ? 'Has ganado' : `Acabas ${place}.º de ${standings.length}`;
  }

  #standingsTable() {
    const { time } = this.race.lap;
    return h('table', {}, h('tbody', {}, ...this.#standings().map((s, i) => h('tr', { className: s.you ? 'you' : '' },
      h('td', {}, `${i + 1}. ${s.name}`), h('td', {}, formatTime(s.time)),
      h('td', { className: s.you ? '' : deltaClass(time - s.time) }, s.you ? '' : formatDelta(time - s.time))))));
  }

  /** Tras ganar a una IA se ofrece la siguiente más rápida. */
  #nextRival(time) {
    const lap = this.duel?.lap;
    if (!lap || time >= lap.time) return [];
    const { app, track } = this, next = app.duels.nextFaster(track, time);
    if (!next) return [];
    return [{
      label: `Siguiente rival: ${formatTime(next.time)}`,
      run: async () => {
        try {
          app.go('race', await app.duels.againstLap(track, next));
        } catch (error) {
          this.leave();
          app.notify(error.message, true);
        }
      },
    }];
  }
}
