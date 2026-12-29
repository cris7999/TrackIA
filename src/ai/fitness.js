/**
 * Función de recompensa. Es el único sitio que decide qué es "conducir bien".
 *
 * Orden de prioridades que impone:
 *   1. No acabar  → 0..progress puntos según la distancia (más un poco por ir rápido).
 *   2. Acabar     → siempre vale más que no acabar.
 *   3. Acabar antes → timeBonus puntos por cada segundo ganado al límite.
 * Las penalizaciones corrigen vicios sin llegar a invertir ese orden.
 */
export const DEFAULT_REWARD = Object.freeze({
  progress: 1000, //       puntos por completar el 100 % de la distancia
  finish: 500, //          prima por cruzar la meta
  timeBonus: 40, //        puntos por segundo por debajo del tiempo límite
  speed: 0.5, //           puntos por m/s de velocidad media (solo si no acaba)
  shoulderPenalty: 15, //  puntos por segundo pisando el arcén
  wallPenalty: 150, //     puntos por golpe contra el muro, más otro tanto por cada 5 m/s de fuerza
  jitterPenalty: 20, //    puntos por volantazo medio entre decisiones (0..2)
  stuckSeconds: 2.5, //    se elimina si no avanza `stuckMeters` en este tiempo
  stuckMeters: 8,
  slowestSpeed: 14, //     m/s de media que fijan el tiempo límite de la vuelta
});

export const timeLimit = (track, reward) => track.length / reward.slowestSpeed;

/** @param {{progress:number,finished:boolean,time:number,shoulderTime:number,walls:number,jitter:number}} run */
export function scoreRun(run, track, reward) {
  const fraction = Math.min(Math.max(run.progress / track.length, 0), 1);
  let score = fraction * reward.progress;
  if (run.finished) {
    score += reward.finish + (timeLimit(track, reward) - run.time) * reward.timeBonus;
  } else if (run.time > 0) {
    score += (Math.max(run.progress, 0) / run.time) * reward.speed;
  }
  return score - run.shoulderTime * reward.shoulderPenalty - run.walls * reward.wallPenalty - run.jitter * reward.jitterPenalty;
}
