import { h, svg } from './dom.js';

const WIDTH = 100, HEIGHT = 100; // coordenadas internas; el SVG se estira al contenedor

/**
 * Gráfica de líneas pequeña con cursor y lectura al pasar el ratón.
 * @param series [{label, color, value: (punto) => number|null}]
 */
export class LineChart {
  constructor({ title, series, format, range, empty }) {
    Object.assign(this, { title, series, format, range, points: [] });
    this.lines = series.map((s) => svg('polyline', { stroke: s.color }));
    const grid = [0, HEIGHT].map((y) => svg('line', { class: 'grid', x1: 0, x2: WIDTH, y1: y, y2: y }));
    this.hi = h('span', { className: 'axis hi' });
    this.lo = h('span', { className: 'axis lo' });
    this.cross = h('div', { className: 'cross', hidden: true });
    this.tip = h('div', { className: 'tip', hidden: true });
    this.empty = h('div', { className: 'empty' }, empty);
    this.plot = h('div', { className: 'plot' },
      svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, ...grid, ...this.lines),
      this.hi, this.lo, this.cross, this.empty, this.tip);
    const legend = series.length > 1
      ? h('span', { className: 'legend' }, ...series.map((s) =>
        h('span', {}, h('i', { style: { '--c': s.color } }), s.label)))
      : null;
    this.element = h('figure', { className: 'chart' }, h('figcaption', {}, h('span', {}, title), legend), this.plot);
    this.plot.addEventListener('pointermove', (e) => this.#hover(e));
    this.plot.addEventListener('pointerleave', () => { this.cross.hidden = this.tip.hidden = true; });
  }

  /** @param points filas de `History.points` (la columna 0 es la generación) */
  update(points) {
    this.points = points.filter((p) => this.series[0].value(p) !== null);
    const enough = this.points.length > 1;
    this.empty.hidden = enough;
    this.hi.hidden = this.lo.hidden = !enough;
    if (!enough) {
      for (const line of this.lines) line.setAttribute('points', '');
      return;
    }
    let min = Infinity, max = -Infinity;
    for (const p of this.points) {
      for (const s of this.series) { const v = s.value(p); min = Math.min(min, v); max = Math.max(max, v); }
    }
    if (this.range) [min, max] = this.range;
    if (max - min < 1e-6) max = min + 1;
    const first = this.points[0][0], span = Math.max(this.points.at(-1)[0] - first, 1);
    this.first = first;
    this.span = span;
    this.series.forEach((s, i) => {
      let path = '';
      for (const p of this.points) {
        path += `${(((p[0] - first) / span) * WIDTH).toFixed(2)},${(HEIGHT - ((s.value(p) - min) / (max - min)) * HEIGHT).toFixed(1)} `;
      }
      this.lines[i].setAttribute('points', path);
    });
    this.hi.textContent = this.format(max);
    this.lo.textContent = this.format(min);
  }

  #hover(event) {
    if (this.points.length < 2) return;
    const box = this.plot.getBoundingClientRect();
    const at = this.first + ((event.clientX - box.left) / box.width) * this.span;
    let best = this.points[0];
    for (const p of this.points) if (Math.abs(p[0] - at) < Math.abs(best[0] - at)) best = p;
    const x = ((best[0] - this.first) / this.span) * box.width;
    this.cross.style.left = `${x}px`;
    this.tip.style.left = `${Math.min(Math.max(x, 80), box.width - 80)}px`;
    this.tip.replaceChildren(`Gen. ${best[0]}  `);
    this.series.forEach((s, i) => {
      this.tip.append(i ? ' · ' : '', h('b', {}, this.format(s.value(best))), this.series.length > 1 ? ` ${s.label.toLowerCase()}` : '');
    });
    this.cross.hidden = this.tip.hidden = false;
  }
}
