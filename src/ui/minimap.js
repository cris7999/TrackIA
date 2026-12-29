import { svg } from './dom.js';

/** Trazado del circuito en SVG, con puntos móviles opcionales. */
export class MiniMap {
  constructor(track, width, height, { outlined = false, padding = 8 } = {}) {
    const xs = track.px, ys = track.py;
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    this.scale = Math.min((width - padding * 2) / (x1 - x0), (height - padding * 2) / (y1 - y0));
    this.ox = (width - (x1 - x0) * this.scale) / 2 - x0 * this.scale;
    this.oy = (height + (y1 - y0) * this.scale) / 2 + y0 * this.scale;
    let path = '';
    const step = Math.max(3, Math.round(track.count / 700)); // de sobra para el tamaño al que se ve
    for (let i = 0; i < track.count; i += step) path += `${i ? 'L' : 'M'}${this.#x(xs[i])} ${this.#y(ys[i])}`;
    path += 'Z';
    this.element = svg('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' }, svg('path', { d: path, class: 'track-line' }));
    if (outlined) this.element.append(svg('path', { d: path, class: 'track-line inner' }));
  }

  #x(x) { return (x * this.scale + this.ox).toFixed(1); }
  #y(y) { return (this.oy - y * this.scale).toFixed(1); }

  addDot(color, radius = 5) {
    const dot = svg('circle', { r: radius, fill: color, stroke: '#16203a', 'stroke-width': 2 });
    this.element.append(dot);
    return dot;
  }

  move(dot, pose) {
    dot.setAttribute('cx', this.#x(pose.x));
    dot.setAttribute('cy', this.#y(pose.y));
  }
}
