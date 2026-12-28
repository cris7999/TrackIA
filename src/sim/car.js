import { DT, WORLD } from './config.js';
import { frictionLimit, lockedGrip, tireCurve } from './tire.js';
import { engineFade } from './vehicles.js';
import { kerbHeight, nearestSegment, segmentFraction } from './track.js';

/**
 * Mandos de un coche. `steer` ∈ [-1, 1] (positivo = izquierda), `throttle`, `brake` y
 * `handbrake` ∈ [0, 1].
 */
export const createControls = () => ({ steer: 0, throttle: 0, brake: 0, handbrake: 0 });

const KERB_WAVE = 2.1; //     rad/m: un resalte cada 3 m, que a 60 Hz aún se siente a fondo
const TUG_WAVE = 0.35; //     rad/m: el volante de un tracción delantera que patina tira a un lado y a otro cada 9 m
const MIN_SLIP_SPEED = 3; // m/s; evita dividir por cero al calcular el deslizamiento

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/**
 * Coche de 4 ruedas con muelle y amortiguador independientes. Todo lo que distingue a un coche de otro
 * está en su ficha (`vehicles.js`): F1 y turismos, con tracción delante o detrás, comparten este código.
 *
 * La carrocería tiene 6 grados de libertad: avance, deslizamiento y guiñada (sobre el plano) y
 * altura, cabeceo y balanceo (sobre los muelles). Cada rueda consulta la altura de la pista bajo
 * ella — un "raycast" analítico, porque la superficie se conoce — y su compresión da la carga,
 * la carga da el agarre y el agarre, las fuerzas. El reparto de pesos sale solo de ahí.
 *
 * `step` no reserva memoria: sirve igual para el jugador y para miles de vueltas por segundo.
 */
export class Car {
  /** @param vehicle ficha del coche; si no se indica, la del circuito (ver `withVehicle`) */
  constructor(track, vehicle = track.vehicle) {
    this.track = track;
    this.vehicle = vehicle;
    const { mass, springRate, aeroFront, frontAxle, rearAxle, frontLoad, rearLoad } = vehicle;
    this.massPerWheel = mass / 4;
    this.restFront = frontLoad / springRate; // compresión en reposo
    this.restRear = rearLoad / springRate;
    // La carga aerodinámica no cae en el centro: si apoya más detrás, levanta algo el morro.
    this.aeroTorque = mass * vehicle.downforce * ((1 - aeroFront) * rearAxle - aeroFront * frontAxle);
    // Movimiento sobre el plano
    this.x = 0; this.y = 0;
    this.heading = 0;
    this.vx = 0; this.vy = 0;
    this.yawRate = 0;
    this.forwardSpeed = 0;
    this.sideSpeed = 0; //   positivo = se desliza hacia su izquierda
    // Carrocería sobre los muelles
    this.heave = 0; //       altura respecto al reposo
    this.heaveRate = 0;
    this.bodyPitch = 0; //   absoluto, positivo = morro arriba
    this.pitchRate = 0;
    this.bodyRoll = 0; //    positivo = lado izquierdo arriba
    this.rollRate = 0;
    // Ruedas
    this.compression = new Float64Array(4);
    this.load = new Float64Array(4);
    this.bump = new Float64Array(4); //       m que el piano o el arcén levantan la rueda
    this.wheelSlip = new Float64Array(4); //  lateral, 1 = agarre máximo
    this.wheelSpin = new Float64Array(4); //  exceso de par: >0 patina, <0 bloqueada; tarda en crecer
    // Mandos y ayudas
    this.steer = 0; //       volante suavizado, [-1, 1]
    this.steerAngle = 0; //  ángulo real de las ruedas delanteras
    this.drifting = false;
    // Estela del coche de delante; solo en carrera (ver `slipstream.js`)
    this.wake = 0; //        cuánto se está dentro de ella, de 0 a 1
    this.draft = 0; //       parte de la resistencia del aire que ahorra
    this.downforceLoss = 0; //parte de la carga aerodinámica que quita el aire sucio
    // Posición en el circuito
    this.h = 0; //           altura de la pista bajo el coche
    this.index = 0;
    this.s = 0;
    this.offset = 0; //      distancia lateral al eje, positivo = izquierda
    this.slope = 0; //       pendiente del trazado (suavizada), a la altura del coche
    this.crest = 0; //       curvatura vertical, positivo = vaguada
    this.bank = 0; //        peralte, positivo = lado derecho más alto
    this.press = 0; //       1/m: carga extra por v² al apoyarse en el peralte
    this.kerb = 0; //        presencia de piano en los bordes, de 0 a 1
    this.onShoulder = false;
    this.off = false; //     ha salido por completo de la pista
  }

