import { PlayerCar } from './car-mesh.js';
import { createCarPose, mixPose, readPose } from './car-pose.js';
import { createLabel, disposeLabel } from './label.js';
import { applyPose } from './space.js';

/** Dibuja los coches de un `GrandPrix`, interpolando entre dos ticks de física. */
export class Pack {
  /** @param entries [{name, color, label}], uno por coche */
  constructor(scene, race, entries) {
    this.race = race;
    this.cars = race.cars.map((car, i) => {
      const model = new PlayerCar(car.vehicle, entries[i].color);
      scene.add(model.group);
      let label = null;
      if (entries[i].label) {
        label = createLabel(entries[i].name, entries[i].color);
        model.group.add(label);
      }
      return { car, model, label, previous: createCarPose(), current: createCarPose(), pose: createCarPose() };
    });
    this.cut();
  }

  /** Coloca todos sin interpolar (salida, recolocación). */
  cut(i = -1) {
    this.cars.forEach((c, k) => {
      if (i >= 0 && k !== i) return;
      readPose(c.car, c.current);
      Object.assign(c.previous, c.current);
    });
  }

  /** Llamar tras cada tick. */
  capture() {
    for (const c of this.cars) {
      const swap = c.previous;
      c.previous = c.current;
      c.current = swap;
      readPose(c.car, c.current);
      // Recolocado: aparece en su sitio en vez de cruzar la pista en un frame.
      if (Math.hypot(c.current.x - c.previous.x, c.current.y - c.previous.y) > 4) Object.assign(c.previous, c.current);
    }
  }

  /** @param viewer pose de quien mira: los carteles cercanos se apartan */
  draw(mix, dt, viewer = null) {
    this.cars.forEach((c, i) => {
      mixPose(c.previous, c.current, mix, c.pose);
      applyPose(c.model.group, c.pose);
      c.model.animate(c.pose, c.car, dt);
      const blink = !this.race.solid[i] && this.race.ghost[i] % 16 < 8; // aún transparente: parpadea
      c.model.group.visible = !blink;
      if (c.label) {
        const away = viewer ? Math.hypot(c.pose.x - viewer.x, c.pose.y - viewer.y) : 40;
        c.label.material.opacity = Math.min(Math.max((away - 8) / 14, 0), 1) * Math.min(Math.max((170 - away) / 50, 0), 1);
      }
    });
  }

  dispose() {
    for (const { model, label } of this.cars) {
      if (label) disposeLabel(label);
      model.dispose();
    }
  }
}
