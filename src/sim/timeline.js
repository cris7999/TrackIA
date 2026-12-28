import { nearestSegment, segmentFraction } from './track.js';
import { RECORD_HZ, STRIDE } from './recording.js';

const TELEPORT = 12; // m entre muestras: solo puede ser una reaparición

function globalSearch(track, x, y) {
  let best = 0, distance = Infinity;
  for (let i = 0; i < track.count; i++) {
    const d = (track.px[i] - x) ** 2 + (track.py[i] - y) ** 2;
    if (d < distance) { distance = d; best = i; }
  }
  return best;
}

/**
 * Tiempo al que un fantasma pasó por primera vez por cada muestra del circuito. Con esta tabla,
 * comparar al jugador con él en cualquier punto de la pista es una simple lectura.
 */
export function buildTimeline(ghost, track) {
  const { data, samples } = ghost, { count, length, spacing } = track;
  const times = new Float64Array(count + 1);
  let index = 0, lastS = 0, progress = 0, best = 0, next = 1;
  for (let k = 0; k < samples && next <= count; k++) {
    const x = data[k * STRIDE], y = data[k * STRIDE + 1];
    const moved = k ? Math.hypot(x - data[(k - 1) * STRIDE], y - data[(k - 1) * STRIDE + 1]) : 0;
    index = nearestSegment(track, x, y, moved > TELEPORT ? globalSearch(track, x, y) : index);
    const offset = track.dirX[index] * (y - track.py[index]) - track.dirY[index] * (x - track.px[index]);
    if (Math.abs(offset) > track.halfTotal) continue; // cayendo: ese avance no cuenta
    const s = (index + segmentFraction(track, x, y, index)) * spacing;
    let ds = s - lastS;
    if (ds > length / 2) ds -= length;
    else if (ds < -length / 2) ds += length;
    lastS = s;
    const before = progress;
    progress += ds;
    if (progress <= best) continue;
    const time = Math.min(k / RECORD_HZ, ghost.time);
    const from = Math.max(before, best), start = Math.max(k - 1, 0) / RECORD_HZ;
    while (next <= count && next * spacing <= progress) {
      times[next] = start + (time - start) * ((next * spacing - from) / (progress - from));
      next++;
    }
    best = progress;
  }
  times.fill(ghost.time, next); // la última muestra puede quedarse a centímetros de la meta
  times[count] = ghost.time;
  return times;
}

/** Tiempo del fantasma al llegar a `progress` metros desde la salida. */
export function timeAt(times, track, progress) {
  const k = Math.min(Math.max(progress / track.spacing, 0), track.count);
  const i = Math.min(k | 0, track.count - 1);
  return times[i] + (times[i + 1] - times[i]) * (k - i);
}
