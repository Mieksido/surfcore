/** 扩展材料导入现有内核媒体库；成功保存原件/目录后，才允许事实接收确认。 */
import { createHash } from 'node:crypto';
import { butlerCanonical } from '../kernel/butler/manifest.js';
import { sniffImageMime } from '../kernel/expression/vision.js';
import { inspectSenseAudio } from '../kernel/senses/audio.js';
import { createExtensionEventReceiver } from './extension-events.mjs';

const failure = (code, message) => ({ ok: false, status: 'unconfirmed', error: {
  code: 'extension.media.' + code, message, hint: '保留原消息和原件；恢复内核记忆及磁盘后重传同一事实，不重做平台动作', retryable: true,
} });
const copy = value => JSON.parse(butlerCanonical(value));
function fields(value) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Object.getOwnPropertySymbols(value).length) throw Error('object');
  const out = Object.create(null);
  for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!('value' in d) || ['__proto__', 'prototype', 'constructor'].includes(key)) throw Error('descriptor');
    if (d.enumerable) out[key] = d.value;
  }
  return out;
}
function normalize(input) {
  const raw = fields(input), list = raw.media ?? []; delete raw.media;
  const event = copy(raw), originals = [];
  if (!Array.isArray(list) || list.length > 4 || Object.keys(list).length !== list.length) throw Error('media');
  event.media = Array.from({ length: list.length }, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(list, String(i)); if (!d || !('value' in d)) throw Error('descriptor');
    const item = fields(d.value), bytes = item.bytes; delete item.bytes;
    const meta = copy(item);
    if (bytes === undefined) return meta;
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > 2 * 1024 * 1024
      || Object.hasOwn(meta, 'url') || Object.hasOwn(meta, 'path')) throw Error('bytes');
    const fixed = Buffer.from(bytes), sha256 = createHash('sha256').update(fixed).digest('hex'), id = 'm_' + sha256.slice(0, 16);
    const mime = meta.kind === 'image' ? sniffImageMime(fixed) : meta.kind === 'audio' ? inspectSenseAudio(fixed)?.mime : null;
    if (!mime || meta.mime && meta.mime !== mime || meta.id && meta.id !== id
      || meta.bytesLength !== undefined && meta.bytesLength !== fixed.length) throw Error('metadata');
    originals.push({ id, sha256, kind: meta.kind, bytes: fixed });
    return { ...meta, id, sha256, mime, bytesLength: fixed.length };
  });
  return { event, originals };
}

export function createExtensionMediaIngress(options) {
  const getKernel = options.getKernel;
  const validRef = ref => {
    const active = getKernel?.(), k = active?.kernel, item = k?.media.get(ref.id);
    if (active?.running !== true || k.degraded || !item?.path || item.kind !== ref.kind || item.keepUntil !== 0
      || item.refCount < 1 || ref.sha256 && item.sha256 !== ref.sha256) return false;
    return Boolean(k.media.readBytes(ref.id, { maxBytes: 2 * 1024 * 1024 }));
  };
  const receiver = createExtensionEventReceiver({ ...options, validateMedia: validRef });
  function receive(input) {
    let event, originals;
    try { ({ event, originals } = normalize(input)); } catch { return failure('invalid', '媒体格式、元数据或体积不符合接收要求'); }
    const checked = receiver.preflight(event); if (!checked.ok) return checked;
    if (!event.media.length) return receiver.receive(event);
    const active = getKernel?.(), k = active?.kernel;
    if (active?.running !== true || !k?.media || k.degraded) return failure('kernel-stopped', '内核记忆未运行，原媒体尚未接收');
    const before = k.media.snapshot();
    try {
      for (const original of originals) {
        const old = k.media.get(original.id);
        if (old && (old.kind !== original.kind || old.sha256 !== original.sha256)) throw Error('identity');
        if (!old || !k.media.readBytes(original.id, { maxBytes: original.bytes.length }))
          k.media.put({ kind: original.kind, bytes: original.bytes });
        if (k.media.get(original.id).keepUntil !== 0) k.media.retain(original.id, { permanent: true });
      }
      if (!event.media.every(validRef)) throw Error('references');
      const saved = k.save({ incremental: true });
      if (!saved || saved.ok === false || k.degraded) throw Error('save');
    } catch {
      k.media.restore(before); return failure('save', '原件或媒体目录保存尚未确认，未返回收件成功');
    }
    // 后续收件失败仍保留已落盘原件；重传按内容编号复用，不增加引用计数。
    return receiver.receive(event);
  }
  return { receive, remember: receiver.remember, pending: receiver.pending };
}
