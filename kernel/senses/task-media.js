/** 可信管理入口取回任务的实际材料；不接路径、不写目录、不调用模型。 */
import { senseJobId, senseMediaId } from './schema.js';
import { sniffImageMime } from '../expression/vision.js';
import { inspectSenseAudio } from './audio.js';
import { inspectSenseAudioSource } from './audio-source.js';
import { failSense } from './errors.js';
import { inspectSenseVideo } from './video-source.js';

const unavailable = () => failSense('material.unavailable', '材料文件缺失、损坏或格式不支持', '任务文字仍保留；请核对独立媒体目录，或从完整备份恢复后刷新', true);
export function createSenseTaskMedia({ getKernel, findJob }) {
  function context(jobId) {
    if (!senseJobId(jobId)) return failSense('material.request', '任务编号无效', '从感官任务卡展开材料', false);
    const k = getKernel();
    if (!k) return failSense('kernel.stopped', '内核记忆尚未启动', '返回内核页，勾选启动记忆，再启动并回来刷新', true);
    const job = findJob(jobId);
    if (!job) return failSense('material.missing', '没有这条感官任务', '刷新当前任务或历史记录后重试', false);
    const rows = [];
    for (const [index, inputId] of job.input.mediaIds.entries()) {
      rows.push({ mediaId: inputId, inputId, role: 'input', position: index + 1, ...(job.input.frames.length ? { atMs: job.input.frames[index] } : {}) });
      for (const pair of k.media.copiesFor(inputId)) if (pair.copyId === inputId)
        rows.push({ mediaId: pair.sourceId, inputId, role: 'original', position: index + 1 });
    }
    if (job.input.sourceVideoId && job.kind === 'vision') {
      const relations = k.media.framesFor(job.input.sourceVideoId);
      if (!job.input.mediaIds.every((id, i) => relations.some(r => r.sourceId === job.input.sourceVideoId && r.frameId === id && r.atMs === job.input.frames[i])))
        return failSense('material.source', '任务画面与原视频的关系缺失', '保留任务和媒体目录，从完整备份核对恢复后刷新；不会猜测原视频', true);
      rows.push({ mediaId: job.input.sourceVideoId, inputId: job.input.mediaIds[0], role: 'video', position: 1 });
    }
    return { ok: true, k, job, rows };
  }
  function content(ctx, row) {
    const item = ctx.k.media.get(row.mediaId), kind = row.role === 'video' ? 'video' : ctx.job.kind === 'vision' ? 'image' : 'audio';
    if (!item || item.kind !== kind) return unavailable();
    const max = (kind === 'video' ? 20 : kind === 'audio' ? 8 : row.role === 'original' ? 20 : 4) * 1024 * 1024;
    const bytes = ctx.k.media.readBytes(row.mediaId, { maxBytes: max });
    const mime = bytes && (kind === 'video' ? inspectSenseVideo(bytes)?.mime : kind === 'image' ? sniffImageMime(bytes) : (row.role === 'original' ? inspectSenseAudioSource(bytes) : inspectSenseAudio(bytes))?.mime);
    if (!mime || mime === 'image/bmp') return unavailable();
    return { ok: true, bytes, mime };
  }
  const caught = () => failSense('material.catalog', '任务或媒体目录暂不可读', '保留目录，核对完整备份和内核状态后刷新；不会重新识别', true);
  return {
    list(body = {}) {
      try {
        const { jobId, offset = 0, limit = 8 } = body || {};
        if (!Number.isSafeInteger(Number(offset)) || Number(offset) < 0 || !Number.isSafeInteger(Number(limit)) || Number(limit) < 1 || Number(limit) > 20)
          return failSense('material.request', '材料分页参数无效', '从第一页刷新材料，每页最多20项', false);
        const ctx = context(jobId); if (!ctx.ok) return ctx;
        const items = ctx.rows.slice(Number(offset), Number(offset) + Number(limit)).map(row => {
          const out = content(ctx, row), item = ctx.k.media.get(row.mediaId);
          return { ...row, bytes: item?.bytes ?? null, mime: out.ok ? out.mime : null, available: out.ok, ...(out.ok ? {} : { error: out.error }) };
        });
        return { ok: true, data: { jobId, kind: ctx.job.kind, items, total: ctx.rows.length, offset: Number(offset), limit: Number(limit),
          nextOffset: Number(offset) + Number(limit) < ctx.rows.length ? Number(offset) + Number(limit) : null } };
      } catch { return caught(); }
    },
    read(body = {}) {
      try {
        const { jobId, inputId, mediaId } = body || {};
        if (!senseMediaId(inputId) || !senseMediaId(mediaId)) return failSense('material.request', '材料编号无效', '从任务材料列表选用，不接受文件路径', false);
        const ctx = context(jobId); if (!ctx.ok) return ctx;
        const row = ctx.rows.find(v => v.mediaId === mediaId && v.inputId === inputId);
        if (!row) return failSense('material.missing', '此材料不属于所选任务', '刷新该任务材料；不能使用其他任务或未关联的媒体编号', false);
        return content(ctx, row);
      } catch { return caught(); }
    },
  };
}
