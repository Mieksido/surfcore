/**
 * 表情库：她自己的收藏
 * ============================================================================
 * 为什么在内核：**收藏是"她的东西"**（旧代码 sticker-lib 356 + sticker-semantics 562）。
 * 但图片本体不在这里——这里只存 `mediaId`，本体在媒体库（内核 memory/media）。
 *
 * 两条规矩：
 *   · 只存"引用 + 语义"（情绪/标签/备注），不复制图片
 *   · 选表情是"关于她的判断"，发送走现有 `send_media`
 */
import { normalizeEmotion, emotionOf, emotionScore, NEUTRAL } from './semantics.js';

export const STICKER_EMOTIONS = Object.freeze(['开心', '搞笑', '得意', '嘲讽', '卖萌', '委屈', '无语', '摆烂', '安慰', '赞同', '惊讶', '告别']);

/** 可编辑的收藏说明；不允许借编辑改原件、来源、生成凭据或使用次数。 */
export function picturePatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const keys = Object.keys(input), out = {};
  if (!keys.length || keys.some(key => !['title', 'tags', 'usage', 'visibility'].includes(key))) return null;
  for (const key of keys) {
    const value = input[key];
    if (key === 'title') {
      if (typeof value !== 'string' || !value.trim() || value.length > 80) return null;
      out.title = value.trim();
    } else if (key === 'tags') {
      if (!Array.isArray(value) || value.length > 8 || value.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 24)) return null;
      out.tags = [...new Set(value.map(tag => tag.trim()))];
    } else {
      if (!(key === 'usage' ? ['image', 'sticker'] : ['private', 'public']).includes(value)) return null;
      out[key] = value;
    }
  }
  return out;
}

