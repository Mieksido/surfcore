/** 一次校验并保存原视频及画面，沿用媒体目录的原子状态提交。 */
import { createHash } from 'node:crypto';
import { inspectSenseVideo } from './video-source.js';
import { inspectImageShape } from '../memory/image-shape.js';
import { failSense } from './errors.js';
const invalid = () => failSense('media.video.invalid', '视频或抽取画面不符合要求，尚未保存或识别', '选择有完整时长信息的MP4/WebM，最多20MiB/120秒；重新抽取1–4张JPEG/PNG画面，最长边2048、每张最多4MiB');
function decode(value, max) {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(max / 3) * 4 || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw Error('base64');
  const bytes = Buffer.from(value, 'base64'); if (bytes.length > max || bytes.toString('base64') !== value) throw Error('base64'); return bytes;
}
export function importSenseVideo(k, body) {
  let source, info, frames;
  try {
    if (body.kind !== 'vision' || body.base64 !== undefined || body.originalBase64 !== undefined || !Array.isArray(body.frames) || body.frames.length < 1 || body.frames.length > 4) return invalid();
    source = decode(body.videoBase64, 20 * 1024 * 1024); info = inspectSenseVideo(source); if (!info) return invalid();
    let previous = -1;
    frames = body.frames.map(v => {
      if (!v || !Number.isSafeInteger(v.atMs) || v.atMs <= previous || v.atMs >= info.durationMs) throw Error('time'); previous = v.atMs;
      const bytes = decode(v.base64, 4 * 1024 * 1024), shape = inspectImageShape(bytes);
      if (!shape || !['image/jpeg', 'image/png'].includes(shape.mime) || shape.animated || Math.max(shape.width, shape.height) > 2048) throw Error('image');
      return { bytes, atMs: v.atMs };
    });
  } catch { return invalid(); }
  const id = bytes => 'm_' + createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const sourceVideoId = id(source), unique = new Map();
  for (const f of frames) { const mediaId = id(f.bytes); if (!unique.has(mediaId)) unique.set(mediaId, { ...f, mediaId }); }
  const before = k.media.snapshot();
  try {
    const put = (mediaId, kind, bytes) => {
      const old = k.media.get(mediaId); if (old && old.kind !== kind) throw Error('kind');
      if (!old || !k.media.readBytes(mediaId, { maxBytes: bytes.length })) k.media.put({ kind, bytes });
    };
    put(sourceVideoId, 'video', source);
    for (const f of unique.values()) { put(f.mediaId, 'image', f.bytes); k.media.linkFrame(sourceVideoId, f.mediaId, f.atMs); }
    const saved = k.save({ incremental: true }); if (!saved || saved.ok === false || k.degraded) throw Error('save');
    return { ok: true, data: { sourceVideoId, mediaIds: [...unique.keys()], frames: [...unique.values()].map(v => v.atMs), durationMs: info.durationMs } };
  } catch { k.media.restore(before); return failSense('media.save.failed', '视频和画面目录未能确认保存', '检查磁盘、写锁和完整备份后重新导入；原文件保留，尚未提交识别', true); }
}
export function verifySenseVideo(k, input) {
  if (!input.sourceVideoId) return true;
  const source = k.media.get(input.sourceVideoId);
  if (source?.kind !== 'video' || !inspectSenseVideo(k.media.readBytes(source.id, { maxBytes: 20 * 1024 * 1024 }))) return false;
  const relations = k.media.framesFor(source.id);
  return input.mediaIds.every((frameId, i) => relations.some(r => r.sourceId === source.id && r.frameId === frameId && r.atMs === input.frames[i]));
}
