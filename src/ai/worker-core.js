import { buildTrack } from '../sim/track.js';
import { getVehicle } from '../sim/vehicles.js';
import { Evaluator } from './evaluator.js';
import { RaceEvaluator } from './racing/race-evaluator.js';

/** Lógica del worker sin depender de si corre en el navegador o en Node. */
export function createWorkerHandler(reply) {
  let evaluator = null;
  return (message) => {
    if (message.type === 'configure') {
      const track = buildTrack(message.trackDef, getVehicle(message.vehicleId));
      evaluator = message.discipline === 'carrera' ? new RaceEvaluator(track, message) : new Evaluator(track, message.reward);
      return;
    }
    if (evaluator instanceof RaceEvaluator) {
      const { results } = evaluator.run(message);
      reply({ job: message.job, results }, [results.buffer]);
      return;
    }
    const { results, poses } = evaluator.evaluateBatch(message.genomes, message.count, message.record);
    reply({ job: message.job, results, poses }, poses ? [results.buffer, poses.buffer] : [results.buffer]);
  };
}
