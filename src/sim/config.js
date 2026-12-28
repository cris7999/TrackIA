/**
 * Constantes de simulación. Todo en unidades SI (metros, segundos, radianes, newtons).
 * Este módulo, como todo `src/sim` y `src/ai`, no conoce ni el DOM ni Three.js.
 */

/** Paso fijo de física. Jugador, IA y fantasmas usan exactamente el mismo. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

/** Una muestra de grabación cada N ticks (60 / 3 = 20 Hz, se interpola al dibujar). */
export const RECORD_EVERY = 3;

/**
 * Súbela al cambiar el CÓDIGO de la física o de los circuitos. Los valores de `PHYSICS` y
 * `VEHICLE` ya forman parte de la huella de cada tiempo: al tocarlos no hay que hacer nada.
 */
export const PHYSICS_VERSION = 4;

/** Geometría y masas. El render usa las mismas medidas para colocar las ruedas. */
export const VEHICLE = Object.freeze({
  mass: 900, //            kg
  frontAxle: 1.35, //      m del centro de gravedad al eje delantero
  rearAxle: 1.35,
  halfTrack: 0.95, //      m del centro a cada rueda
  wheelRadius: 0.42,
  gravityHeight: 0.3, //   altura del centro de gravedad: más alta = más balanceo y cabeceo
  yawInertia: 1250, //     kg·m²: más alta = más perezoso al girar y al recuperar
  pitchInertia: 1000,
  rollInertia: 320,
});

export const PHYSICS = Object.freeze({
  // Motor y frenos (aceleraciones; se multiplican por la masa)
  maxSpeed: 93, //         m/s a los que el motor deja de empujar; el aire lo frena antes, en unos 69
  engineAccel: 25,
  driveRear: 0.78, //       reparto de tracción: 1 = solo trasera, 0 = solo delantera
  brakeAccel: 38, //       pisado a fondo bloquea por debajo de ~150 km/h; más rápido no llega
  brakeFront: 0.74, //      reparto de frenada: más bajo = la trasera se cruza al frenar
  reverseAccel: 13,
  reverseMaxSpeed: 14,
  rollingDrag: 0.02, //    1/s, resistencia a rodar al soltar el gas
  engineBrake: 0.06, //    1/s de retención en las ruedas motrices al soltar el gas
  gravity: 14, //          exagerada: el coche se siente plantado
  downforce: 0.0016, //    1/m: carga extra por v² (a 60 m/s, +5,8 m/s²)
  airDrag: 0.0014, //      1/m: resistencia del aire por v² (a 60 m/s, 5 m/s²)
  aeroFront: 0.42, //      parte de la carga aerodinámica en el eje delantero: menos = trasera más firme en rápidas
  terrainFeel: 0.4, //     cuánto pesan crestas y vaguadas (1 = real; con 1 habría saltos)

  // Suspensión, por rueda
  springRate: 23000, //    N/m
  damperBump: 2100, //     N·s/m al comprimirse
  damperRebound: 2900, //  N·s/m al extenderse
  suspensionTravel: 0.24, // m de compresión antes del tope
  bumpStopRate: 90000, //  N/m extra al llegar al tope
  antiRollFront: 3500, //  N/m entre las dos ruedas del eje: el eje más rígido pierde agarre antes,
  antiRollRear: 7000, //   así que subir la trasera hace rotar el coche y subir la delantera, subvirar

  // Neumáticos
  grip: 2.13, //           coeficiente de fricción con carga normal
  rearGripBonus: 1.1, //  >1 = el coche tiende a subvirar (estable); <1 = suelta la trasera
  loadSensitivity: 0.18, //cuánto rinde de menos una rueda sobrecargada: es lo que da efecto al reparto de pesos
  peakSlip: 0.15, //       deslizamiento lateral (tangente) con agarre máximo, ~8,5°
  slideGrip: 0.8, //       fracción de agarre que queda al deslizar del todo
  combinedLoss: 0.7, //    agarre lateral que se gasta al acelerar o frenar al límite (0 = nada)
  lockLoss: 0.35, //       agarre que se pierde, en ambos sentidos, al bloquear o patinar del todo
  lockRange: 0.2, //       exceso de par (sobre el agarre) con el que se pierde todo eso
  lockRate: 9, //          1/s con que una rueda llega a bloquearse o patinar
  regripRate: 16, //       1/s con que vuelve a agarrar al aliviar el pedal
  handbrakeGrip: 0.62, //  agarre trasero con el freno de mano
  handbrakeAccel: 9,

  // Dirección y ayudas
  steerRate: 6, //         1/s, velocidad con la que gira el volante
  steerReturnRate: 9,
  maxSteerAngle: 0.55, //  rad a baja velocidad
  steerSlipMargin: 0.75, //giro extra sobre el ideal, en unidades de peakSlip: más = permite pasarse
  counterSteer: 0.45, //   contravolante automático al derrapar (0 = ninguno)
  yawDamping: 1.2, //      1/s, resistencia general a girar sobre sí mismo
  spinAngle: 0.45, //      rad de derrape a partir de los que se ayuda a no hacer un trompo
  spinAssist: 22, //       fuerza de esa ayuda (0 = ninguna)
  brakeAssist: 0.5, //     ABS suave: fracción del bloqueo que evita (0 = sin ABS, 1 = nunca bloquea)
  tractionAssist: 0.5, //  control de tracción: fracción del patinaje que evita

  // Pianos: banda del borde del asfalto en las curvas
  kerbWidth: 0.9, //       m
  kerbRise: 0.04, //       m que se levanta el borde exterior; el arcén baja de nuevo hasta cero
  kerbBumps: 0.01, //      m de los resaltes: hacen vibrar la suspensión y aligeran la rueda
  kerbGrip: 0.9, //        multiplicador de agarre, rueda a rueda

  // Arcén
  shoulderGrip: 0.6, //    multiplicador de agarre, rueda a rueda
  shoulderDrag: 0.75, //   1/s
  shoulderBumps: 0.012, // m de rugosidad
});

/**
 * Contacto entre coches, muros y rebufo. Solo se usan en los circuitos de carrera: en contrarreloj
 * el coche corre solo y nada de esto interviene (ni cambia la huella de sus tiempos).
 */
export const CONTACT = Object.freeze({
  // Caja del chasis con ruedas y alerones, vista desde arriba
  halfLength: 2.4, //      m
  halfWidth: 1.16,
  centerOffset: 0.19, //   m que el centro de la caja está por delante del centro de gravedad
  restitution: 0.12, //    rebote; bajo = los coches se apoyan en vez de salir despedidos
  friction: 0.12, //       roce entre carrocerías
  yawFactor: 0.45, //      parte del giro que provoca un golpe: 1 = física pura, trompos fáciles
  maxYawKick: 0.9, //      rad/s que puede añadir como mucho un golpe
  wallMargin: 0.35, //     m de grosor del muro
  wallRestitution: 0.15,
  wallFriction: 0.1,
  draftLength: 34, //      m de estela
  draftWidth: 1.7, //      m a cada lado del eje del coche de delante
  draftMax: 0.5, //        parte de la resistencia del aire que ahorra el rebufo pegado
});
