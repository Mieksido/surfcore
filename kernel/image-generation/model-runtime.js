import { createLocalModelRuntime, localFreePort, localPortOpen } from '../local-models/runtime.js';
import { imageModelSpec } from './model-spec.js';
export const imageFreePort = localFreePort;
export const imagePortOpen = localPortOpen;
export const createImageModelRuntime = options => createLocalModelRuntime(imageModelSpec, options);