export function createStickerBook({ max = 500, now = () => Date.now() } = {}) {
  /** id → { id, mediaId, emotion, tags, note, uses, addedAt, lastUsedAt } */
  const items = new Map();
  const generationOf = g => g && typeof g.jobId === 'string' && g.jobId.length <= 80 && ['local', 'provider'].includes(g.source)
    && typeof g.model === 'string' && g.model.length <= 200 ? { jobId: g.jobId, source: g.source, model: g.model,
      actualModel: typeof g.actualModel === 'string' ? g.actualModel.slice(0, 200) : null } : null;
  const copy = (it) => it ? { ...it, tags: [...(it.tags || [])], ...(it.generation ? { generation: { ...it.generation } } : {}) } : null;
  const allowed = (it, viewer) => !viewer || it.visibility === 'public' || (viewer.isOwner === true && viewer.kind === 'private');

  return {
    /**
     * 收一张表情。
     * @param {object} input { id, mediaId, emotion, tags, note }
     */
    add({ id, mediaId, emotion = '平淡', tags = [], note = '', title = '', usage = 'sticker', origin = 'unknown', visibility = 'private', generation } = {}) {
      const key = String(id ?? mediaId ?? '').trim();
      if (!key) return null;
      if (items.has(key)) return copy(items.get(key));
      const sameMedia = [...items.values()].find((it) => it.mediaId === String(mediaId ?? key));
      if (sameMedia) return copy(sameMedia);
      if (items.size >= max) return null; // 收藏上限必须可见，不能默默丢掉旧图。
      const item = {
        id: key,
        mediaId: String(mediaId ?? key),
        emotion: STICKER_EMOTIONS.includes(emotion) ? emotion : '平淡',
        tags: (Array.isArray(tags) ? tags : []).map(String).slice(0, 8),
        note: String(note ?? '').slice(0, 120),
        title: String(title ?? '').slice(0, 80),
        usage: usage === 'image' ? 'image' : 'sticker',
        origin: ['external', 'generated', 'imported'].includes(origin) ? origin : 'unknown',
        visibility: visibility === 'public' ? 'public' : 'private',
        uses: 0,
        addedAt: now(),
        lastUsedAt: 0,
        ...(origin === 'generated' && generationOf(generation) ? { generation: generationOf(generation) } : {}),
      };
      items.set(key, item);
      return copy(item);
    },
    get(id) { return copy(items.get(String(id)) || [...items.values()].find((it) => it.mediaId === String(id))); },
    update(id, patch = {}) {
      const item = items.get(String(id)); if (!item) return null;
      const checked = picturePatch(patch); if (!checked) return null;
      Object.assign(item, checked);
      return copy(item);
    },
    /** 普通图和表情共用收藏目录；只返回当前场景获准使用的内容。 */
    search({ text = '', tags = [], usage = 'all', max: limit = 3, viewer } = {}) {
      const q = String(text).toLocaleLowerCase();
      return [...items.values()].filter((it) => allowed(it, viewer)
        && (usage === 'all' || (it.usage || 'sticker') === usage)
        && (!q || [it.title, it.note, ...(it.tags || [])].some((v) => String(v || '').toLocaleLowerCase().includes(q)))
        && (!tags.length || tags.some((t) => (it.tags || []).includes(t))))
        .sort((a, b) => a.uses - b.uses || a.addedAt - b.addedAt).slice(0, Math.max(0, Math.min(24, Number(limit) || 0))).map(copy);
    },

    /** 丢掉一张 */
    remove(id) { return items.delete(String(id ?? '').trim()); },

    /**
     * 挑几张：标签是硬筛子；情绪可以给，也可以从原话里推断
     * （说法不同也能挑对——"绷不住"算搞笑）；相近情绪给部分分。
     * @returns {Array} 最多 n 条
     */
    pick({ emotion, tags = [], text = '', max = 3, viewer } = {}) {
      const want = Array.isArray(tags) ? tags.map(String) : [];
      const asked = String(emotion ?? '').trim();
      const norm = normalizeEmotion(asked);
      // 给了情绪但词典里没有 → 就是"没有这种"，返回空（不硬凑）
      if (asked && !norm) return [];
      const target = norm || (text ? emotionOf(text) : '');
      const filtered = [...items.values()].filter((it) => {
        if ((it.usage || 'sticker') !== 'sticker' || !allowed(it, viewer)) return false;
        if (want.length && !want.some((t) => it.tags.includes(t))) return false;
        if (target && target !== NEUTRAL && emotionScore(target, it.emotion) <= 0) return false;
        return true;
      });
      const scored = filtered.map((it) => {
        const tagHit = want.filter((t) => it.tags.includes(t)).length;
        const emo = target ? emotionScore(target, it.emotion) : 0;
        return { it, score: emo * 3 + tagHit * 2 - it.uses * 0.1 };
      }).sort((a, b) => b.score - a.score);
      return scored.slice(0, Math.max(0, Number(max) || 0)).map((x) => copy(x.it));
    },

    /** 用了一次：计数 + 时间（下次优先给别人） */
    use(id) {
      const it = items.get(String(id ?? '').trim());
      if (!it) return null;
      it.uses += 1;
      it.lastUsedAt = now();
      return copy(it);
    },

    /** 渲染成提示词的一段（只给"我有哪些情绪的表情"，不给全部清单） */
    render({ maxChars = 200, viewer } = {}) {
      if (!items.size) return '';
      const byEmotion = new Map();
      for (const it of items.values()) {
        if ((it.usage || 'sticker') !== 'sticker' || !allowed(it, viewer)) continue;
        byEmotion.set(it.emotion, (byEmotion.get(it.emotion) ?? 0) + 1);
      }
      if (!byEmotion.size) return '';
      const parts = [...byEmotion.entries()].map(([e, n]) => `${e}×${n}`);
      const text = `我收藏的表情：${parts.join('，')}`;
      return text.slice(0, maxChars);
    },

    list() { return [...items.values()].map(copy); },
    size() { return items.size; },

    /** 落盘用 */
    snapshot() { return [...items.values()].map(copy); },

    /** 读盘用 */
    restore(saved = []) {
      items.clear();
      for (const it of Array.isArray(saved) ? saved : []) {
        if (!it?.id) continue;
        items.set(String(it.id), { ...it, tags: Array.isArray(it.tags) ? [...it.tags] : [],
          usage: it.usage === 'image' ? 'image' : 'sticker', visibility: it.visibility === 'public' ? 'public' : 'private',
          origin: ['external', 'generated', 'imported'].includes(it.origin) ? it.origin : 'unknown',
          ...(it.generation ? { generation: generationOf(it.generation) } : {}) });
      }
      return items.size;
    },
    stats() {
      const byEmotion = {};
      for (const it of items.values()) byEmotion[it.emotion] = (byEmotion[it.emotion] ?? 0) + 1;
      return { total: items.size, byEmotion };
    },
  };
}
