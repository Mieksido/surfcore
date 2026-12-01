/** 宿主装配壳：把 DSH 原生模型流翻译成 complete()，不访问登录文件或会话接口。 */
import { createDshModelCatalog } from './dsh-model-catalog.mjs';
import { randomUUID } from 'node:crypto';
import { normalizeUsage, totalTokensOf } from '../kernel/support/ledger.js';
import { modelFailure } from '../kernel/expression/request.js';

const failure = (code) => {
  if (/AUTH|CREDENTIAL/.test(code)) return modelFailure('model.unauthorized', '宿主模型授权不可用', '检查 DSH 的账号、密钥和模型权限');
  if (/QUOTA/.test(code)) return modelFailure('model.quota', '宿主模型额度不足', '检查 DSH 的额度或显式选择其他模型');
  if (/RATE_LIMIT/.test(code)) return modelFailure('model.rate-limit', '宿主模型请求过于频繁', '稍后重试；不会自动重复调用', true);
  if (/ABORTED/.test(code)) return modelFailure('model.cancelled', '模型请求已取消，结果未知', '需要时重新发起；服务商可能已经计费');
  return modelFailure('model.host.failed', '宿主模型调用未完成', '检查 DSH 模型设置后重试', true);
};

function messagesOf(messages, route) {
  return messages.map((m) => {
    const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [];
    // 宿主图片是附件引用，不能把兼容 API 的 image_url 冒充宿主附件。
    if (!Array.isArray(parts) || parts.some((p) => p.type !== 'text')) throw Object.assign(new Error('消息类型尚未接入'), { code: 'UNSUPPORTED_INPUT' });
    const content = parts.map((p) => ({ type: 'text', text: String(p.text ?? '') }));
    if (m.role === 'user') return { role: 'user', content };
    const id = randomUUID();
    if (m.role === 'system') return { id, role: 'system', source: { kind: 'system-prompt' }, content };
    if (m.role === 'assistant') return { id, role: 'assistant', source: { kind: 'model', provider: route.provider, model: route.model },
      content: [...content, ...(m.tool_calls ?? []).map((c) => ({ type: 'tool-call', id: c.id, name: c.function.name, arguments: c.function.arguments }))] };
    if (m.role === 'tool') return { id, role: 'tool', source: { kind: 'tool', callId: m.tool_call_id }, toolCallId: m.tool_call_id, content, isError: false };
    throw Object.assign(new Error('消息角色尚未接入'), { code: 'UNSUPPORTED_INPUT' });
  });
}

