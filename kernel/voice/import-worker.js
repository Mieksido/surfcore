/** 仅后台线程执行模型工件导入，不启动模型，不连接服务商。 */
import { parentPort, workerData } from 'node:worker_threads';
import { createVoiceModels } from './models.js';
import { importModelArtifactBackground } from './model-store.js';
import { createImportExecution } from './import-work.js';

if (parentPort && workerData?.control) {
  const execution = createImportExecution(new Int32Array(workerData.control), (progress) => parentPort.postMessage({ progress }));
  const api = createVoiceModels({ configFile: workerData.configFile, providersFile: workerData.providersFile,
    runtime: { status: async () => workerData.snapshot },
    importArtifact: (options) => importModelArtifactBackground(options, execution) });
  const result = await api.importModel(workerData.payload);
  parentPort.postMessage({ result });
  parentPort.close();
}
