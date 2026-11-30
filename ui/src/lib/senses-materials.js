/** 仅准备用户明确选定的材料；不调用模型、不修改收藏或可见范围。 */
const senseMaterialId = value => typeof value === 'string' && /^m_[a-f0-9]{16}$/.test(value);
const materialFailure = (code, message, hint) => ({ ok: false, error: { code: 'senses.materials.' + code, message, hint, retryable: false } });
export function validateSenseMaterials(kind, items) {
  if (Array.isArray(items) && items.some(v => v?.type === 'video')) {
    const item = items[0], f = item?.file;
    if (kind !== 'vision' || items.length !== 1 || !f || !Number.isSafeInteger(f.size) || f.size < 1 || f.size > 20 * 1024 * 1024 || typeof f.arrayBuffer !== 'function'
      || !/\.(mp4|webm)$/i.test(f.name || '') || !Array.isArray(item.frames) || item.frames.length < 1 || item.frames.length > 4
      || !Number.isFinite(item.videoInfo?.durationMs) || item.videoInfo.durationMs <= 0 || item.videoInfo.durationMs > 120000
      || item.frames.some((frame, i) => !Number.isSafeInteger(frame.atMs) || frame.atMs < 0 || frame.atMs >= item.videoInfo.durationMs || i > 0 && frame.atMs <= item.frames[i - 1].atMs
        || frame.file?.type !== 'image/jpeg' || !Number.isSafeInteger(frame.file.size) || frame.file.size < 1 || frame.file.size > 4 * 1024 * 1024 || typeof frame.file.arrayBuffer !== 'function'))
      return materialFailure('video', '视频材料不完整或混入了其他图片', '一次选择一段视频；请清空材料后重新抽帧');
    return { ok: true };
  }
  const max = kind === 'vision' ? 4 : 1;
  if (!['vision', 'hearing'].includes(kind) || !Array.isArray(items) || !items.length || items.length > max)
    return materialFailure('count', '请选择' + (kind === 'vision' ? '1–4张图片' : '一段音频'), '移除多余材料后再提交');
  const ids = new Set();
  for (const item of items) {
    if (item?.type === 'picture') {
      if (kind !== 'vision' || !senseMaterialId(item.mediaId)) return materialFailure('picture', '收藏图片信息不完整', '刷新图储列表后重新选择');
      if (ids.has(item.mediaId)) return materialFailure('duplicate', '同一张图片被重复选择', '移除重复材料；一次识别只需提交一份原件');
      ids.add(item.mediaId);
    } else if (item?.type === 'file') {
      const f = item.file, bytes = (kind === 'vision' ? item.preparedFile ? 20 : 4 : 8) * 1024 * 1024;
      if (!f || !Number.isSafeInteger(f.size) || f.size < 1 || f.size > bytes || typeof f.arrayBuffer !== 'function')
        return materialFailure('file', '文件为空、无法读取或超过大小限制', kind === 'vision' ? '每张图片最大4MiB，请压缩后重新选择' : '音频最大8MiB/120秒，请截短后重新选择');
      if (!(kind === 'vision' ? /\.(png|jpe?g|webp|gif)$/i : item.preparedFile ? /\.(mp3|m4a|flac|wav|ogg|opus)$/i : /\.(wav|ogg|opus)$/i).test(f.name || ''))
        return materialFailure('format', '所选文件格式不支持', kind === 'vision' ? '选择PNG/JPEG/WebP/GIF图片' : '选择16位PCM WAV或Ogg Opus音频');
      if (item.preparedFile && (!Number.isSafeInteger(item.preparedFile.size) || item.preparedFile.size < 1
        || item.preparedFile.size > (kind === 'vision' ? 4 : 8) * 1024 * 1024 || typeof item.preparedFile.arrayBuffer !== 'function'
        || (kind === 'vision' ? item.preparedFile.size >= f.size : item.preparedFile.type !== 'audio/wav')))
        return materialFailure('copy', '识别副本无效或过大', kind === 'vision' ? '重新选择原图制作副本；副本须在4MiB内且比原图小' : '重新制作8MiB以内的WAV音频副本');
    } else return materialFailure('invalid', '识别材料无效', '移除材料后重新选择');
  }
  return { ok: true };
}
export function senseSelection(config) {
  const p = config?.[config.source];
  return p ? { source: config.source, protocol: p.protocol, endpoint: p.endpoint, model: p.model, managedModelId: p.managedModelId || '' } : null;
}
export async function prepareSenseMaterials({ kind, items, api, signal }) {
  const checked = validateSenseMaterials(kind, items); if (!checked.ok) return checked;
  if (items[0].type === 'video') return prepareVideoMaterials(items[0], api, signal);
  const cancelled = () => ({ ...materialFailure('cancelled', '材料准备已取消，尚未提交识别', '返回页面后重新选择材料'), aborted: true });
  const ids = [];
  for (const item of items) {
    if (signal?.aborted) return cancelled();
    let id = item.mediaId;
    if (item.type === 'file') {
      let bytes;
      const selectedFile = item.preparedFile || item.file;
      try { bytes = new Uint8Array(await selectedFile.arrayBuffer()); }
      catch { return signal?.aborted ? cancelled() : materialFailure('read', '文件读取失败，尚未提交识别', '检查源文件后重新选择'); }
      if (signal?.aborted) return cancelled();
      if (bytes.length !== selectedFile.size) return materialFailure('read', '文件内容与选择时不一致，尚未提交识别', '重新选择完整文件');
      const base64 = bytes => { let binary = ''; for (let at = 0; at < bytes.length; at += 16384) binary += String.fromCharCode(...bytes.subarray(at, at + 16384)); return btoa(binary); };
      const body = { kind, base64: base64(bytes) };
      if (item.preparedFile) {
        let original;
        try { original = new Uint8Array(await item.file.arrayBuffer()); }
        catch { return materialFailure('read', '原件读取失败，尚未提交识别', '重新选择原件制作副本'); }
        if (signal?.aborted) return cancelled();
        if (original.length !== item.file.size) return materialFailure('read', '原件内容变化，尚未提交识别', '重新选择原件制作副本');
        body.originalBase64 = base64(original);
      }
      let out;
      try { out = await api.media(body, signal); }
      catch { out = { ok: false, error: { code: 'senses.materials.unknown', message: '材料导入结果未确认，尚未提交识别', hint: '检查本机连接后重试；原件按内容去重', unknown: true, retryable: true } }; }
      if (signal?.aborted) return cancelled();
      if (!out?.ok) return out;
      id = out.data?.mediaId;
    }
    if (!senseMaterialId(id)) return materialFailure('response', '材料编号无效，尚未提交识别', '刷新后重新选择材料');
    if (ids.includes(id)) return materialFailure('duplicate', '两份材料实际是同一张图片，尚未提交识别', '移除重复的文件或收藏图片后重试；本机原件已去重保留');
    ids.push(id);
  }
  return { ok: true, data: { mediaIds: ids } };
}
async function prepareVideoMaterials(item, api, signal) {
  const cancelled = () => ({ ...materialFailure('cancelled', '材料准备已取消，尚未提交识别', '可以重新选择视频'), aborted: true });
  try {
    const encode = async file => {
      if (signal?.aborted) throw Error('abort');
      const bytes = new Uint8Array(await file.arrayBuffer()); if (signal?.aborted) throw Error('abort');
      if (bytes.length !== file.size) throw Error('size');
      let binary = ''; for (let at = 0; at < bytes.length; at += 16384) binary += String.fromCharCode(...bytes.subarray(at, at + 16384)); return btoa(binary);
    };
    const body = { kind: 'vision', videoBase64: await encode(item.file), frames: [] };
    for (const frame of item.frames) body.frames.push({ base64: await encode(frame.file), atMs: frame.atMs });
    if (signal?.aborted) return cancelled();
    let out;
    try { out = await api.media(body, signal); }
    catch { return signal?.aborted ? cancelled() : { ok: false, error: { code: 'senses.materials.unknown', message: '视频材料保存结果未确认，尚未提交识别', hint: '检查本机连接后重试，原件按内容去重', unknown: true, retryable: true } }; }
    if (signal?.aborted) return cancelled(); if (!out?.ok) return out;
    const d = out.data;
    if (!d || !senseMaterialId(d.sourceVideoId) || !Array.isArray(d.mediaIds) || !d.mediaIds.length || d.mediaIds.length > item.frames.length || d.mediaIds.some(id => !senseMaterialId(id))
      || new Set(d.mediaIds).size !== d.mediaIds.length || !Array.isArray(d.frames) || d.frames.length !== d.mediaIds.length
      || d.frames.some((t, i) => !item.frames.some(f => f.atMs === t) || i > 0 && t <= d.frames[i - 1]))
      return materialFailure('response', '视频与画面关联未确认，尚未提交识别', '刷新后重新选择视频');
    return { ok: true, data: { mediaIds: d.mediaIds, frames: d.frames, sourceVideoId: d.sourceVideoId } };
  } catch { return signal?.aborted ? cancelled() : materialFailure('read', '视频或画面读取失败，尚未提交识别', '重新选择完整视频'); }
}