function freezeJson(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

export function createDshModelPort({ getService, resolve } = {}) {
  const catalog = createDshModelCatalog(getService, resolve);
  const unavailable = () => modelFailure('brain.host.unavailable', '当前选择不在可确认的宿主远程模型清单内', '请刷新 DSH 模型清单并选择可用模型');
  function selection(cfg = {}) {
    const route = cfg.provider && cfg.model ? cfg
      : getService('agentDefaultModel')?.currentSelection?.();
    // 只取本次调用的值，不能跨await保留宿主可变的全局选择对象。
    return route ? { provider: route.provider, model: route.model } : route;
  }
  return {
    currentSelection: selection,
    list: catalog.list,
    async status(cfg) {
      const route = selection(cfg);
      const registered = Boolean((await catalog.check(route))?.llm?.prepareCall);
      return { available: registered, provider: route?.provider ?? null, model: route?.model ?? null,
        followsHost: !cfg?.provider, verified: false,
        ...(!registered ? unavailable() : {}) };
    },
    async complete({ messages = [], tools = [], selection: cfg = {}, signal, verifyPreparedSelection, assertModelAccess } = {}) {
      const route = selection(cfg);
      if (signal?.aborted) return failure('ABORTED');
      const checked = await catalog.check(route,signal);
      if (signal?.aborted) return failure('ABORTED');
      if (!checked?.llm?.prepareCall) return unavailable();
      const {llm} = checked;
      let usage;
      try {
        signal?.throwIfAborted();
        const requestMessages = messagesOf(messages, route);
        const prepared = await llm.prepareCall({ ...route, maxTokens: cfg.maxOutputTokens ?? 2048, temperature: cfg.temperature ?? 0.8 }, signal);
        // 准备步骤可能不响应取消；停止或超时后不能因迟到准备而新开模型流。
        signal?.throwIfAborted();
        if (prepared.config?.provider !== route.provider || prepared.config?.model !== route.model || !await catalog.current(route, checked, signal)) return unavailable();
        signal?.throwIfAborted();
        const options = Object.freeze({ ...prepared.config, messages: freezeJson(requestMessages), tools: freezeJson(structuredClone(tools)), signal });
        const parts = new Map();
        let size = 0, finish = null;
        // This is the last synchronous boundary before private messages reach the model stream.
        if (verifyPreparedSelection !== undefined) {
          let current = false;
          try { current = verifyPreparedSelection() === true; } catch { /* grant unavailable */ }
          if (!current) return modelFailure('model.route.changed', '已授权的模型选择发生变化', '核对当前模型选择后重新发起');
        }
        if (assertModelAccess !== undefined) {
          try {
            const result = assertModelAccess();
            if (result !== undefined && result !== true) throw Error('access not confirmed');
          } catch { return modelFailure('model.access.changed', '本次资料的模型授权发生变化', '核对当前授权后重新发起'); }
        }
        signal?.throwIfAborted();
        for await (const chunk of prepared.stream(options)) {
          signal?.throwIfAborted();
          size += Buffer.byteLength(JSON.stringify(chunk));
          if (size > 4 * 1024 * 1024 || parts.size > 512) return modelFailure('model.response.large', '模型返回超过限制', '减少输出长度后重试');
          if (chunk.type === 'finish') { finish = chunk.reason; break; }
          if (chunk.type === 'usage') { usage = normalizeUsage(chunk.usage); continue; }
          if (!Number.isInteger(chunk.index) || chunk.index < 0) continue;
          const part = parts.get(chunk.index) ?? { type: chunk.blockType, text: '', arguments: '' };
          if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') { part.type ??= chunk.type === 'text-delta' ? 'text' : 'reasoning'; part.text += chunk.text; }
          if (chunk.type === 'tool-call-delta') { part.type = 'tool-call'; part.id = chunk.id; if (chunk.name) part.name = chunk.name; part.arguments += chunk.argumentsDelta; }
          if (chunk.type === 'block-end') Object.assign(part, chunk.block);
          parts.set(chunk.index, part);
        }
        const attribution = { model: route.model, provider: route.provider, ...(totalTokensOf(usage) ? { usage } : {}) };
        if (!finish) return { ...modelFailure('model.incomplete', '模型连接提前结束，结果未知', '重新发起；不会把半段输出作为完成结果', true), ...attribution };
        if (['error', 'aborted'].includes(finish.kind)) return { ...failure(finish.failure?.code ?? (finish.kind === 'aborted' ? 'ABORTED' : 'UNKNOWN')), ...attribution };
        if (finish.kind === 'max-tokens') return { ...modelFailure('model.truncated', '模型输出达到长度上限', '提高输出上限或缩短问题；未执行截断的工具调用', true), ...attribution };
        if (!['stop', 'tool-calls'].includes(finish.kind)) return { ...modelFailure('model.finish.unknown', '模型结束状态无法确认', '检查模型服务；不会执行状态未知的工具调用'), ...attribution };
        const ordered = [...parts].sort(([a], [b]) => a - b).map(([, part]) => part);
        const text = ordered.filter((p) => p.type === 'text').map((p) => p.text).join('');
        let toolCalls;
        try {
          toolCalls = ordered.filter((p) => p.type === 'tool-call').map((p) => {
            const args = JSON.parse(p.arguments);
            if (!p.name || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('工具参数无效');
            return { name: p.name, args };
          });
          if ((finish.kind === 'tool-calls') !== Boolean(toolCalls.length)) throw new Error('工具结束标记不匹配');
        } catch { return { ...modelFailure('model.tool.invalid', '宿主模型返回的工具参数无效', '重新发起；没有执行不完整的工具调用', true), ...attribution }; }
        if (!text.trim() && !toolCalls.length) return { ...modelFailure('model.empty', '模型没有返回有效内容', '检查模型设置后重试', true), ...attribution };
        return { text, toolCalls, ...attribution };
      } catch (error) {
        const facts = { model: route.model, provider: route.provider, ...(totalTokensOf(usage) ? { usage } : {}) };
        if (signal?.aborted) return { ...failure('ABORTED'), ...facts };
        if (error?.code === 'UNSUPPORTED_INPUT') return modelFailure('model.input.unsupported', '宿主模型的此类输入尚未接入', '目前大脑宿主接线支持文字；视觉请使用独立的视觉模型');
        return { ...failure(error?.code ?? 'UNKNOWN'), ...facts };
      }
    },
  };
}
