import {isMainThread, parentPort, Worker, workerData} from 'node:worker_threads';
import {join} from 'node:path';
import {openAnalysisIndex} from './analysis-index.js';
import {openPersonaProjections} from './persona-projections.js';

// Live reads across every room of the same persona wait for all writes submitted so far.
const writes = new Map();
const openBatches = new Map();
export function projectionsThroughNow(personaDir) {
  return writes.get(personaDir) ?? Promise.resolve();
}
function writeBatch(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {workerData:data, execArgv:[]});
    let result;
    worker.once('message', value => { result = value; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && result?.length === data.thoughts.length) resolve(result);
      else reject(new Error('记忆索引写入中断'));
    });
  });
}
export function queueProjection({personaDir, folder, origin, thought}) {
  let batch = openBatches.get(personaDir);
  if (!batch || batch.folder !== folder || batch.origin !== origin || batch.thoughts.length >= 32) {
    const next = {kind:'surfcore.projection', folder, origin, personaDir, thoughts:[]};
    batch = next;
    openBatches.set(personaDir, next);
    const done = projectionsThroughNow(personaDir).then(() => {
      if (openBatches.get(personaDir) === next) openBatches.delete(personaDir);
      return writeBatch({kind:next.kind, folder, origin, personaDir, thoughts:next.thoughts});
    });
    next.done = done;
    const fence = done.then(() => {}, () => {});
    writes.set(personaDir, fence);
    void fence.then(() => { if (writes.get(personaDir) === fence) writes.delete(personaDir); });
  }
  const index = batch.thoughts.push(thought) - 1;
  return batch.done.then(errors => { if (errors[index] !== null) throw new Error(errors[index]); });
}

if (!isMainThread && workerData?.kind === 'surfcore.projection') {
  const {folder, personaDir, origin, thoughts} = workerData;
  const stores = [];
  try {
    const analysis = openAnalysisIndex(join(folder, 'memory-analysis.sqlite'));
    stores.push(analysis);
    const shared = openPersonaProjections(personaDir, {origin});
    stores.push(shared);
    const errors = thoughts.map(thought => {
      try {
        analysis.record(thought);
        shared.record(thought, thought.projectionProof);
        return null;
      } catch (error) { return String(error?.message ?? error); }
    });
    parentPort.postMessage(errors);
  } finally {
    for (const store of stores.reverse()) store.close();
  }
}
