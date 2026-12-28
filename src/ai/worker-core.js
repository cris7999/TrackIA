import { buildTrack } from '../sim/track.js';
import { Evaluator } from './evaluator.js';

/** Lógica del worker sin depender de si corre en el navegador o en Node. */
export function createWorkerHandler(reply) {
  let evaluator = null;
  return (message) => {
    if (message.type === 'configure') {
      evaluator = new Evaluator(buildTrack(message.trackDef), message.reward);
      return;
    }
    const { results, poses } = evaluator.evaluateBatch(message.genomes, message.count, message.record);
    reply({ job: message.job, results, poses }, poses ? [results.buffer, poses.buffer] : [results.buffer]);
  };
}
