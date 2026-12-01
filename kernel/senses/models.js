/** 感官各自持有包契约；共用机制不跨越四层边界。 */
import path from 'node:path';
import { createStore } from '../store/persist.js';
import { createLocalModels } from '../local-models/manager.js';
export function senseModelSpec(kind) {
  if (!['vision', 'hearing'].includes(kind)) throw Error('sense-kind');
  return { uniquePackageVersion: true, capabilityLabels: { vision: '视觉', hearing: '听觉' }, domain: 'senses', label: kind === 'vision' ? '视觉' : '听觉', modelPrefix: kind === 'vision' ? 'svi_' : 'shi_',
    operationPrefix: kind === 'vision' ? 'svop_' : 'shop_', manifestFile: 'sense-model.json', format: 'surfcore-sense-model',
    endpointField: 'recognizePath', envPrefix: 'SURFCORE_SENSE', required: { capability: kind, protocol: kind === 'vision' ? 'chat' : 'transcriptions' },
    healthIdentity: { capability: kind }, connectionFields: { protocol: kind === 'vision' ? 'chat' : 'transcriptions' } };
}
export function createSenseModels({ kind, dir, store, ...options }) {
  const modelDir = path.join(dir, 'models', kind), files = createStore({ dir: modelDir });
  // 登记分目录，写锁共用感官锁：导入、启停、识别和配置不会相互穿插。
  return createLocalModels(senseModelSpec(kind), { ...options, dir: modelDir,
    store: { ...files, acquireLock: () => store.acquireLock(), releaseLock: () => store.releaseLock() } });
}
