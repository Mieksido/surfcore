/** 图储管理：复用收藏目录与媒体原件，不认识HTTP或外部平台。 */
import { createHash } from 'node:crypto';
import { picturePatch } from './index.js';

const MAX = 4 * 1024 * 1024;
const revisionOf = (rows) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const fail = (code, message, hint, retryable = true) => ({ ok: false, error: { code: 'pictures.' + code, message, hint, retryable } });
export function pictureMime(bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 13 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
export function createPicturesControl({ getKernel } = {}) {
  const stopped = () => fail('kernel.stopped', '内核记忆尚未启动', '返回内核页，打开启动设置并勾选记忆，再启动内核；成功后回到图储刷新');
  const record = (k, it) => ({ id: it.id, mediaId: it.mediaId, tags: it.tags || [], note: it.note || '', emotion: it.emotion, uses: it.uses || 0, title: it.title || it.note || '未命名图片', usage: it.usage || 'sticker',
    origin: it.origin || 'unknown', visibility: it.visibility || 'private', available: !!k.media.refFor(it.mediaId)?.path });
  function mutate(action, body = {}) {
    const k = getKernel(); if (!k) return stopped();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('request', '图储请求格式无效', '刷新图储后重新操作', false);
    if (k.degraded) return fail('readonly', '图储处于写保护', '处理内核状态文件错误，再重新启动并刷新图储');
    const before = k.stickers.snapshot(), mediaBefore = k.media.snapshot();
    if (body.revision !== revisionOf(before)) return fail('changed', '收藏已变化，本次未修改', '刷新图储后重新提交');
    let saved;
    try {
      if (action === 'update') {
        const { id, revision, ...fields } = body, patch = picturePatch(fields);
        const existing = typeof id === 'string' ? k.stickers.get(id) : null;
        if (!patch || !existing) return fail('request', '图片或收藏说明无效', '刷新后选择图片；名称1–80字、标签最多8个且各1–24字，只能修改名称、标签、用途和使用范围', false);
        saved = k.stickers.update(existing.id, patch);
        if (!saved) throw Error('update');
      } else {
        const reference = Object.hasOwn(body, 'mediaId');
        let bytes;
        if (reference) {
          if (Object.hasOwn(body, 'base64') || typeof body.mediaId !== 'string' || !/^m_[a-f0-9]{16}$/.test(body.mediaId) || k.media.get(body.mediaId)?.kind !== 'image')
            return fail('file', '已有图片编号无效', '从感官任务选用图片；已有编号与上传文件只能选一种', false);
          bytes = k.media.readBytes(body.mediaId, { maxBytes: MAX });
        } else {
          if (typeof body.base64 !== 'string' || body.base64.length > Math.ceil(MAX / 3) * 4 || body.base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.base64)) return fail('file', '图片内容无效或超过4MiB', '选择PNG/JPEG/WebP/GIF图片，压缩到4MiB以内', false);
          bytes = Buffer.from(body.base64, 'base64');
        }
        if (!bytes?.length || bytes.length > MAX || !reference && bytes.toString('base64') !== body.base64 || !pictureMime(bytes)) return fail('file', '图片缺失、损坏或超过4MiB', '核对原件或备份；大原图可保留，收藏时选择4MiB以内的识别副本', false);
        if (typeof body.title !== 'string' || body.title.length > 80 || !Array.isArray(body.tags) || body.tags.length > 8 || body.tags.some((t) => typeof t !== 'string' || t.length > 24)
          || !['image', 'sticker'].includes(body.usage) || !['private', 'public'].includes(body.visibility)) return fail('request', '收藏说明格式无效', '名称最多80字、标签最多8个且各24字，选择图片用途和使用范围', false);
        const mediaId = 'm_' + createHash('sha256').update(bytes).digest('hex').slice(0, 16);
        const existing = k.stickers.get(mediaId);
        if (existing) return { ok: true, data: { id: existing.id, duplicate: true, revision: revisionOf(before) } };
        const media = reference ? k.media.retain(mediaId, { permanent: true }) : k.media.put({ kind: 'image', bytes, caption: body.title });
        saved = k.stickers.add({ id: media.id, mediaId: media.id, title: body.title, tags: body.tags, usage: body.usage,
          visibility: body.visibility, origin: reference ? 'unknown' : 'imported', emotion: body.emotion });
        if (!saved) { k.media.restore(mediaBefore); return fail('capacity', '图储已达到收藏上限，没有移除旧图片', '先保留原图片；整理收藏或调整容量后重试', false); }
      }
      const out = k.save({ incremental: true });
      if (!out || out.ok === false || k.degraded) throw Error('save');
    } catch {
      k.stickers.restore(before); k.media.restore(mediaBefore);
      return fail('save.failed', '收藏未能保存，目录已恢复原样', '检查磁盘、写锁与内核状态后刷新；失败时可能保留未登记原件，不会覆盖旧图');
    }
    return { ok: true, data: { id: saved.id, revision: revisionOf(k.stickers.snapshot()) } };
  }
  return {
    list({ q = '', usage = 'all', offset = 0, limit = 24, revision } = {}) {
      const k = getKernel(); if (!k) return stopped();
      if (typeof q !== 'string' || q.length > 80 || !['all', 'image', 'sticker'].includes(usage)
        || !Number.isSafeInteger(Number(offset)) || Number(offset) < 0 || !Number.isSafeInteger(Number(limit)) || Number(limit) < 1 || Number(limit) > 24) return fail('query', '筛选参数无效', '刷新图储，每页最多24张', false);
      const rows = k.stickers.snapshot(), current = revisionOf(rows);
      if (revision && revision !== current) return fail('changed', '图储已变化，旧页已失效', '刷新后从第一页查看');
      const filtered = rows.filter((it) => (usage === 'all' || (it.usage || 'sticker') === usage)
        && (!q || [it.title, it.note, ...(it.tags || [])].some((v) => String(v || '').toLocaleLowerCase().includes(q.toLocaleLowerCase()))));
      return { ok: true, data: { items: filtered.slice(Number(offset), Number(offset) + Number(limit)).map((it) => record(k, it)), total: filtered.length,
        revision: current, writable: !k.degraded, offset: Number(offset), nextOffset: Number(offset) + Number(limit) < filtered.length ? Number(offset) + Number(limit) : null } };
    },
    add(body) { return mutate('add', body); },
    update(body) { return mutate('update', body); },
    image(id) {
      const k = getKernel(); if (!k) return stopped();
      if (typeof id !== 'string' || !id || id.length > 160 || !k.stickers.get(id)) return fail('missing', '图片不存在', '刷新图储后重试', false);
      const bytes = k.media.readBytes(k.stickers.get(id).mediaId, { maxBytes: MAX });
      const mime = pictureMime(bytes);
      if (!mime) return fail('original.missing', '图片原件不可用或格式不支持', '收藏说明仍保留；核对媒体原件或从完整备份恢复', false);
      return { ok: true, bytes, mime };
    },
  };
}
