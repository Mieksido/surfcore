/** 视频与静态画面的关系属于媒体目录，不能当成同类型压缩副本。 */
export function validateMediaFrames(relations, items, hasFile) {
  if (!Array.isArray(relations) || relations.length > 10000) throw Error('media.frames.invalid');
  const seen = new Set();
  for (const r of relations) {
    if (!r || Object.keys(r).length !== 3) throw Error('media.frames.invalid');
    const a = items.get(r.sourceId), b = items.get(r.frameId), key = r.sourceId + ':' + r.frameId + ':' + r.atMs;
    if (!a || !b || a.kind !== 'video' || b.kind !== 'image' || !hasFile(a) || !hasFile(b) || !a.bytes || !b.bytes
      || a.keepUntil || b.keepUntil || !Number.isSafeInteger(r.atMs) || r.atMs < 0 || r.atMs > 120000 || seen.has(key)) throw Error('media.frames.invalid');
    seen.add(key);
  }
}
