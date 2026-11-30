import { createHash } from 'node:crypto';

export const nodeTags = ['世界观', '价值观', '理想', '当前状态', '目的', '计划'];
export const expiredTag = '过期';
const categoryTags = { personal: '个人状态', environment: '环境状态' };
export function validNodeFilter({ node, expiry = 'all', category = 'all' }) {
  return (node === undefined || nodeTags.includes(node)) && ['all', 'expired', 'current'].includes(expiry)
    && ['all', ...Object.keys(categoryTags)].includes(category);
}
export function matchesNode(row, { node, expiry = 'all', category = 'all' }) {
  const tags = Array.isArray(row.tags) ? row.tags : [];
  return (!node || tags.includes(node))
    && (category === 'all' || tags.includes(categoryTags[category]))
    && (expiry === 'all' || tags.includes(expiredTag) === (expiry === 'expired'));
}
// Stable across re-encoding, restarts and tag edits. Ambiguous legacy identities cannot be edited.
export function memoryKey(row) {
  return createHash('sha256').update(JSON.stringify([row.admissionId, row.id, row.from, row.at, row.text, row.source])).digest('hex');
}
export function withExpiry(tags, expired) {
  const next = (tags || []).filter(tag => tag !== expiredTag);
  if (expired) {
    // Keep the mandatory origin pair at its positions. Expiry leads the display tags.
    const at = next[0]?.startsWith('platform:') && next[1]?.startsWith('scene:') ? 2 : 0;
    next.splice(at, 0, expiredTag);
  }
  return next;
}
