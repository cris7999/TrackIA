import { $, h } from './dom.js';

/** Ventana modal única para pausa y resultado. */
export const overlay = {
  get open() { return !$('overlay').hidden; },

  /** @param actions [{label, run, primary}] */
  show(title, body, actions) {
    $('overlay-title').textContent = title;
    $('overlay-body').replaceChildren(...body);
    $('overlay-actions').replaceChildren(...actions.map(({ label, run, primary }) =>
      h('button', { className: primary ? 'primary' : '', onclick: run }, label)));
    $('overlay').hidden = false;
    $('overlay-actions').firstElementChild.focus();
  },

  hide() { $('overlay').hidden = true; },
};
