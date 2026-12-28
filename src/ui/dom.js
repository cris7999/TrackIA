export const $ = (id) => document.getElementById(id);

/** Crea un elemento. El texto entra siempre como nodo de texto, nunca como HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined));
  return el;
}

const SVG = 'http://www.w3.org/2000/svg';
export function svg(tag, attributes = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  el.append(...children);
  return el;
}

/** Escribe texto solo si cambia: el HUD se actualiza en cada frame. */
export function setText(el, text) {
  if (el.shownText !== text) {
    el.shownText = text;
    el.textContent = text;
  }
}

/** Botones excluyentes. Devuelve una función para fijar el valor desde código. */
export function segmented(container, options, onChange) {
  const buttons = options.map(([value, label]) =>
    h('button', { type: 'button', role: 'radio', onclick: () => { select(value); onChange(value); } }, label));
  const select = (value) => options.forEach(([v], i) => buttons[i].setAttribute('aria-checked', String(v === value)));
  container.replaceChildren(...buttons);
  return select;
}
