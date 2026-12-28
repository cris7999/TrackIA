import { Worker } from 'node:worker_threads';

/** Equivalente en Node de `browserWorker` (src/ai/pool.js). */
export function nodeWorker() {
  const worker = new Worker(new URL('./node-worker.mjs', import.meta.url));
  return {
    post: (message, transfer) => worker.postMessage(message, transfer),
    onMessage: (fn) => worker.on('message', fn),
    onError: (fn) => worker.on('error', fn),
    terminate: () => worker.terminate(),
  };
}
