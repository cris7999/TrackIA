import { createWorkerHandler } from './worker-core.js';

const handle = createWorkerHandler((message, transfer) => self.postMessage(message, transfer));
self.onmessage = (event) => handle(event.data);
