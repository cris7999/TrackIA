export function formatTime(seconds) {
  const ms = Math.floor(seconds * 1000 + 1e-6);
  const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60;
  return `${m}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

/** `digits`: 3 para tiempos definitivos, 2 para el diferencial en vivo. */
const isTie = (d, digits) => Math.abs(d) < 0.5 / 10 ** digits;
export const formatDelta = (d, digits = 3) =>
  `${isTie(d, digits) ? '±' : d < 0 ? '−' : '+'}${Math.abs(d).toFixed(digits)}`;
export const deltaClass = (d, digits = 3) => (isTie(d, digits) ? '' : d < 0 ? 'faster' : 'slower');
export const formatPercent = (f) => `${Math.round(f * 100)} %`;
export const formatInt = (n) => Math.round(n).toLocaleString('es-ES');
