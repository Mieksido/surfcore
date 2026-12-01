/** 兼容 chat/completions 的模型端口：连接与正文统一超时；不自动重试。 */
import { normalizeCompletion } from './model-port.js';
import { normalizeUsage, totalTokensOf } from '../support/ledger.js';
import { modelFailure, modelJson, modelRequest } from './request.js';

export function createHttpModelPort({ endpoint, apiKey = '', model, fetchImpl = globalThis.fetch,
  timeoutMs = 30000, temperature = 0.8, maxOutputTokens = 1024 } = {}) {
  if (!endpoint || !model) throw new Error('模型端口需要完整 endpoint 和 model');
  const url = String(endpoint).replace(/\/+$/, '');
  return { name: 'http', async complete({ messages = [], tools = [], signal } = {}) {
    if (typeof fetchImpl !== 'function') return modelFailure('model.no-fetch', '没有可用的网络接口', '检查运行环境');
    try {
      return await modelRequest(async (signal) => {
        const body = { model, messages, temperature, max_tokens: maxOutputTokens, stream: false };
        if (Array.isArray(tools) && tools.length) body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
        const res = await fetchImpl(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json',
          ...(apiKey ? { authorization: 'Bearer ' + apiKey } : {}) }, body: JSON.stringify(body), signal });
        // 不读取错误正文：服务端可能回显授权头或整段提示词。
        if (!res.ok) {
          void res.body?.cancel?.().catch(() => {});
          const unauthorized = res.status === 401 || res.status === 403;
          return { ...modelFailure(unauthorized ? 'model.unauthorized' : 'model.http',
            unauthorized ? '模型授权失败' : '模型服务返回 HTTP ' + res.status,
            unauthorized ? '检查密钥和模型权限' : '检查服务状态后重试；服务商可能已经计费', !unauthorized && (res.status === 429 || res.status >= 500)), model,
            status: res.status };
        }
        const payload = await modelJson(res);
        const usage = normalizeUsage(payload?.usage);
        const reported = typeof payload?.model === 'string' && payload.model.trim() && payload.model.length <= 200
          && !/[\r\n\0]/.test(payload.model) ? payload.model.trim() : null;
        const facts = { model: reported ?? model, ...(totalTokensOf(usage) ? { usage } : {}) };
        if (!Array.isArray(payload?.choices) || payload.choices.length !== 1) return { ...modelFailure('model.response.invalid',
          '模型没有返回唯一完整的回复', '确认地址支持非流式 chat/completions；不会采用不完整回复或执行工具'), ...facts };
        const finish = payload?.choices?.[0]?.finish_reason;
        if (finish == null || finish === '') return { ...modelFailure('model.incomplete', '模型没有返回结束标记，结果未确认',
          '核对兼容API的完整响应；不会执行半段输出中的工具调用，也不会自动重发', true), ...facts };
        if (!['stop', 'tool_calls'].includes(finish)) return { ...modelFailure('model.truncated', '模型输出未正常完成', '调整输出长度或检查内容限制；未执行工具调用', true), ...facts };
        const choice = payload?.choices?.[0]?.message;
        if (!choice || typeof choice !== 'object' || Array.isArray(choice) || choice.content != null && typeof choice.content !== 'string') return { ...modelFailure('model.response.invalid', '模型响应格式不符合约定', '确认地址支持 chat/completions'), ...facts };
        let toolCalls;
        try {
          toolCalls = (choice.tool_calls ?? []).map((c) => {
            if (typeof c?.function?.name !== 'string' || !c.function.name.trim()) throw new Error('缺少工具名');
            return { name: c.function.name, args: parseArgs(c.function.arguments) };
          });
          if ((finish === 'tool_calls') !== Boolean(toolCalls.length)) throw new Error('工具结束标记不匹配');
        } catch { return { ...modelFailure('model.tool.invalid', '模型返回的工具参数无效', '重新发起；没有执行不完整的工具调用', true), ...facts }; }
        const out = normalizeCompletion({ text: choice.content ?? '', toolCalls });
        if (!out.text && !out.toolCalls.length) return { ...modelFailure('model.empty', '模型返回空内容', '重试一次；持续为空则检查模型配置', true), ...facts };
        return { ...out, ...facts };
      }, { signal, timeoutMs });
    } catch (error) {
      if (signal?.aborted) return modelFailure('model.cancelled', '模型请求已取消，结果未知', '需要时重新发起；不会自动重试');
      if (error?.code === 'model.response.large') return modelFailure(error.code, '模型响应过大', '减少输出长度后重试');
      if (error?.code === 'model.timeout' || /timeout|abort/i.test(String(error?.message))) return modelFailure('model.timeout', '模型请求超时，结果未知', '可重新发起；服务商可能已经计费', true);
      if (error instanceof SyntaxError) return modelFailure('model.response.invalid', '模型响应不是有效 JSON', '确认地址支持 chat/completions');
      return modelFailure('model.network', '无法完成模型请求', '检查模型地址、网络和服务状态', true);
    }
  } };
}

function parseArgs(raw) {
  const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('工具参数需要对象');
  return value;
}
