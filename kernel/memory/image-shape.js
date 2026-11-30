/** 有界图片头/容器检查，可供浏览器复用；不是像素解码器。 */
export function inspectImageShape(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = at => String.fromCharCode(...bytes.subarray(at, at + 4));
  let width, height, mime, animated = false;
  if (bytes.length >= 33 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) {
    mime = 'image/png'; let at = 8, data = false, end = false;
    while (at + 12 <= bytes.length) {
      const size = view.getUint32(at), type = word(at + 4), next = at + 12 + size;
      if (next > bytes.length || at === 8 && (type !== 'IHDR' || size !== 13)) return null;
      if (type === 'IHDR') { if (at !== 8 || size !== 13) return null; width = view.getUint32(at + 8); height = view.getUint32(at + 12); }
      if (type === 'acTL') animated = true;
      if (type === 'IDAT') data = true;
      if (type === 'IEND') { if (size || next !== bytes.length) return null; end = true; break; }
      at = next;
    }
    if (!end || !data) return null;
  } else if (bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217) {
    mime = 'image/jpeg'; let at = 2;
    while (at + 3 < bytes.length) {
      if (bytes[at++] !== 255) return null;
      while (bytes[at] === 255) at++;
      const marker = bytes[at++];
      if (marker === 218 || marker === 217) break;
      if (marker === 1 || marker >= 208 && marker <= 215) continue;
      if (at + 2 > bytes.length) return null;
      const size = view.getUint16(at); if (size < 2 || at + size > bytes.length) return null;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
        if (size < 8 || width !== undefined) return null;
        height = view.getUint16(at + 3); width = view.getUint16(at + 5);
      }
      at += size;
    }
  } else return null;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > 32 * 1024 * 1024) return null;
  return { mime, width, height, animated };
}
