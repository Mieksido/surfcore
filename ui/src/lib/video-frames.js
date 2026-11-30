/** 原生浏览器仅解码用户选定的文件；不播放、不上传、不调用模型。 */
export async function makeSenseVideoFrames(file, { count = 4, signal, environment = globalThis, timeoutMs = 60000 } = {}) {
  const bad = (code, message, hint) => ({ ok: false, error: { code: 'senses.video.' + code, message, hint, retryable: false } });
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 20 * 1024 * 1024 || !/\.(mp4|webm)$/i.test(file.name || '') || !Number.isInteger(count) || count < 1 || count > 4)
    return bad('input', '请选择20MiB以内的MP4/WebM视频', '视频最长120秒，每次抽取1–4帧；可先截短或降低分辨率');
  let video, src, timer, cleanupWait = () => {}, expired = false;
  const controller = new AbortController(), abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  const check = () => { if (controller.signal.aborted) throw Error('cancelled'); };
  const wait = (name, start) => new Promise((resolve, reject) => {
    const clear = () => { video.removeEventListener(name, done); video.removeEventListener('error', fail); controller.signal.removeEventListener('abort', fail); cleanupWait = () => {}; };
    const done = () => { clear(); resolve(); }, fail = () => { clear(); reject(Error('decode')); };
    cleanupWait = clear; video.addEventListener(name, done, { once: true }); video.addEventListener('error', fail, { once: true }); controller.signal.addEventListener('abort', fail, { once: true });
    if (controller.signal.aborted) { fail(); return; }
    try { start?.(); } catch { fail(); }
  });
  // canvas编码也受同一取消/超时约束，迟到回调不会被采用。
  const encode = canvas => new Promise((resolve, reject) => {
    const cancel = () => reject(Error('cancelled')); controller.signal.addEventListener('abort', cancel, { once: true });
    if (controller.signal.aborted) { controller.signal.removeEventListener('abort', cancel); cancel(); return; }
    try { canvas.toBlob(blob => { controller.signal.removeEventListener('abort', cancel); if (blob) resolve(blob); else reject(Error('encode')); }, 'image/jpeg', 0.85); }
    catch (e) { controller.signal.removeEventListener('abort', cancel); reject(e); }
  });
  try {
    check(); video = environment.document.createElement('video'); video.muted = true; video.preload = 'auto'; video.playsInline = true;
    src = environment.URL.createObjectURL(file);
    timer = environment.setTimeout(() => { expired = true; abort(); }, timeoutMs);
    await wait('loadedmetadata', () => { video.src = src; video.load(); }); check();
    const durationMs = video.duration * 1000, width = video.videoWidth, height = video.videoHeight;
    if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 120000)
      return bad('duration', '视频时长无法确认或超过120秒', '截短后导出带完整时长信息的普通MP4/WebM文件；不接受直播片段或未封装完成的录屏');
    if (!width || !height || Math.max(width, height) > 8192 || width * height > 32 * 1024 * 1024)
      return bad('dimensions', '视频画面尺寸不支持', '请降低分辨率；源画面最长边8192且最多32Mi像素');
    const scale = Math.min(1, 2048 / Math.max(width, height)), canvas = environment.document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d'); if (!ctx) throw Error('canvas');
    const frames = [], seenBytes = [];
    for (let i = 0; i < count; i++) {
      check(); const atMs = Math.floor((i + 0.5) * durationMs / count);
      await wait('seeked', () => { video.currentTime = Math.max(0.000001, atMs / 1000); }); check();
      if (video.readyState < 2) await wait('loadeddata'); check();
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await encode(canvas); check();
      if (blob.type !== 'image/jpeg' || !blob.size || blob.size > 4 * 1024 * 1024) return bad('frame', '抽取的画面无法保存为合适的图片', '降低视频分辨率后重试');
      const bytes = new Uint8Array(await blob.arrayBuffer()); check();
      if (seenBytes.some(old => old.length === bytes.length && old.every((v, n) => v === bytes[n]))) continue;
      seenBytes.push(bytes); frames.push({ atMs, file: new environment.File([blob], 'frame-' + atMs + '.jpg', { type: 'image/jpeg' }) });
    }
    return { ok: true, frames, info: { durationMs, requested: count, width: canvas.width, height: canvas.height, merged: count - frames.length } };
  } catch {
    if (signal?.aborted) return { ...bad('cancelled', '视频处理已取消，尚未上传或识别', '可以重新选择视频'), aborted: true };
    return expired ? bad('timeout', '本机视频处理超时，尚未上传或识别', '截短视频或降低分辨率后重试')
      : bad('decode', '当前界面无法完整解码这段视频', '请另存为普通MP4（H.264）或WebM（VP8/VP9）后重试；文件没有上传');
  } finally {
    cleanupWait(); signal?.removeEventListener('abort', abort); if (timer !== undefined) environment.clearTimeout(timer);
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
    if (src) environment.URL.revokeObjectURL(src);
  }
}
