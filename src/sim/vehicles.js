import { WORLD } from './config.js';

/**
 * Fichas de los coches. Cada una es una tabla completa: la física no tiene casos especiales por
 * categoría ni por tracción, todo sale de estos números. Para afinar un coche, cambia su ficha; para
 * añadir otro, copia una y dale otro `id`.
 *
 * Tracción: `driveRear` reparte el par entre ejes (1 = trasera, 0 = delantera).
 */
const F1 = {
  // Geometría y masas. El dibujo usa las mismas medidas para colocar las ruedas.
  mass: 760, //            kg
  frontAxle: 1.5, //       m del centro de gravedad al eje delantero: más lejos = menos peso delante
  rearAxle: 1.3,
  halfTrack: 0.95, //      m del centro a cada rueda
  wheelRadius: 0.42,
  gravityHeight: 0.24, //  altura del centro de gravedad: más alta = más balanceo y cabeceo
  yawInertia: 1000, //     kg·m²: más alta = más perezoso al girar y al recuperar
  pitchInertia: 850,
  rollInertia: 270,
  // Caja con ruedas y alerones, vista desde arriba, para los choques
  halfLength: 2.4,
  halfWidth: 1.16,
  overhang: 0.19, //       m que el centro de la caja está por delante del punto medio entre ejes

  // Motor y frenos (aceleraciones; se multiplican por la masa)
  engineAccel: 27,
  torqueCurve: 1, //       cómo cae el empuje con la velocidad: 1 = en línea recta; más = aguanta el par hasta más arriba
  diffLock: 0.8, //          par que el diferencial pasa a la rueda con más carga (0 = a medias, 1 = todo según la carga)
  maxSpeed: 112, //        m/s a los que el motor deja de empujar; el aire lo frena antes (ver `topSpeed`)
  driveRear: 1,
  brakeAccel: 42,
  brakeFront: 0.64, //     reparto de frenada: más bajo = la trasera se cruza al frenar
  reverseAccel: 13,
  reverseMaxSpeed: 14,
  rollingDrag: 0.02, //    1/s, resistencia a rodar al soltar el gas
  engineBrake: 0.06, //    1/s de retención en las ruedas motrices al soltar el gas

  // Aerodinámica
  downforce: 0.0035, //    1/m: carga extra por v² (a 60 m/s, +12,6 m/s²)
  dirtyAir: 0.25, //       parte de esa carga que se pierde pegado a otro coche (0 = no le afecta)
  aeroFront: 0.42, //      parte de esa carga en el eje delantero: menos = trasera más firme en rápidas
  airDrag: 0.0014, //      1/m: resistencia del aire por v²

  // Suspensión, por rueda
  springRate: 52000, //    N/m
  damperBump: 3300, //     N·s/m al comprimirse
  damperRebound: 4300, //  N·s/m al extenderse
  suspensionTravel: 0.2, //m de compresión antes del tope
  bumpStopRate: 90000, //  N/m extra al llegar al tope
  antiRollFront: 8000, //  N/m entre las dos ruedas del eje: el eje más rígido pierde agarre antes,
  antiRollRear: 9000, //   así que subir la trasera hace rotar el coche y subir la delantera, subvirar

  // Neumáticos
  grip: 1.95, //           coeficiente de fricción con carga normal
  rearGripBonus: 1.11, //  >1 = el coche tiende a subvirar (estable); <1 = suelta la trasera
  loadSensitivity: 0.12, //cuánto rinde de menos una rueda sobrecargada: es lo que da efecto al reparto de pesos
  peakSlip: 0.13, //       deslizamiento lateral (tangente) con agarre máximo: menos = más directo y más brusco al perderse
  slideGrip: 0.76, //      fracción de agarre que queda al deslizar del todo
  combinedLoss: 0.7, //    agarre lateral que se gasta al frenar al límite (0 = nada, 1 = todo)
  driveLoss: 0.9, //       lo mismo al acelerar, en las ruedas motrices: más = el gas suelta antes el eje que empuja
  lockLoss: 0.35, //       agarre que se pierde, en ambos sentidos, al bloquear o patinar del todo
  lockRange: 0.2, //       exceso de par (sobre el agarre) con el que se pierde todo eso
  lockRate: 9, //          1/s con que una rueda llega a bloquearse o patinar
  regripRate: 16, //       1/s con que vuelve a agarrar al aliviar el pedal
  handbrakeGrip: 0.62, //  agarre trasero con el freno de mano
  handbrakeAccel: 9,

  // Dirección y ayudas
  steerRate: 8, //         1/s, velocidad con la que gira el volante
  steerReturnRate: 11,
  maxSteerAngle: 0.5, //   rad a baja velocidad
  steerSlipMargin: 0.75, //giro extra sobre el ideal, en unidades de peakSlip: más = permite pasarse
  counterSteer: 0.5, //    contravolante automático al derrapar (0 = ninguno)
  torqueSteer: 0, //       rad que tira el volante a un lado y a otro cuando patinan las ruedas delanteras
  yawDamping: 1.2, //      1/s, resistencia general a girar sobre sí mismo
  spinAngle: 0.32, //      rad de derrape a partir de los que se ayuda a no hacer un trompo
  spinAssist: 22, //       fuerza de esa ayuda (0 = ninguna)
  brakeAssist: 0.5, //     ABS suave: fracción del bloqueo que evita (0 = sin ABS, 1 = nunca bloquea)
  tractionAssist: 0.5, //  control de tracción: fracción del patinaje que evita
};

