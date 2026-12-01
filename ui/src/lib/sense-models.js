import { localModelOperationValid, localModelSnapshotValid, createLocalModelTasks } from './local-models.js';
const sensePrefixes = kind => kind === 'vision' ? ['svi_', 'svop_'] : ['shi_', 'shop_'];
export function createSenseModelsApi(request) {
  const bad = () => ({ ok: false, error: { code: 'senses.models.ui.response', message: '模型操作结果尚未确认', hint: '刷新对应感官的模型与操作记录；不要重复启动', retryable: true, unknown: true } });
  const flatten = data => ({ busy: data.vision.busy || data.hearing.busy,
    items: ['vision','hearing'].flatMap(kind => data[kind].items.map(m => ({ ...m, senseKind: kind }))),
    operations: ['vision','hearing'].flatMap(kind => data[kind].operations.map(j => ({ ...j, senseKind: kind }))).sort((a,b) => b.createdAt-a.createdAt) });
  async function call(route, body, signal, validate, map = v => v) {
    try {
      const out = await request('/models' + route, { base: '/surfcore-api/senses', domain: 'senses', label: '感官模型', signal,
        ...(body === undefined ? {} : { method: 'POST', body, timeoutMs: 20000 }) });
      if (!out || typeof out.ok !== 'boolean' || (out.ok && !validate(out.data))) return bad();
      if (!out.ok && body !== undefined && (out.aborted || out.error?.unknown || out.status >= 500 || /^ui\.|^host\.request/.test(out.error?.code || ''))) return { ...out, error: bad().error };
      return out.ok ? { ...out, data: map(out.data) } : out;
    } catch { return bad(); }
  }
  return { status: signal => call('', undefined, signal, data => ['vision','hearing'].every(k => localModelSnapshotValid(data?.[k], ...sensePrefixes(k))), flatten),
    operation: (operation, body, signal) => call('/'+operation, body, signal, j => localModelOperationValid(j,...sensePrefixes(body.kind)), j => ({...j,senseKind:body.kind})),
    cancel: (operationId, signal) => { const kind = operationId.startsWith('svop_') ? 'vision' : 'hearing'; return call('/cancel', {kind,operationId}, signal, data => localModelSnapshotValid(data,...sensePrefixes(kind))); },
    use: (kind, modelId, signal) => call('/use', {kind,modelId}, signal, data => data?.[kind]?.source === 'local' && data[kind].local?.managedModelId === modelId && !('apiKey' in data[kind].local)),
  };
}
export const createSenseModelTasks = options => createLocalModelTasks({ ...options, domain: 'senses', slot: 'surfcore.senses.models.unconfirmed' });