  /** Coloca el coche parado a `s` metros de la salida y `lateral` del eje, con los muelles en reposo. */
  placeAt(s, lateral = 0) {
    const t = this.track;
    const k = (((s / t.spacing) % t.count) + t.count) % t.count;
    const i = Math.min(k | 0, t.count - 1);
    this.x = t.px[i] + t.dirX[i] * (k - i) * t.chord[i];
    this.y = t.py[i] + t.dirY[i] * (k - i) * t.chord[i];
    if (lateral !== 0) {
      this.x -= t.dirY[i] * lateral;
      this.y += t.dirX[i] * lateral;
    }
    this.heading = t.heading[i];
    this.vx = this.vy = this.yawRate = 0;
    this.forwardSpeed = this.sideSpeed = 0;
    this.steer = this.steerAngle = 0;
    this.drifting = false;
    this.index = i;
    this.#project();
    this.heave = this.heaveRate = 0;
    this.bodyPitch = this.surfacePitch;
    this.bodyRoll = this.surfaceRoll;
    this.pitchRate = this.rollRate = 0;
    const { frontLoad, rearLoad } = this.vehicle;
    for (let w = 0; w < 4; w++) {
      this.compression[w] = w < 2 ? this.restFront : this.restRear;
      this.load[w] = w < 2 ? frontLoad : rearLoad;
    }
    this.wheelSlip.fill(0);
    this.wheelSpin.fill(0);
    this.bump.fill(0);
  }

