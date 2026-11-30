import { LOCAL_MODEL_LABELS, LOCAL_MODEL_OPERATION_LABELS, LOCAL_MODEL_STAGE_LABELS, localModelOperationValid, localModelSnapshotValid, createLocalModelTasks } from './local-models.js';
export const IMAGE_MODEL_LABELS = LOCAL_MODEL_LABELS;
export const IMAGE_MODEL_OPERATION_LABELS = LOCAL_MODEL_OPERATION_LABELS;
export const IMAGE_MODEL_STAGE_LABELS = LOCAL_MODEL_STAGE_LABELS;
export const imageModelOperationValid = j => localModelOperationValid(j);
export const imageModelSnapshotValid = data => localModelSnapshotValid(data);
export const createImageModelTasks = options => createLocalModelTasks(options);
export function createImageModelsApi(request) {
  const bad = () => ({ ok: false, error: { code: 'image.models.ui.response', message: '模型操作结果尚未确认', hint: '刷新模型与操作记录核对，不要重复导入或启动', retryable: true, unknown: true } });
  async function call(route, body, signal, validate) {
    try {
      const out = await request('/models' + route, { base: '/surfcore-api/image-generation', domain: 'image', label: '生图模型', signal,
        ...(body === undefined ? {} : { method: 'POST', body, timeoutMs: 20000 }) });
      if (!out || typeof out.ok !== 'boolean' || (out.ok && !validate(out.data))) return bad();
      if (!out.ok && body !== undefined && (out.aborted || out.error?.unknown || out.status >= 500 || /^ui\.|^host\.request/.test(out.error?.code || ''))) return { ...out, error: { ...out.error, ...bad().error } };
      return out;
    } catch { return bad(); }
  }
  return { status: signal => call('', undefined, signal, imageModelSnapshotValid),
    operation: (kind, body, signal) => call('/' + kind, body, signal, imageModelOperationValid),
    cancel: (operationId, signal) => call('/cancel', { operationId }, signal, imageModelSnapshotValid),
    use: (modelId, signal) => call('/use', { modelId }, signal, data => data?.source === 'local' && data.local?.managedModelId === modelId && !('apiKey' in data.local)),
  };
}
