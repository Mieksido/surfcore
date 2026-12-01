/**
 * 记忆的「身份」：从哪来 + 能给谁看
 * ============================================================================
 * 这是新架构替代旧代码里 8 个字段 / 3 种表示法的唯一概念：
 *   旧：scope / 来源前缀 / conversationKey / groupId / groupName / isOwner / isPrivate
 *   新：from（从哪来）+ to（能给谁看）
 *
 * 【铁律】本文件不许出现任何具体渠道名/平台名。
 *   一旦出现，就是架构失败（架构法则 11：业务不认识外部世界）。
 *   旧代码的判断之所以越来越长，就是因为它在代码里认具体来源。
 */

/** 记录是从哪来的（内部用：由 makeRecord 组装，不单独对外） */
function makeFrom({ adapter, channel, kind, actor = null, at = Date.now() } = {}) {
  return {
    adapter: String(adapter ?? ''),   // 来源的不透明 id（由外部层定义，内核只存不解释）
    channel: String(channel ?? ''),   // 频道的不透明 id（由外部层定义）
    kind: kind === 'group' || kind === 'private' ? kind : 'other', // 会话类型
    actor: actor ? String(actor) : null, // 谁说的（匿名渠道可以是 null）
    at: Number(at) || Date.now(),
    scene: 'public',                   // 场合：public / private；makeRecord 会按“是否主人私聊”收敛
  };
}

/** 记录能给谁看（内部用：由 makeRecord 组装，不单独对外） */
function makeTo({ owner = false, circle = [], audiences = [], sensitive = false } = {}) {
  return {
    audiences: (Array.isArray(audiences) ? audiences : []).filter(a => a && typeof a.adapter === 'string' && a.adapter && typeof a.channel === 'string' && a.channel && ['private','group'].includes(a.kind)).map(({adapter,channel,kind})=>({adapter,channel,kind})),
    owner: owner === true,                 // 这条是不是跟主人有关
    circle: Array.isArray(circle) ? [...new Set(circle.map(String))] : [], // 可见的频道集合（"同圈"）
    sensitive: sensitive === true,         // 敏感：永不进提示词
  };
}

/**
 * 造一条记忆。
 * @param {object} input { text, from, to, source, tags, importance, media }
 *   source: 'user'（用户说的）| 'manual'（管理员手写）| 'system'
 */
export function makeRecord(input = {}) {
  const from = makeFrom(input.from ?? {});
  const to = makeTo(input.to ?? {});
  from.scene = from.kind === 'group' ? 'public' : 'private';
  const platform = from.adapter || 'unknown';
  const custom = (Array.isArray(input.tags) ? input.tags : []).filter(tag => typeof tag === 'string' && !/^(platform|scene):/.test(tag));
  const tags = [...new Set(['platform:'+platform,'scene:'+from.scene,...custom])];
  // 默认"同圈"至少包含自己：自己群里的记忆，在自己群里当然可见
  if (from.channel && !to.circle.includes(from.channel)) to.circle.push(from.channel);
  return {
    text: String(input.text ?? ''),
    ...(input.silent === true && {silent:true}),
    media: Array.isArray(input.media) ? input.media : [],   // 只放"替身 + 路径"，不放假原件
    source: input.source === 'manual' ? 'manual' : (input.source === 'system' ? 'system' : 'user'),
    tags: tags,
    importance: Number.isFinite(Number(input.importance)) ? Number(input.importance) : 8,
    from,
    to,
  };
}

/**
 * 政策：这条记录，能不能给"这个查询者"看？
 * ============================================================================
 * 五条规则全部来自旧代码（memory-card.js 的 visibleFor），但**不含任何渠道名**：
 *   ① 敏感 → 只有管理员视图能看（进提示词一律不可见）
 *   ② 群会话 → 私聊记忆永不出现
 *   ③ 群会话 → 跨群只认同圈
 *   ④ 私聊会话 → 只看自己的私聊
 *   ⑤ 群记忆进私聊 → 只给主人 + 显式开启 + 黑白名单（白名单空时默认不放行）
 *
 * @param {object} record
 * @param {object} viewer
 *   { channelId, kind:'group'|'private'|'other', isOwner, isAdmin,
 *     ownerReadsCircles, allowOnly:[], deny:[], allowAllWhenEmpty }
 */
const kernelReader = Symbol('kernel memory reader');
export const ownerMemoryViewer = () => ({[kernelReader]:true,adapter:'nexus',kind:'other',channelId:'core'});
export const isOwnerMemoryViewer = viewer => viewer?.[kernelReader] === true;

export function allowed(record, viewer = {}) {
  if (!record || !record.from || !record.to) return false;

  // ① 敏感：只给管理员视图，绝不进提示词
  if (record.to.sensitive) return viewer.isAdmin === true;

  if (isOwnerMemoryViewer(viewer)) return Boolean(record.from.adapter && record.from.channel);
  const vChannel = String(viewer.channelId ?? '');
  const vKind = viewer.kind === 'group' ? 'group' : (viewer.kind === 'private' ? 'private' : 'other');
  const rKind = record.from.kind;
  if (!record.from.adapter || !record.from.channel || !vChannel || !['private','group'].includes(rKind)) return false;
  if (record.from.scene === 'private' && vKind !== 'private') return false;

  const platform = viewer.adapter ?? viewer.platform;
  if (!platform || !['group','private'].includes(vKind)) return false;
  const samePlatform = record.from.adapter === platform;
  const ownRoom = samePlatform && record.from.channel === vChannel && rKind === vKind;
  if (record.tags?.includes('scope:source-only')) return ownRoom;
  if (ownRoom) return true;
  // Legacy unlabeled records are readable in their original room until their source supplies both tags.
  if (record.tags?.[0] !== 'platform:'+record.from.adapter || record.tags?.[1] !== 'scene:'+(rKind === 'group' ? 'public' : 'private')) return false;
  const key = JSON.stringify([record.from.adapter,record.from.channel]);
  const matches = list => Array.isArray(list) && (list.includes(key) || samePlatform && list.includes(record.from.channel));
  if (matches(viewer.deny)) return false;
  const named = Array.isArray(record.to.audiences) && record.to.audiences.some(a => a?.adapter === platform && a.channel === vChannel && a.kind === vKind);
  if (rKind === 'private') return vKind === 'private' && named;
  if (vKind === 'group') return named || samePlatform && Array.isArray(record.to.circle) && record.to.circle.includes(vChannel);
  if (named) return true;
  if (!viewer.isOwner || !viewer.ownerReadsCircles || record.source === 'manual') return false;
  if (viewer.allowOnly?.length) return matches(viewer.allowOnly);
  return viewer.allowAllWhenEmpty === true;

}
