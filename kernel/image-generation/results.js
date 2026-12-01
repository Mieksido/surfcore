/** 结果暂存与图储提交；图储失败保留结果，不重做推理。原件最终归记忆。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { plainDirectory } from '../store/snapshot-files.js';
import { pictureMime } from '../sticker/control.js';
import { jobIdValid } from './schema.js';

const invalid = () => Object.assign(Error('image-result'), { code: 'image.result.invalid' });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function decodeImageBase64(value) {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(4 * 1024 * 1024 / 3) * 4
    || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw invalid();
  const bytes = Buffer.from(value, 'base64'); if (bytes.toString('base64') !== value) throw invalid(); return bytes;
}
export function imageResultInfo(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 4 * 1024 * 1024 || !pictureMime(bytes)) throw invalid();
  let width = null, height = null;
  const mime = pictureMime(bytes);
  if (mime === 'image/png') {
    if (bytes.length < 33 || bytes.toString('ascii', 12, 16) !== 'IHDR') throw invalid();
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
  } else if (mime === 'image/gif') { if (bytes.length < 10) throw invalid(); width = bytes.readUInt16LE(6); height = bytes.readUInt16LE(8); }
  // JPEG/WebP这里只验证签名；不是完整解码器，不能伪造已核对尺寸。
  if ((width !== null && (!width || !height || width > 8192 || height > 8192 || width * height > 32 * 1024 ** 2))) throw invalid();
  return { sha256: digest(bytes), bytes: bytes.length, mime, width, height };
}
export function createImageResults({ dir, getKernel }) {
  const root = path.join(dir, 'results');
  function fileFor(job) {
    if (!jobIdValid(job.jobId)) throw invalid();
    return path.join(root, job.jobId + '.img');
  }
  return {
    inspect(job) {
      const file = fileFor(job);
      if (!fs.existsSync(file)) return null;
      plainDirectory(root); const st = fs.lstatSync(file);
      if (!st.isFile() || st.isSymbolicLink() || st.size > 4 * 1024 ** 2) throw invalid();
      const info = imageResultInfo(fs.readFileSync(file));
      if (job.result && (info.sha256 !== job.result.sha256 || info.bytes !== job.result.bytes)) throw invalid();
      return info;
    },
    stage(job, bytes) {
      const info = imageResultInfo(bytes);
      fs.mkdirSync(root, { recursive: true }); plainDirectory(root);
      const file = fileFor(job);
      if (fs.existsSync(file)) {
        const st = fs.lstatSync(file);
        if (!st.isFile() || st.isSymbolicLink() || st.size !== info.bytes || digest(fs.readFileSync(file)) !== info.sha256) throw invalid();
      } else {
        const tmp = file + '.' + randomUUID() + '.tmp';
        fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
        try { fs.linkSync(tmp, file); } finally { fs.unlinkSync(tmp); }
      }
      return info;
    },
    read(job) {
      if (!job.result) return null;
      plainDirectory(root); const file = fileFor(job), st = fs.lstatSync(file);
      if (!st.isFile() || st.isSymbolicLink() || st.size !== job.result.bytes || st.size > 4 * 1024 * 1024) throw invalid();
      const bytes = fs.readFileSync(file); if (digest(bytes) !== job.result.sha256) throw invalid(); return bytes;
    },
    collect(job) {
      const k = getKernel(); if (!k || k.degraded) throw Object.assign(Error('kernel-not-writable'), { code: 'image.kernel.stopped' });
      const bytes = this.read(job); if (!bytes) throw invalid();
      const mediaId = 'm_' + job.result.sha256.slice(0, 16), existing = k.stickers.get(mediaId);
      if (existing) {
        const saved = k.media.readBytes(mediaId, { maxBytes: 4 * 1024 ** 2 });
        if (!saved || digest(saved) !== job.result.sha256) throw invalid();
        return { mediaId, pictureId: existing.id, duplicate: true };
      }
      const mediaBefore = k.media.snapshot(), bookBefore = k.stickers.snapshot();
      try {
        const media = k.media.put({ kind: 'image', bytes, caption: job.request.title });
        if (media.keepUntil) k.media.retain(media.id, { permanent: true });
        const picture = k.stickers.add({ id: media.id, mediaId: media.id, origin: 'generated', title: job.request.title,
          tags: job.request.tags, usage: job.request.usage, visibility: 'private',
          generation: { jobId: job.jobId, source: job.source, model: job.model, actualModel: job.actualModel ?? null } });
        if (!picture) throw Object.assign(Error('capacity'), { code: 'image.pictures.full' });
        const saved = k.save({ incremental: true }); if (!saved || saved.ok === false || k.degraded) throw Error('save');
        return { mediaId: media.id, pictureId: picture.id, duplicate: false };
      } catch (error) {
        k.media.restore(mediaBefore); k.stickers.restore(bookBefore);
        throw Object.assign(Error('image-save'), { code: error.code === 'image.pictures.full' ? error.code : 'image.save.failed' });
      }
    },
  };
}
