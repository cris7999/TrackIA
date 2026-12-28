import { parentPort } from 'node:worker_threads';
import { createWorkerHandler } from '../src/ai/worker-core.js';

parentPort.on('message', createWorkerHandler((message, transfer) => parentPort.postMessage(message, transfer)));
