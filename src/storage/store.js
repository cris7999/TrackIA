/**
 * Guardado de modelos y fantasmas. Usa el servidor local (archivos en data/) y, si la página
 * se sirve desde un hosting estático sin API, recurre a localStorage con la misma interfaz.
 */
const KINDS = ['models', 'ghosts'];

class ServerBackend {
  location = 'data/';

  async #request(path, options) {
    const response = await fetch(`api/${path}`, options);
    if (!response.ok) throw new Error(`El servidor respondió ${response.status} al acceder a ${path}`);
    return response.json();
  }

  list(kind) { return this.#request(kind); }
  get(kind, id) { return this.#request(`${kind}/${id}`); }
  remove(kind, id) { return this.#request(`${kind}/${id}`, { method: 'DELETE' }); }
  put(kind, item) {
    return this.#request(`${kind}/${item.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    });
  }
}

class BrowserBackend {
  location = 'este navegador';

  #key(kind, id) { return `trackia/${kind}/${id}`; }
  async list(kind) {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(this.#key(kind, '')))
      .map((key) => JSON.parse(localStorage.getItem(key)));
  }
  async get(kind, id) { return JSON.parse(localStorage.getItem(this.#key(kind, id))); }
  async remove(kind, id) { localStorage.removeItem(this.#key(kind, id)); }
  async put(kind, item) { localStorage.setItem(this.#key(kind, item.id), JSON.stringify(item)); }
}

export async function openStore() {
  try {
    const response = await fetch('api/status');
    if ((await response.json()).app === 'trackia') return new Store(new ServerBackend());
  } catch { /* sin API: se usa el navegador */ }
  return new Store(new BrowserBackend());
}

/** Un récord por circuito y coche. La huella incluye trazado y física: cambiar cualquiera de los dos no pisa el anterior. */
export const recordId = (track) => `pb-${track.id}-${track.vehicle.id}-${track.hash}`;

export class Store {
  constructor(backend) {
    this.backend = backend;
    this.location = backend.location;
    /** Listas ligeras en memoria, para pintar menús sin esperar. */
    this.models = [];
    this.ghosts = [];
  }

  async refresh() {
    [this.models, this.ghosts] = await Promise.all(KINDS.map((kind) => this.backend.list(kind)));
    this.models.sort((a, b) => (a.time || Infinity) - (b.time || Infinity));
  }

  async saveModel(model) { await this.backend.put('models', model); await this.refresh(); }
  async deleteModel(id) { await this.backend.remove('models', id); await this.refresh(); }
  loadModel(id) { return this.backend.get('models', id); }

  /** Récord personal del circuito con el coche elegido (ligero), si se hizo con la física y el trazado actuales. */
  record(track) {
    return this.ghosts.find((g) => g.id === recordId(track)) ?? null;
  }
  async saveRecord(ghost) { await this.backend.put('ghosts', ghost); await this.refresh(); }
  loadGhost(id) { return this.backend.get('ghosts', id); }
}

/** Preferencias pequeñas del usuario. */
export const preferences = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(`trackia/pref/${key}`)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`trackia/pref/${key}`, JSON.stringify(value)); } catch { /* modo privado */ }
  },
};
