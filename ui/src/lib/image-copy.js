import { inspectImageShape } from '../../../kernel/memory/image-shape.js';

/** 本机生成识别副本，不网络上传；解码和编码均可取消/超时，释放迟到的位图。 */
export async function makeSenseImageCopy(file, { signal, environment = globalThis, timeoutMs = 45000 } = {}) {
  const error = (code, message, hint) => ({ ok: false, error: { code: 'senses.image.' + code, message, hint, retryable: false } });
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 20 * 1024 * 1024)
    return error('size', '原图为空或超过20MiB', '先用图片工具缩小原图，再制作识别副本');
  const ctrl = new AbortController(), cancel = () => ctrl.abort(), timer = environment.setTimeout(cancel, timeoutMs);
  signal?.addEventListener('abort', cancel, { once: true }); if (signal?.aborted) cancel();
  let bitmap, canvas;
  const wait = (promise, dispose = () => {}) => new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => { if (!settled) { settled = true; reject(Error('aborted')); } };
    ctrl.signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(value => {
      ctrl.signal.removeEventListener('abort', abort);
      if (settled || ctrl.signal.aborted) { dispose(value); if (!settled) { settled = true; reject(Error('aborted')); } return; }
      settled = true; resolve(value);
    }, cause => { ctrl.signal.removeEventListener('abort', abort); if (!settled) { settled = true; reject(cause); } });
    if (ctrl.signal.aborted) abort();
  });
  try {
    if (ctrl.signal.aborted) throw Error('aborted');
    const bytes = new Uint8Array(await wait(file.arrayBuffer()));
    if (bytes.length !== file.size) return error('read', '原图内容与选择时不一致', '重新选择完整图片');
    const shape = inspectImageShape(bytes);
    if (!shape || shape.animated) return error('format', '此图片不能制作识别副本', '仅支持完整静态PNG/JPEG，边长不超过8192、像素不超过32Mi；动画或其他格式请使用原件模式');
    if (typeof environment.createImageBitmap !== 'function' || !environment.document?.createElement)
      return error('unavailable', '当前界面不支持本机图片处理', '更新宿主，或取消制作副本并选用4MiB以内的原图');
    bitmap = await wait(environment.createImageBitmap(new environment.Blob([bytes], { type: shape.mime }), { imageOrientation: 'from-image' }), value => value?.close?.());
    if (!bitmap.width || !bitmap.height || bitmap.width > 8192 || bitmap.height > 8192 || bitmap.width * bitmap.height > 32 * 1024 * 1024)
      return error('dimensions', '图片解码后的尺寸超过限制', '用图片工具缩小原图后重试');
    canvas = environment.document.createElement('canvas');
    for (const edge of [2048, 1536, 1024, 768]) {
      if (ctrl.signal.aborted) throw Error('aborted');
      const ratio = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio)); canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      const context = canvas.getContext('2d'); if (!context) throw Error('canvas');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await wait(new Promise(resolve => canvas.toBlob(resolve, shape.mime, .85)));
      if (!blob || blob.type !== shape.mime) throw Error('encode');
      if (blob.size >= file.size && file.size <= 4 * 1024 * 1024)
        return { ok: true, preparedFile: null, info: { originalBytes: file.size, bytes: file.size, unchanged: true } };
      if (blob.size > 4 * 1024 * 1024) continue;
      const name = file.name.replace(/\.[^.]*$/, '') + '.recognition.' + (shape.mime === 'image/png' ? 'png' : 'jpg');
      return { ok: true, preparedFile: new environment.File([blob], name, { type: shape.mime }),
        info: { originalBytes: file.size, bytes: blob.size, width: canvas.width, height: canvas.height, unchanged: false } };
    }
    return error('size', '副本仍超过4MiB，未采用', '用图片工具进一步缩小后重试；原图未改动');
  } catch {
    if (ctrl.signal.aborted) return signal?.aborted ? { ...error('cancelled', '已取消图片处理', '原图未改动，需要时重新选择'), aborted: true }
      : error('timeout', '本机图片处理超时', '用图片工具缩小原图后重试，或使用4MiB以内的原图');
    return error('decode', '图片无法完整解码或生成副本', '重新导出静态PNG/JPEG后重试；原图未改动');
  } finally {
    environment.clearTimeout(timer); signal?.removeEventListener('abort', cancel); bitmap?.close?.();
    if (canvas) { canvas.width = 1; canvas.height = 1; }
  }
}
