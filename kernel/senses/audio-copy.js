/** 听觉识别副本：原件仅保留，模型端只获得已检查的PCM WAV。 */
import { inspectSenseAudio } from './audio.js';
import { inspectSenseAudioSource } from './audio-source.js';
export function readSenseAudioCopy(body, copyBytes) {
  if (!Object.hasOwn(body, 'originalBase64')) return null;
  const raw = body.originalBase64, max = 8 * 1024 * 1024;
  if (body.kind !== 'hearing' || typeof raw !== 'string' || !raw.length || raw.length > Math.ceil(max / 3) * 4
    || raw.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) throw Error('audio-original');
  const bytes = Buffer.from(raw, 'base64'), source = inspectSenseAudioSource(bytes), copy = inspectSenseAudio(copyBytes);
  if (bytes.length > max || bytes.toString('base64') !== raw || !source || copy?.mime !== 'audio/wav' || copy.sampleRate !== 16000 || copy.channels !== 1
    || source.durationMs !== undefined && Math.abs(copy.durationMs - source.durationMs) > (source.mime === 'audio/flac' ? 1 : 250)) throw Error('audio-copy');
  return bytes.equals(copyBytes) ? null : { bytes, mime: source.mime };
}
