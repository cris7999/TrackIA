/**
 * Red neuronal mínima (una capa oculta) sobre un vector plano de pesos.
 * Trabaja siempre sobre los mismos buffers: evaluar no reserva memoria.
 */
export class Network {
  constructor([inputs, hidden, outputs]) {
    this.shape = [inputs, hidden, outputs];
    this.input = new Float32Array(inputs);
    this.hidden = new Float32Array(hidden);
    this.output = new Float32Array(outputs);
    this.weights = null;
    this.base = 0;
  }

  /** Apunta a un genoma dentro de un array de población, sin copiarlo. */
  use(weights, base = 0) {
    this.weights = weights;
    this.base = base;
  }

  run() {
    const { input, hidden, output, weights } = this;
    let w = this.base;
    for (let h = 0; h < hidden.length; h++) {
      let sum = weights[w++];
      for (let i = 0; i < input.length; i++) sum += weights[w++] * input[i];
      hidden[h] = sum / (1 + Math.abs(sum)); // softsign: como tanh pero más barata
    }
    for (let o = 0; o < output.length; o++) {
      let sum = weights[w++];
      for (let h = 0; h < hidden.length; h++) sum += weights[w++] * hidden[h];
      output[o] = sum;
    }
  }
}

export const genomeSize = ([i, h, o]) => (i + 1) * h + (h + 1) * o;
