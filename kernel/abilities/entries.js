import {mediaBriefOf} from '../expression/media-brief.js';
import {sniffImageMime} from '../expression/vision.js';
import {inspectSenseAudio} from '../senses/audio.js';

const text = ({text}) => {
  if (typeof text !== 'string' || text.length > 65536) throw Error('需要 64K 以内的文本');
  return text;
};
const bytes = ({base64}) => {
  if (typeof base64 !== 'string' || !base64 || base64.length > 2800000) throw Error('需要 2MiB 以内的原件');
  const data = Buffer.from(base64,'base64');
  if (!data.length || data.length > 2 * 1024 * 1024 || data.toString('base64') !== base64) throw Error('需要标准 Base64 原件');
  return data;
};
export const nativeAbilities = new Map([
  ['memory.recall', {name:'按标签查找获准的记忆', input:'tags', session:true}],
  ['image.describe', {name:'识别记忆中的图片', input:'record-media', session:true}],
  ['audio.transcribe', {name:'转录记忆中的声音', input:'record-media', session:true}],
  ['text.normalize', {name:'整理文本', input:'text', run:input => ({text:text(input).normalize('NFKC').trim()})}],
  ['text.length', {name:'统计文本字数', input:'text', run:input => ({count:Array.from(text(input)).length})}],
  ['media.brief', {name:'整理已有媒体说明', input:'media', run:input => ({text:mediaBriefOf(input)})}],
  ['image.format', {name:'辨认图片格式', input:'base64', run:input => ({mime:sniffImageMime(bytes(input)) ?? null})}],
  ['audio.format', {name:'辨认音频格式', input:'base64', run:input => ({audio:inspectSenseAudio(bytes(input)) ?? null})}],
]);

const operations = new Set(['trim','upper','lower','lines','unique','join','count','normalize']);
export function validPipeline(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 32) return false;
  let type = 'text';
  for (const op of steps) {
    if (!operations.has(op) || type === 'number') return false;
    if (op === 'count') type = 'number';
    else if (op === 'unique' && type === 'text') type = 'list'; // Existing packages may split unique characters.
    else if (op === 'unique') continue;
    else if (op === 'join' && type === 'list') type = 'text';
    else if (op === 'join' || type !== 'text') return false;
    else if (op === 'lines') type = 'list';
  }
  return true;
}
export function runPipeline(steps,input) {
  let value = text(input);
  for (const step of steps) {
    switch (step) {
      case 'trim': value = value.trim(); break;
      case 'normalize': value = value.normalize('NFKC'); break;
      case 'upper': value = value.toUpperCase(); break;
      case 'lower': value = value.toLowerCase(); break;
      case 'lines': value = value.split(/\r?\n/); break;
      case 'unique': value = [...new Set(value)]; break;
      case 'join': value = value.join('\n'); break;
      case 'count': value = Array.from(value).length; break;
      default: throw Error('能力步骤未登记');
    }
  }
  return {value};
}