  step(controls) {
    const dt = DT, t = this.track, i = this.index, P = this.vehicle, { mass, wheelX, wheelY } = P;
    const { massPerWheel, compression: springs, load: loads, wheelSpin } = this;
    const cos = Math.cos(this.heading), sin = Math.sin(this.heading);
    const forward = this.vx * cos + this.vy * sin;
    const side = this.vy * cos - this.vx * sin;
    const speed2 = forward * forward, downforce = P.downforce * (1 - this.downforceLoss);
    // Orientación del coche respecto al trazado.
    const along = cos * t.dirX[i] + sin * t.dirY[i];
    const across = cos * t.dirY[i] - sin * t.dirX[i];

    // Crestas y vaguadas cambian el peso del coche; apoyarse en un peralte lo aumenta.
    const terrain = (this.crest * WORLD.terrainFeel + this.press) * speed2 * along * along;

    this.#steer(controls.steer, forward, side, WORLD.gravity + downforce * speed2 + terrain);
    const cosD = Math.cos(this.steerAngle), sinD = Math.sin(this.steerAngle);

    // --- Fuerzas pedidas por motor y frenos ---
    const { throttle, brake, handbrake } = controls;
    let drive = 0, braking = 0;
    if (throttle > 0) drive = throttle * P.engineAccel * engineFade(forward, P);
    else if (forward > 1) drive = -P.engineBrake * forward;
    if (brake > 0.1) {
      if (forward > 0.5 || throttle > 0) braking = brake * P.brakeAccel;
      else drive = -brake * P.reverseAccel * (1 + (forward < 0 ? forward : 0) / P.reverseMaxSpeed);
    }

    // --- Ruedas: suspensión → carga → neumático ---
    const slopeX = this.slope * along + this.bank * across, slopeY = this.slope * across - this.bank * along;
    // Barras estabilizadoras: pasan carga de la rueda extendida a la comprimida de cada eje.
    const twist = (slopeY - this.bodyRoll) * 2 * P.halfTrack;
    // Diferencial autoblocante: parte del par va a la rueda que más carga lleva. Repartido a medias (0) patina la
    // interior, que va descargada, y la exterior, que es la que sujeta el coche, ni se entera.
    const lock = P.diffLock * (drive > 0 ? 1 : 0), driven = P.driveRear > 0.5 ? 2 : 0;
    const axleLoad = loads[driven] + loads[driven + 1];
    const leftShare = axleLoad > 0 ? 0.5 + lock * (loads[driven] / axleLoad - 0.5) : 0.5;
    let lift = 0, pitchTorque = 0, rollTorque = 0; // de los muelles
    let forceX = 0, forceY = 0, yawTorque = 0; //      de los neumáticos
    for (let w = 0; w < 4; w++) {
      const wx = wheelX[w], wy = wheelY[w], front = w < 2;

      const lateral = this.offset - wx * across + wy * along;
      const edge = lateral < 0 ? -lateral : lateral, onShoulder = edge > t.halfRoad;
      let bump = 0, surfaceGrip = 1;
      if (edge > t.halfRoad - WORLD.kerbWidth) {
        const at = this.s + wx * along;
        if (this.kerb > 0) bump = kerbHeight(t, this.kerb, edge);
        if (onShoulder) {
          bump += WORLD.shoulderBumps * Math.sin(at * 1.3 + w);
          surfaceGrip = WORLD.shoulderGrip;
        } else {
          bump += this.kerb * WORLD.kerbBumps * Math.sin(at * KERB_WAVE + w);
          surfaceGrip = 1 - (1 - WORLD.kerbGrip) * this.kerb;
        }
      }
      this.bump[w] = bump;
      const ground = slopeX * wx + slopeY * wy + bump;

      const attach = this.heave + this.bodyPitch * wx + this.bodyRoll * wy;
      let compression = (front ? this.restFront : this.restRear) + ground - attach;
      if (compression < 0) compression = 0; // rueda colgando
      const rate = (compression - springs[w]) / dt;
      springs[w] = compression;
      let load = P.springRate * compression + (rate > 0 ? P.damperBump : P.damperRebound) * rate;
      if (compression > P.suspensionTravel) load += P.bumpStopRate * (compression - P.suspensionTravel);
      const roll = twist * (front ? P.antiRollFront : P.antiRollRear);
      load += wy > 0 ? roll : -roll;
      if (load < 0 || compression === 0) load = 0;
      loads[w] = load;
      lift += load;
      pitchTorque += load * wx;
      rollTorque += load * wy;

      // Velocidad del punto de contacto en los ejes de la rueda.
      const u = forward - this.yawRate * wy, v = side + this.yawRate * wx;
      const rolling = front ? u * cosD + v * sinD : u;
      const sliding = front ? v * cosD - u * sinD : v;
      const speed = rolling < 0 ? -rolling : rolling;

      let limit = frictionLimit(load, P) * surfaceGrip;
      if (!front) limit *= P.rearGripBonus;

      // Longitudinal: lo que se pide, hasta donde llega el agarre.
      let wanted = mass * drive * (front ? 1 - P.driveRear : P.driveRear) * (wy > 0 ? leftShare : 1 - leftShare);
      let brakeForce = mass * braking * (front ? P.brakeFront : 1 - P.brakeFront) * 0.5;
      if (!front && handbrake > 0.1) {
        brakeForce += mass * P.handbrakeAccel * handbrake * 0.5;
        limit *= 1 - (1 - P.handbrakeGrip) * handbrake;
      }
      // Un freno detiene la rueda, no la empuja hacia atrás.
      const stopping = (massPerWheel * speed) / dt;
      if (brakeForce > stopping) brakeForce = stopping;
      wanted -= rolling > 0 ? brakeForce : -brakeForce;
      const usage = limit > 0 ? wanted / limit : 0;
      // Pedir más de lo que aguanta hace que la rueda se bloquee o patine poco a poco, y deslizando
      // agarra menos: un pisotón corto muerde; mantenerlo alarga la frenada.
      let excess = 0;
      if (usage > 1) excess = Math.min(usage - 1, 1) * (1 - P.tractionAssist);
      else if (usage < -1) excess = Math.max(usage + 1, -1) * (1 - P.brakeAssist);
      const spin = wheelSpin[w];
      const growing = excess * spin >= 0 && Math.abs(excess) > Math.abs(spin);
      const spinning = wheelSpin[w] = spin + (excess - spin) * (growing ? P.lockRate : P.regripRate) * dt;
      limit *= lockedGrip(spinning, P);
      let longitudinal = clamp(wanted, -limit, limit);

      // Lateral: círculo de fricción. Lo que se gasta en acelerar o frenar ya no está para sujetar el coche.
      const slip = sliding / ((speed > MIN_SLIP_SPEED ? speed : MIN_SLIP_SPEED) * P.peakSlip);
      this.wheelSlip[w] = slip;
      const used = usage > 1 || usage < -1 ? 1 : usage * usage;
      let grip = -tireCurve(slip, P.slideGrip) * limit * Math.sqrt(1 - (usage > 0 && drive > 0 ? P.driveLoss : P.combinedLoss) * used);
      // Nunca más fuerza de la necesaria para anular el deslizamiento: estable a cualquier velocidad.
      const most = (0.5 * massPerWheel * (sliding < 0 ? -sliding : sliding)) / dt;
      grip = clamp(grip, -most, most);

      if (onShoulder) longitudinal -= WORLD.shoulderDrag * rolling * massPerWheel;
      const fx = front ? longitudinal * cosD - grip * sinD : longitudinal;
      const fy = front ? longitudinal * sinD + grip * cosD : grip;
      forceX += fx;
      forceY += fy;
      yawTorque += fy * wx - fx * wy;
    }

    // --- Carrocería sobre los muelles ---
    this.heaveRate += (lift / mass - WORLD.gravity - downforce * speed2 - terrain) * dt;
    this.pitchRate += ((pitchTorque + forceX * P.gravityHeight + this.aeroTorque * (1 - this.downforceLoss) * speed2) / P.pitchInertia) * dt;
    this.rollRate += ((rollTorque + forceY * P.gravityHeight) / P.rollInertia) * dt;
    this.heave += this.heaveRate * dt;
    this.bodyPitch += this.pitchRate * dt;
    this.bodyRoll += this.rollRate * dt;

    // --- Movimiento sobre el plano ---
    const weight = WORLD.gravity + terrain;
    let ax = forceX / mass - weight * slopeX;
    let ay = forceY / mass - weight * slopeY;
    const drag = P.airDrag * (1 - this.draft) * Math.sqrt(speed2 + side * side);
    ax -= drag * forward;
    ay -= drag * side;
    if (throttle === 0) ax -= P.rollingDrag * forward;
    this.vx += (ax * cos - ay * sin) * dt;
    this.vy += (ax * sin + ay * cos) * dt;
    let damping = P.yawDamping;
    if (forward > 5 && side * this.yawRate < 0) { // el derrape sigue creciendo
      const excess = Math.abs(side) / forward - P.spinAngle;
      if (excess > 0) damping += P.spinAssist * Math.min(excess, 1);
    }
    this.yawRate += (yawTorque / P.yawInertia - this.yawRate * damping) * dt;
    this.heading += this.yawRate * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.forwardSpeed = this.vx * cos + this.vy * sin;
    this.sideSpeed = this.vy * cos - this.vx * sin;
    const rear = Math.abs(this.wheelSlip[2] + this.wheelSlip[3]) / 2;
    this.drifting = forward > 8 && rear > (this.drifting ? 0.9 : 1.25);
    this.#project();
  }

