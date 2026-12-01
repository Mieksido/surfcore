/** 仅在本机解码用户选定音频；不播放、不网络发送、不修改原文件。 */
export async function makeSenseAudioCopy(file, { signal, environment = globalThis, timeoutMs = 60000 } = {}) {
  const fail = (code, message, hint) => ({ ok: false, error: { code: 'senses.audio.' + code, message, hint, retryable: false } });
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 8 * 1024 * 1024)
    return fail('size', '原音频为空或超过8MiB', '先截短或压缩原音频，再选择文件');
  if (!/\.(mp3|m4a|flac|wav|ogg|opus)$/i.test(file.name || ''))
    return fail('format', '此格式尚不支持制作音频副本', '选择MP3、M4A、FLAC、WAV或Ogg Opus音频');
  if (!environment.OfflineAudioContext || !environment.document?.createElement || !environment.URL?.createObjectURL)
    return fail('unavailable', '当前界面不支持本机音频转换', '更新宿主，或取消制作副本并选择16位PCM WAV/Ogg Opus原件');
  const ctrl = new AbortController(), abort = () => ctrl.abort(), timer = environment.setTimeout(abort, timeoutMs);
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  let audio, objectUrl, clearMetadata = () => {};
  const wait = promise => new Promise((resolve, reject) => {
    const cancel = () => { ctrl.signal.removeEventListener('abort', cancel); reject(Error('cancelled')); };
    ctrl.signal.addEventListener('abort', cancel, { once: true });
    Promise.resolve(promise).then(value => { ctrl.signal.removeEventListener('abort', cancel); ctrl.signal.aborted ? reject(Error('cancelled')) : resolve(value); }, cause => { ctrl.signal.removeEventListener('abort', cancel); reject(cause); });
    if (ctrl.signal.aborted) cancel();
  });
  try {
    if (ctrl.signal.aborted) throw Error('cancelled');
    audio = environment.document.createElement('audio'); audio.preload = 'metadata'; audio.muted = true;
    const metadata = new Promise((resolve, reject) => {
      const ready = () => resolve(audio.duration), error = () => reject(Error('metadata'));
      audio.addEventListener('loadedmetadata', ready); audio.addEventListener('error', error);
      clearMetadata = () => { audio.removeEventListener('loadedmetadata', ready); audio.removeEventListener('error', error); };
    });
    objectUrl = environment.URL.createObjectURL(file); audio.src = objectUrl; audio.load();
    const duration = await wait(metadata); clearMetadata();
    if (!Number.isFinite(duration) || duration <= 0 || duration > 120)
      return fail('duration', '原音频时长未知或超过120秒', '先截取120秒以内的片段；不会只保留开头或静默截断');
    const input = await wait(file.arrayBuffer());
    if (input.byteLength !== file.size) return fail('read', '原音频内容与选择时不一致', '重新选择完整文件');
    // 无损FLAC没有AAC/MP3的编码填充差；不能用250ms容差放过丢失的尾帧。
    const tolerance = input.byteLength >= 4 && new DataView(input).getUint32(0) === 0x664c6143 ? .001 : .25;
    const decoder = new environment.OfflineAudioContext(1, 1, 16000);
    const decoded = await wait(decoder.decodeAudioData(input));
    if (![1, 2].includes(decoded.numberOfChannels) || decoded.sampleRate !== 16000 || !Number.isSafeInteger(decoded.length) || decoded.length < 1
      || decoded.length > 16000 * 120 || Math.abs(decoded.length / 16000 - duration) > tolerance)
      return fail('decoded', '音频解码后的时长或声道不符合要求', '选择120秒内的单声道或双声道录音，或重新导出WAV；不会静默截断');
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, n) => decoded.getChannelData(n));
    const wav = new ArrayBuffer(44 + decoded.length * 2), view = new DataView(wav);
    const text = (at, value) => { for (let n = 0; n < value.length; n++) view.setUint8(at + n, value.charCodeAt(n)); };
    text(0, 'RIFF'); view.setUint32(4, wav.byteLength - 8, true); text(8, 'WAVE'); text(12, 'fmt '); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, decoded.length * 2, true);
    for (let start = 0; start < decoded.length; start += 32768) {
      if (ctrl.signal.aborted) throw Error('cancelled');
      for (let n = start; n < Math.min(start + 32768, decoded.length); n++) {
        let sample = 0;
        for (const channel of channels) { if (!Number.isFinite(channel[n])) throw Error('sample'); sample += channel[n] / channels.length; }
        sample = Math.max(-1, Math.min(1, sample)); view.setInt16(44 + n * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      }
      await wait(new Promise(resolve => environment.setTimeout(resolve, 0)));
    }
    return { ok: true, preparedFile: new environment.File([wav], file.name.replace(/\.[^.]*$/, '') + '.recognition.wav', { type: 'audio/wav' }),
      info: { kind: 'audio', originalBytes: file.size, bytes: wav.byteLength, durationMs: decoded.length / 16, sampleRate: 16000, channels: 1 } };
  } catch {
    if (ctrl.signal.aborted) return signal?.aborted ? { ...fail('cancelled', '已取消音频处理', '原音频未改动，需要时重新选择'), aborted: true }
      : fail('timeout', '本机音频处理超时', '截短音频或另存WAV后重试；原音频未改动');
    return fail('decode', '当前界面无法完整解码这段音频', '换一个文件，或用音频工具导出16位PCM WAV后重试；原音频未改动');
  } finally {
    environment.clearTimeout(timer); signal?.removeEventListener('abort', abort); clearMetadata();
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
    if (objectUrl) environment.URL.revokeObjectURL(objectUrl);
  }
}
