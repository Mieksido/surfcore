import { workerData } from 'node:worker_threads';
import { imageModelSpec } from './model-spec.js';
if (workerData) workerData.spec = imageModelSpec;
await import('../local-models/worker.js');
