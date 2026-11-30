import { createLocalModels } from '../local-models/manager.js';
import { imageModelSpec } from './model-spec.js';
export const createImageModels = options => createLocalModels(imageModelSpec, options);
