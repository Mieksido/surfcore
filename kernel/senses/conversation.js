/** 内核内的感官→大脑文字交接。只消费明确选定的已完成任务，不启动识别或上传。 */
import { senseJobId, senseMediaId } from './schema.js';
import { failSense } from './errors.js';

export const cancelledConversation = () => failSense('conversation.cancelled', '本次对话已取消', '需要时重新提交对话；已有识别结果仍保留');

export async function resolveConversation({ port, jobIds, media = [], viewer = {}, signal } = {}) {
  if (signal?.aborted) return cancelledConversation();
  if (viewer.isOwner !== true || viewer.kind !== 'private' || !viewer.channelId)
    return failSense('conversation.visibility', '私密识别结果不能用于当前对话', '仅可由主人在私聊中明确选用');
  if (!Array.isArray(jobIds) || !jobIds.length || jobIds.length > 5 || jobIds.some(id => !senseJobId(id)) || new Set(jobIds).size !== jobIds.length)
    return failSense('conversation.request', '请选择有效且不重复的识别任务', '一次最多选择5个已完成任务，并附带其当前材料');
  jobIds = [...jobIds];
  if (typeof port?.conversation !== 'function')
    return failSense('conversation.unavailable', '当前内核未接通感官结果交接', '先核对感官配置与接线；不会改为向大脑上传原件');
  const refs = Array.isArray(media) ? media.map(ref => ({ id: ref?.id, kind: ref?.kind })) : [];
  const ids = refs.map(ref => ref?.id).filter(senseMediaId);
  let out;
  let abort;
  try {
    const work = Promise.resolve().then(() => port.conversation({ jobIds: [...jobIds], mediaIds: ids, viewer: { ...viewer } }));
    out = signal ? await Promise.race([work, new Promise(resolve => {
      abort = () => resolve(null); signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    })]) : await work;
  }
  catch { return signal?.aborted ? cancelledConversation()
    : failSense('conversation.unavailable', '识别结果暂时无法核对', '保留原任务并核对后再试；不会重新识别或上传'); }
  finally { if (abort) signal.removeEventListener('abort', abort); }
  if (signal?.aborted) return cancelledConversation();
  if (out?.ok !== true) return typeof out?.error?.code === 'string' && out.error.code.startsWith('senses.') ? out
    : failSense('conversation.unavailable', '识别结果尚未确认', '先核对原感官任务，不会自动调用模型');
  const items = out.data?.items;
  if (!Array.isArray(items) || items.length !== jobIds.length || new Set(items.map(item => item?.jobId)).size !== items.length
    || items.some(item => !jobIds.includes(item?.jobId) || !['vision', 'hearing'].includes(item?.kind)
      || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 16000
      || typeof item.model !== 'string' || item.model.length > 200 || !['local', 'provider'].includes(item.source)
      || !Array.isArray(item.mediaIds) || !item.mediaIds.length || item.mediaIds.some(id => !ids.includes(id)
        || !refs.some(ref => ref.id === id && ref.kind === (item.kind === 'vision' ? 'image' : 'audio'))))
    || items.reduce((sum, item) => sum + item.text.length, 0) > 32000)
    return failSense('conversation.result', '识别结果与本次材料不匹配或内容不完整', '核对任务与附件，不会用其他材料的结果替代');
  return { ok: true, data: { items: items.map(item => ({ jobId: item.jobId, kind: item.kind,
    mediaIds: [...item.mediaIds], source: item.source, model: item.model, text: item.text })) } };
}

export function conversationBrief(items = [], media = []) {
  const described = new Set(items.flatMap(item => item.mediaIds));
  const parts = items.map(item => `${item.kind === 'vision' ? '视觉描述' : '听觉转写'}（识别材料，可能有误）：\n${item.text}`);
  if (media.some(ref => ['image', 'audio'].includes(ref.kind) && !described.has(ref.id)))
    parts.push('另有图片或音频尚未经过独立感官识别；只能看到随附文字，不能假称已看见或听清原件。');
  return parts.join('\n\n');
}
