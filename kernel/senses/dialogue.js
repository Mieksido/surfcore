/** 管理提问：复用已有感官结果与内核上下文，只回答文字，不授权其他动作。 */
import { createRecoverableSensesDialogue, normalizeDialogueRequest } from './dialogue-history.js';
import { failSense } from './errors.js';

export function createSensesDialogue({ dir, getKernel, getResults } = {}) {
  let flight = null, closing = false;
  const stopped = () => failSense('kernel.stopped', '内核记忆尚未运行', '返回内核页勾选启动记忆，再启动内核后刷新', true);
  const cancelled = () => ({ ...failSense('conversation.cancelled', '本次回答已停止等待，结果未知', '已有识别任务保留；服务商可能已计费，不会自动重新提问'), unknown: true });
  const core = {
    async ask(body = {}, { signal } = {}) {
      if (flight || closing) return failSense('conversation.busy', '已有一个识别结果提问正在处理', '等待当前回答结束，不要重复提交', true);
      if (signal?.aborted) return cancelled();
      const normalized = normalizeDialogueRequest(body); if (!normalized.ok) return normalized;
      const { jobIds, mediaIds, question, brainSelection: expectedSelection } = normalized.request;
      const k = getKernel?.(); if (!k || k.degraded) return stopped();
      // 身份和私聊范围由可信管理入口固定，不采用body中的viewer/from/channel。
      const viewer = { kind: 'private', channelId: 'private:local-owner', isOwner: true };
      let checked;
      try { checked = getResults({ jobIds: [...jobIds], mediaIds: [...mediaIds], viewer }); }
      catch { return failSense('conversation.unavailable', '暂时无法核对所选识别任务', '保留原任务，核对配置与原件后刷新'); }
      if (!checked?.ok) return checked ?? failSense('conversation.unavailable', '识别结果尚未接通', '核对内核接线后再试');
      const refs = [...new Map(checked.data.items.flatMap(item => item.mediaIds.map(id => [id, { id, kind: item.kind === 'vision' ? 'image' : 'audio' }]))).values()];
      const controller = new AbortController(), combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
      const current = { controller, work: null }; flight = current;
      current.work = (async () => {
        try {
          if (combined.aborted) return cancelled();
          const out = await k.respond({ from: { adapter: 'local@management', channel: viewer.channelId, kind: 'private', actor: 'local-owner' },
            to: { owner: true }, text: question.trim(), media: refs }, viewer, { senseJobIds: [...jobIds], signal: combined, replyOnly: true, expectedSelection });
          if (combined.aborted) return cancelled();
          if (out.errors?.length) return { ok: false, error: out.errors[0] };
          if (!out.wake) return failSense('conversation.not-answered', '本轮没有进入大脑回答', '等待片刻，核对内核运行状态后明确重新提交', true);
          const text = out.intents.filter(item => item.kind === 'say').map(item => item.text).filter(Boolean).join('\n\n');
          return { ok: true, data: { state: text ? 'answered' : 'silent', text, jobIds: checked.data.items.map(item => item.jobId),
            model: out.replyModel ?? null, perception: out.perception } };
        } catch {
          return combined.aborted ? cancelled() : failSense('conversation.unknown', '本次回答结果未确认', '检查大脑服务与原任务；服务商可能已计费，不会自动重新提问');
        } finally { if (flight === current) flight = null; }
      })();
      return await current.work;
    },
    async close() {
      closing = true;
      try { const current = flight; current?.controller.abort(); await current?.work; }
      finally { closing = false; }
    },
  };
  return createRecoverableSensesDialogue({ core, dir, getKernel, getResults });
}
