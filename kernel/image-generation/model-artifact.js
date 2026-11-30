import { createModelArtifact, localModelPath } from '../local-models/artifact.js';
import { imageModelSpec } from './model-spec.js';
const artifact = createModelArtifact(imageModelSpec);
export const imageModelPath = localModelPath;
export const normalizeImageManifest = artifact.normalizeManifest;
export const imageModelPlainPath = artifact.plainPath;
export const inspectImageArtifact = artifact.inspect;
