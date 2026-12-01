/** 记忆模型配置：唯一写者、原子替换、备份；模型身份与索引空间绑定。 */
import fs from 'node:fs';
import path from 'node:path';
import { createStore } from '../../store/persist.js';

export function memoryModelError(code, message, hint, retryable = false) {
  return { ok: false, error: { code, message, hint, retryable } };
}

export function validateMemoryModel(raw = {}) {
  const id = String(raw.id ?? '').trim();
  const model = String(raw.model ?? '').trim();
  const modelSpace = String(raw.modelSpace ?? '').trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(id) || ['__proto__', 'constructor', 'prototype'].includes(id)) {
    return memoryModelError('memory.model.id', '模型编号无效', '使用字母、数字、点、下划线或短横线');
  }
  if (!model || model.length > 200 || !/^[a-z0-9][a-z0-9._:@/-]{0,79}$/i.test(modelSpace)) {
    return memoryModelError('memory.model.identity', '需要模型名称和独立索引标识', '填写 model 和 modelSpace；不同模型使用不同索引');
  }
  let url;
  try { url = new URL(raw.endpoint); } catch {
    return memoryModelError('memory.model.endpoint', '嵌入地址无效', '填写完整的 embeddings HTTP 地址');
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.hash || url.search || !['http:', 'https:'].includes(url.protocol)
    || (url.protocol === 'http:' && !local) || (raw.kind === 'local' && !local)) {
    return memoryModelError('memory.model.endpoint', '模型地址不符合要求', '本地模型用回环地址；远程服务用 HTTPS；密钥单独填写，不放 URL');
  }
  const dimensions = Number(raw.dimensions ?? raw.dim ?? 0);
  if (!Number.isInteger(dimensions) || dimensions < 0 || dimensions > 65536) {
    return memoryModelError('memory.model.dimensions', '维度必须是有效整数', '使用模型声明的维度，未知可填 0，由首次测试确定');
  }
  return { ok: true, value: {
    id, model, modelSpace, dimensions, endpoint: url.href,
    kind: raw.kind === 'local' ? 'local' : 'provider', name: String(raw.name || id).slice(0, 120),
    apiKey: String(raw.apiKey ?? ''), version: String(raw.version ?? ''),
    artifactDir: String(raw.artifactDir ?? ''), runtime: raw.runtime ?? null,
  } };
}

export function createMemoryModelConfig({ dir } = {}) {
  const store = createStore({ dir });
  function read() {
    const result = store.readJsonChecked('models');
    if (result.reason === 'missing') return { version: 1, models: {} };
    if (!result.ok || result.value?.version !== 1 || !result.value.models || Array.isArray(result.value.models)) {
      throw Object.assign(new Error('模型配置损坏或版本不支持'), { code: 'memory.models.corrupt' });
    }
    return result.value;
  }
  function change(update) {
    const lock = store.acquireLock();
    if (!lock.ok) return memoryModelError('memory.models.locked', '模型配置有其他写入者', '等待当前操作完成后重试', true);
    try {
      const cfg = read();
      const result = update(cfg);
      if (!result.ok) return result;
      store.writeJson('models', cfg);
      fs.chmodSync(path.join(dir, 'models.json'), 0o600);
      return result;
    } catch (error) {
      return memoryModelError(error.code === 'memory.models.corrupt' ? error.code : 'memory.models.save',
        '模型配置未保存', '检查模型配置备份、目录权限和磁盘空间后重试', true);
    } finally { store.releaseLock(); }
  }
  return { read, change };
}