/** Lo común a los dos turismos: pesan más, van sobre muelles blandos y casi no tienen aerodinámica. */
const TOURING = {
  mass: 1250,
  frontAxle: 1.32,
  rearAxle: 1.33,
  halfTrack: 0.82,
  wheelRadius: 0.33,
  gravityHeight: 0.42,
  yawInertia: 2000,
  pitchInertia: 1750,
  rollInertia: 520,
  halfLength: 2.2,
  halfWidth: 0.95,
  overhang: 0,

  engineAccel: 16,
  torqueCurve: 1,
  diffLock: 0,
  maxSpeed: 88,
  driveRear: 1,
  brakeAccel: 31,
  brakeFront: 0.68,
  reverseAccel: 10,
  reverseMaxSpeed: 12,
  rollingDrag: 0.02,
  engineBrake: 0.06,

  downforce: 0.0005,
  dirtyAir: 0,
  aeroFront: 0.3,
  airDrag: 0.0016,

  springRate: 26000,
  damperBump: 2300,
  damperRebound: 3200,
  suspensionTravel: 0.3,
  bumpStopRate: 90000,
  antiRollFront: 7000,
  antiRollRear: 8000,

  grip: 1.75,
  rearGripBonus: 1.1,
  loadSensitivity: 0.16,
  peakSlip: 0.18,
  slideGrip: 0.88,
  combinedLoss: 0.85,
  driveLoss: 0.85,
  lockLoss: 0.28,
  lockRange: 0.3,
  lockRate: 7,
  regripRate: 14,
  handbrakeGrip: 0.55,
  handbrakeAccel: 8,

  steerRate: 5,
  steerReturnRate: 7.5,
  maxSteerAngle: 0.58,
  steerSlipMargin: 0.75,
  counterSteer: 0.55,
  torqueSteer: 0,
  yawDamping: 1.4,
  spinAngle: 0.5,
  spinAssist: 22,
  brakeAssist: 0.5,
  tractionAssist: 0.25,
};

/** Motor, cambio y ruedas motrices delante: morro pesado. */
const TOURING_FWD = {
  ...TOURING,
  frontAxle: 1.08,
  rearAxle: 1.57,
  driveRear: 0,
  brakeFront: 0.74,
  antiRollFront: 5000,
  antiRollRear: 12000,
  grip: 1.8,
  rearGripBonus: 1.06,
  counterSteer: 0.45,
  torqueSteer: 0.03,
  tractionAssist: 0.3,
};

/** Propulsión: lo que hace que el gas mueva la trasera, pero avisando y con margen para corregir. */
const TOURING_RWD = {
  ...TOURING,
  torqueCurve: 1.5, //     más empuje a media velocidad, que es donde están las curvas
  maxSpeed: 80,
  diffLock: 0.5,
  rearGripBonus: 1,
  counterSteer: 0.65,
  yawDamping: 2,
  spinAngle: 0.3,
  tractionAssist: 0.1,
};