  /**
   * Ángulo de las ruedas. El tope baja con la velocidad hasta el que aprovecha todo el agarre
   * delantero: con teclado, girar a fondo es tomar la curva al límite, no salirse recto.
   */
  #steer(wanted, forward, side, weight) {
    const P = this.vehicle;
    const returning = wanted * this.steer < 0 || Math.abs(wanted) < Math.abs(this.steer);
    const most = (returning ? P.steerReturnRate : P.steerRate) * DT;
    this.steer += clamp(wanted - this.steer, -most, most);

    const v2 = forward * forward;
    const tightest = v2 > 1 ? (P.wheelbase * P.corneringGrip * weight) / v2 : 1;
    const range = Math.min(tightest + P.peakSlip * P.steerSlipMargin, P.maxSteerAngle);
    // Contravolante: las ruedas tienden a seguir la dirección real del movimiento.
    const bodySlip = forward > 5 ? clamp(side / forward, -0.7, 0.7) : 0;
    let angle = this.steer * range + bodySlip * P.counterSteer;
    // Tracción delantera: cuando las ruedas que tiran patinan, además arrastran el volante.
    if (P.torqueSteer > 0) {
      const spin = this.wheelSpin[0] + this.wheelSpin[1];
      if (spin > 0) angle += P.torqueSteer * spin * Math.sin(this.s * TUG_WAVE);
    }
    this.steerAngle = clamp(angle, -P.maxSteerAngle, P.maxSteerAngle);
  }

  /** Tras moverlo desde fuera (un contacto), vuelve a situarlo en la pista. */
  relocate() { this.#project(); }

  /** Localiza el coche sobre el eje con una búsqueda local desde el tramo anterior: O(1). */
  #project() {
    const t = this.track, i = nearestSegment(t, this.x, this.y, this.index);
    const f = segmentFraction(t, this.x, this.y, i);
    this.index = i;
    this.s = (i + f) * t.spacing;
    this.offset = t.dirX[i] * (this.y - t.py[i]) - t.dirY[i] * (this.x - t.px[i]);
    this.bank = t.bank[i] + (t.bank[i + 1] - t.bank[i]) * f;
    this.kerb = t.kerb[i] + (t.kerb[i + 1] - t.kerb[i]) * f;
    this.press = this.bank * (t.curvature[i] + (t.curvature[i + 1] - t.curvature[i]) * f);
    // La altura es la del eje menos lo que baja (o sube) el peralte hacia el lado del coche.
    this.h = t.ph[i] + (t.ph[i + 1] - t.ph[i]) * f - this.bank * this.offset;
    this.slope = t.slope[i] + (t.slope[i + 1] - t.slope[i]) * f - ((t.bank[i + 1] - t.bank[i]) / t.spacing) * this.offset;
    this.crest = t.crest[i] + (t.crest[i + 1] - t.crest[i]) * f;
    const lateral = Math.abs(this.offset);
    this.onShoulder = lateral > t.halfRoad;
    this.off = lateral > t.halfTotal;
  }

  /** Inclinación de la pista bajo el coche, en su dirección y de lado a lado. */
  get surfacePitch() { return this.slope * this.#along + this.bank * this.#across; }
  get surfaceRoll() { return this.slope * this.#across - this.bank * this.#along; }
  /** Cabeceo y balanceo de la carrocería respecto a las ruedas. */
  get relativePitch() { return this.bodyPitch - this.surfacePitch; }
  get relativeRoll() { return this.bodyRoll - this.surfaceRoll; }

  get #along() {
    const t = this.track, i = this.index;
    return Math.cos(this.heading) * t.dirX[i] + Math.sin(this.heading) * t.dirY[i];
  }
  get #across() {
    const t = this.track, i = this.index;
    return Math.cos(this.heading) * t.dirY[i] - Math.sin(this.heading) * t.dirX[i];
  }
}
