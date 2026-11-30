/**
 * 媒体库：原件落盘 + 内容指纹去重 + 引用计数 + 保留期
 * ============================================================================
 * 旧代码里这**完全不存在**（媒体只是桥接进程内的一个 Map，重启就没）。
 * 这里按 docs/persona-core/ADAPTER-SHAPE.md §6.3 的规矩做：
 *   · 记忆里只存"路径 + 一句话说明 + 编号"
 *   · 原件由它保管；同一份内容只存一次（指纹去重）
 *   · 有引用计数：删记忆不会误删别人还在用的图
 *   · 有保留期：到期只留摘要（防无限膨胀）
 *
 * 落盘是可选的：给了 dir 就真的写文件；没给就只在内存里登记（便于测试）。
 * 铁律：本文件不认识任何渠道。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { validateMediaFrames } from './media-frames.js';

/** 内容指纹：同一张图转发十次只存一份 */
export function fingerprint(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function createMediaStore({ dir = null, now = () => Date.now() } = {}) {
  /** id → { id, kind, sha256, bytes, caption, transcript, frames, refCount, createdAt, keepUntil } */
  const items = new Map();
  /** sha256 → id（去重） */
  const byHash = new Map();
  // 原件与处理副本的关系也归媒体目录；不把二进制或绝对路径塞进任务。
  let copies = [], frameRelations = [];

  const makeId = (sha) => `m_${sha.slice(0, 16)}`;
  const kinds = ['image', 'audio', 'video', 'file'];
  const extension = (kind) => kind === 'image' ? '.img' : kind === 'audio' ? '.audio' : '.bin';
  const relativeFile = (item) => `${item.sha256.slice(0, 2)}/${item.sha256}${extension(item.kind)}`;
  const copy = (item) => item ? { ...item, frames: [...item.frames] } : null;
  const invalid = (code = 'media.catalog.invalid') => Object.assign(new Error(code), { code });
  // 目录和文件都必须留在本媒体库，拒绝链接到库外的文件；路径不是媒体身份。
  function safeFile(item) {
    if (!dir || !item.path) return null;
    const root = fs.realpathSync(dir);
    const file = path.resolve(dir, relativeFile(item));
    const real = fs.realpathSync(file);
    const rel = path.relative(root, real);
    if (rel.startsWith('..') || path.isAbsolute(rel) || fs.lstatSync(file).isSymbolicLink() || !fs.statSync(real).isFile()) throw invalid('media.file.invalid');
    return real;
  }
  function writeOriginal(item, bytes) {
    fs.mkdirSync(dir, { recursive: true });
    const sub = path.join(dir, item.sha256.slice(0, 2));
    fs.mkdirSync(sub, { recursive: true });
    const root = fs.realpathSync(dir), rel = path.relative(root, fs.realpathSync(sub));
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw invalid('media.file.invalid');
    item.path = path.resolve(dir, relativeFile(item));
    if (!fs.existsSync(item.path)) {
      const tmp = `${item.path}.${crypto.randomUUID()}.tmp`;
      try {
        fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
        // 发布完整原件，目标已存在时绝不覆盖。
        try { fs.linkSync(tmp, item.path); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      } finally { try { fs.unlinkSync(tmp); } catch {} }
    }
    const file = safeFile(item);
    if (fs.statSync(file).size !== bytes.length || fingerprint(fs.readFileSync(file)) !== item.sha256) throw invalid('media.file.corrupt');
  }

  return {
    /**
     * 存入一份内容。同指纹复用旧条目（refCount+1）。
     * @param {object} input { kind, bytes?, caption?, transcript?, frames?, keepDays? }
     */
    put(input = {}) {
      const kind = ['image', 'audio', 'video', 'file'].includes(input.kind) ? input.kind : 'file';
      const bytes = input.bytes ?? null;
      const sha = bytes ? fingerprint(bytes) : fingerprint(`${kind}:${input.caption ?? ''}:${items.size}`);

      const existed = byHash.get(sha);
      if (existed) {
        const item = items.get(existed);
        if (dir && bytes) writeOriginal(item, bytes);
        item.refCount += 1;
        if (input.caption) item.caption = String(input.caption);
        if (input.transcript) item.transcript = String(input.transcript);
        if (Array.isArray(input.frames)) item.frames = input.frames.filter((id) => /^m_[a-f0-9]{16}$/.test(id));
        item.bytes = bytes ? bytes.length : item.bytes;
        if (bytes) delete item.expired;
        return copy(item);
      }

      const id = makeId(sha);
      if (items.has(id)) throw invalid('media.id.collision');

      const keepDays = Number.isFinite(Number(input.keepDays)) && Number(input.keepDays) > 0 ? Number(input.keepDays) : 0;
      const item = {
        id,
        kind,
        sha256: sha,
        bytes: bytes ? bytes.length : 0,
        caption: String(input.caption ?? ''),        // 一句话说明（记忆里存的就是它）
        transcript: String(input.transcript ?? ''),  // 音频/视频的文字稿
        frames: Array.isArray(input.frames) ? input.frames.filter((id) => /^m_[a-f0-9]{16}$/.test(id)) : [],
        path: null,                                 // 落盘位置不是身份，不写进目录快照
        refCount: 1,
        createdAt: now(),
        keepUntil: keepDays ? now() + keepDays * 86400000 : 0,
      };
      if (dir && bytes) writeOriginal(item, bytes);
      items.set(id, item);
      byHash.set(sha, id);
      return copy(item);
    },

    /** 取一条 */
    get(id) { return copy(items.get(String(id))); },

    /** 图储等长期收藏持有独立引用，不再按临时附件的保留期清原件。 */
    retain(id, { permanent = false } = {}) {
      const item = items.get(String(id)); if (!item) return null;
      item.refCount += 1;
      if (permanent) item.keepUntil = 0;
      return copy(item);
    },

    /** 两份内容均已入库后登记；重复登记幂等，永久保留关联两端。 */
    linkCopy(sourceId, copyId) {
      const source = items.get(sourceId), target = items.get(copyId);
      if (!source || !target || source.kind !== target.kind || sourceId === copyId || !source.path || !target.path)
        throw invalid('media.copy.invalid');
      if (copies.some(v => v.sourceId === sourceId && v.copyId === copyId)) return false;
      if (copies.length >= 10000) throw invalid('media.copy.full');
      const edges = new Map();
      for (const relation of copies) { if (!edges.has(relation.sourceId)) edges.set(relation.sourceId, []); edges.get(relation.sourceId).push(relation.copyId); }
      const queue = [copyId], visited = new Set();
      while (queue.length) {
        const id = queue.pop(); if (id === sourceId) throw invalid('media.copy.cycle');
        if (visited.has(id)) continue; visited.add(id);
        queue.push(...(edges.get(id) || []));
      }
      copies.push({ sourceId, copyId }); source.keepUntil = 0; target.keepUntil = 0;
      return true;
    },

    /** 可信内核调用按编号追溯；返回独立副本，编号本身不是外部授权。 */
    copiesFor(id) { return copies.filter(v => v.sourceId === id || v.copyId === id).map(v => ({ ...v })); },

    /** 调用方先校验整批；关系永不覆盖旧记录，端点不参与到期回收。 */
    linkFrame(sourceId, frameId, atMs) {
      if (frameRelations.some(v => v.sourceId === sourceId && v.frameId === frameId && v.atMs === atMs)) return false;
      const relation = { sourceId, frameId, atMs }, next = [...frameRelations, relation];
      validateMediaFrames(next, new Map([...items].map(([id, item]) => [id, { ...item, keepUntil: id === sourceId || id === frameId ? 0 : item.keepUntil }])), item => !!item.path);
      frameRelations = next; items.get(sourceId).keepUntil = 0; items.get(frameId).keepUntil = 0;
      return true;
    },
    framesFor(id) { return frameRelations.filter(v => v.sourceId === id || v.frameId === id).map(v => ({ ...v })); },

    /** 与记忆引用同一轮提交，沿用内核状态的写锁、原子写和备份。 */
    snapshot() {
      const rows = [...items.values()].map((item) => {
        const { path: ignored, ...row } = copy(item);
        return { ...row, file: item.path ? relativeFile(item) : null };
      });
      const content = { version: 1, items: rows, ...(copies.length ? { copies: copies.map(v => ({ ...v })) } : {}),
        ...(frameRelations.length ? { frameRelations: frameRelations.map(v => ({ ...v })) } : {}) };
      return { ...content, checksum: fingerprint(JSON.stringify(content)) };
    },

    /** 给存储提供通用文件依赖；目录字段的含义留在记忆内部。 */
    backupFiles(catalog) {
      if (catalog === undefined) return []; // 旧状态没有媒体目录，不能猜测原件。
      const checked = createMediaStore({ dir }); checked.restore(catalog);
      return catalog.items.filter(row => row.file !== null).map(row => ({
        file: 'media/' + row.file, source: dir ? path.resolve(dir, row.file) : null,
        sha256: row.sha256, bytes: row.bytes,
      }));
    },

    /** 全部验证完成后才替换；旧状态无目录时不扫描、不猜测遗留原件。 */
    restore(catalog) {
      if (!catalog || catalog.version !== 1 || !Array.isArray(catalog.items)
        || catalog.checksum !== fingerprint(JSON.stringify({ version: 1, items: catalog.items, ...(Object.hasOwn(catalog, 'copies') ? { copies: catalog.copies } : {}),
          ...(Object.hasOwn(catalog, 'frameRelations') ? { frameRelations: catalog.frameRelations } : {}) }))) throw invalid();
      const next = new Map(), hashes = new Map();
      for (const row of catalog.items) {
        if (!row || !/^[a-f0-9]{64}$/.test(row.sha256) || row.id !== makeId(row.sha256)
          || !kinds.includes(row.kind) || next.has(row.id) || hashes.has(row.sha256)
          || !Number.isSafeInteger(row.refCount) || row.refCount < 1
          || !Number.isSafeInteger(row.bytes) || row.bytes < 0
          || typeof row.caption !== 'string' || typeof row.transcript !== 'string'
          || !Array.isArray(row.frames) || row.frames.some((id) => !/^m_[a-f0-9]{16}$/.test(id))
          || !Number.isFinite(row.createdAt) || !Number.isFinite(row.keepUntil) || row.keepUntil < 0
          || (row.file !== null && row.file !== relativeFile(row)) || Object.hasOwn(row, 'path')) throw invalid();
        const { file, ...data } = row;
        const item = { ...data, frames: [...row.frames], path: dir && file ? path.resolve(dir, file) : null };
        next.set(item.id, item); hashes.set(item.sha256, item.id);
      }
      const relations = Object.hasOwn(catalog, 'copies') ? catalog.copies : [];
      if (!Array.isArray(relations) || relations.length > 10000) throw invalid();
      const edges = new Map(), degrees = new Map(), seen = new Set(), files = new Set(catalog.items.filter(v => v.file).map(v => v.id));
      for (const relation of relations) {
        if (!relation || typeof relation !== 'object' || Object.keys(relation).length !== 2) throw invalid();
        const { sourceId, copyId } = relation, a = next.get(sourceId), b = next.get(copyId), key = sourceId + ':' + copyId;
        if (!a || !b || a.kind !== b.kind || sourceId === copyId || seen.has(key) || !files.has(sourceId) || !files.has(copyId) || !a.bytes || !b.bytes || a.keepUntil || b.keepUntil) throw invalid();
        seen.add(key); if (!edges.has(sourceId)) edges.set(sourceId, []); edges.get(sourceId).push(copyId);
        if (!degrees.has(sourceId)) degrees.set(sourceId, 0); degrees.set(copyId, (degrees.get(copyId) || 0) + 1);
      }
      const queue = [...degrees].filter(([, n]) => n === 0).map(([id]) => id); let visited = 0;
      while (queue.length) { const id = queue.pop(); visited++; for (const child of edges.get(id) || []) { degrees.set(child, degrees.get(child) - 1); if (!degrees.get(child)) queue.push(child); } }
      if (visited !== degrees.size) throw invalid();
      const frames = Object.hasOwn(catalog, 'frameRelations') ? catalog.frameRelations : [];
      validateMediaFrames(frames, next, item => files.has(item.id));
      items.clear(); byHash.clear(); copies = relations.map(v => ({ ...v }));
      frameRelations = frames.map(v => ({ ...v }));
      for (const [id, item] of next) items.set(id, item);
      for (const [hash, id] of hashes) byHash.set(hash, id);
      return items.size;
    },

    /** 记忆被删时调用：引用计数减一，减到 0 才真的删 */
    release(id) {
      const item = items.get(String(id));
      if (!item) return false;
      if (item.refCount > 1) { item.refCount -= 1; return false; }
      if (copies.some(v => v.sourceId === item.id || v.copyId === item.id)) return false;
      if (frameRelations.some(v => v.sourceId === item.id || v.frameId === item.id)) return false;
      if (item.path) {
        try { fs.unlinkSync(safeFile(item)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      items.delete(item.id);
      byHash.delete(item.sha256);
      return true;
    },

    /** 到期清理：过了保留期的，只留摘要与文字稿（丢原件），条目保留 */
    sweep() {
      let freed = 0;
      const t = now();
      for (const item of items.values()) {
        if (!item.keepUntil || item.keepUntil > t || !item.path) continue;
        try { fs.unlinkSync(safeFile(item)); freed += 1; } catch (error) { if (error.code !== 'ENOENT') throw error; }
        item.path = null;
        item.bytes = 0;
        item.expired = true;
      }
      return freed;
    },

    size() { return items.size; },
    totalBytes() { let n = 0; for (const i of items.values()) n += i.bytes; return n; },
    /** 记忆里该存的东西：路径 + 说明 + 编号 */
    refFor(id) {
      const item = items.get(String(id));
      if (!item) return null;
      let file = null;
      if (item.path) { try { file = safeFile(item); } catch { /* 原件缺失/路径异常：仍保留编号与摘要。 */ } }
      return { id: item.id, kind: item.kind, path: file, caption: item.caption, transcript: item.transcript,
        frames: [...new Set([...item.frames, ...frameRelations.filter(v => v.sourceId === item.id).map(v => v.frameId)])] };
    },

    /**
     * 读原件字节（识图/转写要用）。只在需要时读，不把大图常驻内存。
     * @param {string} id
     * @param {object} opts { maxBytes（0 = 不限制） }
     * @returns {Buffer|null}
     */
    readBytes(id, { maxBytes = 0 } = {}) {
      const item = items.get(String(id));
      if (!item?.path) return null;
      try {
        const file = safeFile(item);
        const size = fs.statSync(file).size;
        if (Number(maxBytes) > 0 && size > Number(maxBytes)) return null;
        if (size !== item.bytes) return null;
        const bytes = fs.readFileSync(file);
        return fingerprint(bytes) === item.sha256 ? bytes : null;
      } catch {
        return null;
      }
    },
  };
}
