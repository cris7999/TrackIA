/**
 * Constantes de simulación comunes a todos los coches. Lo propio de cada uno (peso, motor, suspensión,
 * neumáticos) está en `vehicles.js`. Todo en unidades SI (metros, segundos, radianes, newtons).
 * Este módulo, como todo `src/sim` y `src/ai`, no conoce ni el DOM ni Three.js.
 */

/** Paso fijo de física. Jugador, IA y fantasmas usan exactamente el mismo. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

/** Una muestra de grabación cada N ticks (60 / 3 = 20 Hz, se interpola al dibujar). */
export const RECORD_EVERY = 3;

/**
 * Súbela al cambiar el CÓDIGO de la física o de los circuitos. Los valores de `WORLD` y de cada
 * coche ya forman parte de la huella de cada tiempo: al tocarlos no hay que hacer nada.
 */
export const PHYSICS_VERSION = 6;

/** El mundo y el asfalto: iguales para todos los coches. */
export const WORLD = Object.freeze({
  gravity: 14, //          exagerada: el coche se siente plantado
  terrainFeel: 0.4, //     cuánto pesan crestas y vaguadas (1 = real; con 1 habría saltos)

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
 * Contacto entre coches y muros. Solo se usan en los circuitos de carrera: en contrarreloj
 * el coche corre solo y nada de esto interviene (ni cambia la huella de sus tiempos). El tamaño de
 * cada coche está en su ficha (`vehicles.js`).
 */
export const CONTACT = Object.freeze({
  restitution: 0.12, //    rebote; bajo = los coches se apoyan en vez de salir despedidos
  friction: 0.12, //       roce entre carrocerías
  yawFactor: 0.45, //      parte del giro que provoca un golpe: 1 = física pura, trompos fáciles
  maxYawKick: 0.9, //      rad/s que puede añadir como mucho un golpe
  wallMargin: 0.35, //     m de grosor del muro
  wallRestitution: 0.15,
  wallFriction: 0.1,
});

/**
 * Rebufo: la estela que deja cada coche en carrera (ver `slipstream.js`). Tampoco interviene en contrarreloj.
 * Cuánta carga aerodinámica pierde cada coche en ella es cosa suya: `dirtyAir`, en su ficha.
 */
export const SLIPSTREAM = Object.freeze({
  length: 50, //           m de estela por detrás de la zaga
  halfWidth: 1.8, //       m a cada lado, justo detrás del coche…
  spread: 0.04, //         …y m que se abre el cono por cada metro
  drag: 0.6, //            parte de la resistencia del aire que ahorra quien va pegado y alineado
  dirtyLength: 18, //      m en los que el aire llega sucio
  buildTime: 0.25, //      s que tarda en notarse al entrar y en irse al salir
  slowSpeed: 15, //        m/s: por debajo no hay rebufo…
  fullSpeed: 25, //        …y desde aquí es completo
});
