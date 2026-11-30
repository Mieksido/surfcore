/** 管理界面提供的原图/识别副本：内容限额与形状检查，持久关系归记忆。 */
import { inspectImageShape } from '../memory/image-shape.js';
export function readSenseImageCopy(body, copyBytes) {
  if (!Object.hasOwn(body, 'originalBase64')) return null;
  const raw = body.originalBase64, max = 20 * 1024 * 1024;
  if (body.kind !== 'vision' || typeof raw !== 'string' || !raw.length || raw.length > Math.ceil(max / 3) * 4
    || raw.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) throw Error('original');
  const bytes = Buffer.from(raw, 'base64'), original = inspectImageShape(bytes), copy = inspectImageShape(copyBytes);
  if (bytes.length > max || bytes.toString('base64') !== raw || !original || !copy || original.animated || copy.animated
    || original.mime !== copy.mime || copy.width > 2048 || copy.height > 2048 || copyBytes.length >= bytes.length)
    throw Error('copy');
  // JPEG方向标签会使宽高互换；这里只验证容器与上限，不声称已解码或证明像素对应。
  return { bytes, mime: original.mime };
}
