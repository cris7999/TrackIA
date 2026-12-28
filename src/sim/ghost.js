import { STRIDE, RECORD_HZ } from './recording.js';

export function encodeFloats(floats) {
  const bytes = new Uint8Array(floats.buffer, floats.byteOffset, floats.byteLength);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function decodeFloats(base64) {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

export const newId = (prefix) =>
  `${prefix}-${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36).padStart(3, '0')}`;

/** Fantasma = trayectoria grabada + tiempos. Se guarda la pose, no los mandos: siempre se ve igual. */
export function createRecordedGhost({ track, name, source, time, splits, data }) {
  return {
    kind: 'ghost',
    id: newId('g'),
    name,
    source, // 'ai' | 'player'
    trackId: track.id,
    trackHash: track.hash,
    vehicleId: track.vehicle.id,
    hz: RECORD_HZ,
    time,
    splits: Array.from(splits, (t) => +t.toFixed(4)),
    data: encodeFloats(data),
    savedAt: new Date().toISOString(),
  };
}

export const isGhostValid = (ghost, track) => ghost.trackHash === track.hash && ghost.hz === RECORD_HZ;

/** Prepara un fantasma guardado para reproducirlo. */
export function openGhost(ghost) {
  const data = decodeFloats(ghost.data);
  return { ...ghost, data, samples: data.length / STRIDE };
}
