import { DT } from '../sim/config.js';

const KEYS = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  Space: 'drift',
};

/**
 * Pedal de freno del teclado: muerde al 60 % y sube a tope en unos 0,35 s. Mantener la tecla acaba
 * bloqueando; soltarla un instante lo evita. Es lo que permite dosificar con una tecla.
 */
const PEDAL_BITE = 0.6, PEDAL_PRESS = 1.15, PEDAL_RELEASE = 8; // las dos últimas, en 1/s
/** Gas: 40 % al tocar y a fondo en 0,6 s. Mantenerlo en una curva lenta cruza un tracción trasera; con toques cortos se dosifica. */
const GAS_BITE = 0.4, GAS_PRESS = 1;

/** Teclado → mandos del coche. El suavizado del volante lo hace la física, igual que con la IA. */
export class DriverInput {
  constructor() {
    this.held = { left: false, right: false, up: false, down: false, drift: false };
    this.pedal = 0;
    this.gas = 0;
  }

  /** Devuelve true si la tecla es de conducción. */
  handle(event, down) {
    const action = KEYS[event.code];
    if (!action) return false;
    this.held[action] = down;
    return true;
  }

  release() {
    for (const key in this.held) this.held[key] = false;
    this.pedal = this.gas = 0;
  }

  /** Llamar una vez por tick de física. */
  read(controls) {
    const { left, right, up, down, drift } = this.held;
    controls.steer = (left ? 1 : 0) - (right ? 1 : 0);
    if (up) this.gas = Math.min(Math.max(this.gas, GAS_BITE) + GAS_PRESS * DT, 1);
    else this.gas = Math.max(this.gas - PEDAL_RELEASE * DT, 0);
    controls.throttle = this.gas;
    if (down) this.pedal = Math.min(Math.max(this.pedal, PEDAL_BITE) + PEDAL_PRESS * DT, 1);
    else this.pedal = Math.max(this.pedal - PEDAL_RELEASE * DT, 0);
    controls.brake = this.pedal;
    controls.handbrake = drift ? 1 : 0;
  }
}