/** Parte del empuje del motor que queda a `speed` m/s: entera en parado y nada a `maxSpeed`. */
export function engineFade(speed, { maxSpeed, torqueCurve }) {
  const r = speed > 0 ? speed / maxSpeed : 0;
  if (r >= 1) return 0;
  return 1 - (torqueCurve === 1 ? r : Math.pow(r, torqueCurve));
}

/** Punta real (m/s): donde la resistencia del aire iguala al motor. */
function findTopSpeed(tuning) {
  let slow = 0, fast = tuning.maxSpeed;
  for (let i = 0; i < 40; i++) {
    const v = (slow + fast) / 2;
    if (tuning.engineAccel * engineFade(v, tuning) > tuning.airDrag * v * v) slow = v;
    else fast = v;
  }
  return slow;
}

/** Añade a una ficha lo que se deduce de ella. */
export function createVehicle(info, tuning) {
  const wheelbase = tuning.frontAxle + tuning.rearAxle, weight = tuning.mass * WORLD.gravity;
  return Object.freeze({
    ...info,
    ...tuning,
    /** Los números de la ficha, sin lo demás: es lo que entra en la huella de los tiempos. */
    tuning: Object.freeze(tuning),
    // Ruedas, siempre en este orden: delantera izq., delantera der., trasera izq., trasera der.
    wheelX: Object.freeze([tuning.frontAxle, tuning.frontAxle, -tuning.rearAxle, -tuning.rearAxle]),
    wheelY: Object.freeze([tuning.halfTrack, -tuning.halfTrack, tuning.halfTrack, -tuning.halfTrack]),
    wheelbase,
    /** Punto medio entre ejes y centro de la caja, en metros por delante del centro de gravedad. */
    middle: (tuning.frontAxle - tuning.rearAxle) / 2,
    centerOffset: (tuning.frontAxle - tuning.rearAxle) / 2 + tuning.overhang,
    // Peso en reposo sobre una rueda de cada eje. El neumático se compara siempre con la media: el eje
    // más cargado rinde proporcionalmente menos, y por eso un morro pesado subvira.
    frontLoad: (weight * tuning.rearAxle) / wheelbase / 2,
    rearLoad: (weight * tuning.frontAxle) / wheelbase / 2,
    meanLoad: weight / 4,
    /** Coeficiente medio de los cuatro neumáticos en una curva al límite, con el peso ya transferido. */
    corneringGrip: tuning.grip * (1 - 0.32 * tuning.loadSensitivity),
    topSpeed: findTopSpeed(tuning),
  });
}

/** `look` elige la carrocería (ver `render/car-mesh.js`). */
export const VEHICLES = [
  createVehicle({
    id: 'f1', category: 'f1', drive: 'RWD', name: 'F1', look: 'monoplaza',
    blurb: 'Pegado al suelo en rápidas, con menos apoyo en lentas. Si pisas de golpe al salir, se cruza.',
  }, F1),
  createVehicle({
    id: 'turismo-fwd', category: 'turismo', drive: 'FWD', name: 'Turismo FWD', look: 'compacto',
    blurb: 'Estable y noble. Con demasiado gas en plena curva, el morro se va recto: suelta y vuelve a entrar.',
  }, TOURING_FWD),
  createVehicle({
    id: 'turismo-rwd', category: 'turismo', drive: 'RWD', name: 'Turismo RWD', look: 'berlina',
    blurb: 'Juguetón. Con el gas se redondea la curva y la trasera avisa antes de irse.',
  }, TOURING_RWD),
];

export const CATEGORIES = [['f1', 'F1'], ['turismo', 'Turismo']];
export const DEFAULT_VEHICLE = VEHICLES[0];

export const getVehicle = (id) => VEHICLES.find((v) => v.id === id) ?? DEFAULT_VEHICLE;
/** Coche de un modelo o fantasma guardado; los anteriores a las categorías eran todos del monoplaza. */
export const vehicleIdOf = (item) => item.vehicleId ?? DEFAULT_VEHICLE.id;
export const vehiclesIn = (category) => VEHICLES.filter((v) => v.category === category);
