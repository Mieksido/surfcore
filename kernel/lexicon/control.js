/** 词库管理用例：审核必须基于所见快照，保存失败回退；不认识HTTP或界面。 */
import { createHash } from 'node:crypto';

const fail = (code, message, hint, retryable = true) => ({ ok: false, error: { code: 'lexicon.' + code, message, hint, retryable } });
const revisionOf = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clone = (value) => structuredClone(value);
export function createLexiconControl({ getKernel } = {}) {
  const stopped = () => fail('kernel.stopped', '内核尚未启动', '请返回内核页启动内核，成功后回到词库刷新');
  function write(action, body = {}) {
    const kernel = getKernel(); if (!kernel) return stopped();
    if (kernel.degraded) return fail('readonly', '词库处于写保护，不能审核', '先处理内核状态文件的错误，再重新启动并刷新；原词库保留');
    const before = clone(kernel.lexicon.snapshot());
    if (typeof body.revision !== 'string' || body.revision !== revisionOf(before)) return fail('changed', '词库已经变化，本次没有修改', '刷新列表后重新查看这个候选，再决定是否学习');
    const word = typeof body.word === 'string' ? body.word.trim() : '';
    if (!word || word.length > 24) return fail('word', '词语不能为空且最多24个字', '从候选列表重新选择词语', false);
    if (!before.candidates.some((item) => item.word === word)) return fail('candidate.missing', '这个词已不在待学习列表中', '刷新查看是否已经审核，不重复提交');
    const meaning = typeof body.meaning === 'string' ? body.meaning.trim() : '';
    if (action === 'confirm' && (!meaning || meaning.length > 120 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(meaning))) {
      return fail('meaning', '请填写1到120字的词语含义，不含控制字符', '说明这个词在当前语境下是什么意思，再确认学习', false);
    }
    try {
      if (action === 'confirm') kernel.lexicon.confirm({ word, meaning });
      else kernel.lexicon.reject(word);
      if (action === 'confirm' && (!kernel.lexicon.lookup(word) || before.confirmed.some((item) => !kernel.lexicon.lookup(item.word)))) {
        kernel.lexicon.restore(before);
        return fail('capacity', '词库已达到保留上限，本次没有学习或移除已有词条', '候选已保留；先整理已学会词条或调整词库容量，再重新审核', false);
      }
      const saved = kernel.save({ incremental: true });
      if (!saved || saved.ok === false || kernel.degraded) throw Error('not-saved');
    } catch {
      kernel.lexicon.restore(before);
      return fail('save.failed', '审核结果没有保存，词库已恢复原样', '检查磁盘空间、写锁与内核状态；处理后刷新再审核');
    }
    return { ok: true, data: { word, action, revision: revisionOf(kernel.lexicon.snapshot()), counts: kernel.lexicon.stats() } };
  }
  return {
    list({ section = 'pending', q = '', cursor = '', limit = 25 } = {}) {
      const kernel = getKernel(); if (!kernel) return stopped();
      if (!['pending', 'confirmed'].includes(section) || typeof q !== 'string' || q.length > 80
        || !Number.isInteger(Number(limit)) || Number(limit) < 1 || Number(limit) > 50) return fail('query', '词库查询参数无效', '使用待学习或已学会列表，每页1到50项、搜索词最多80字', false);
      const snapshot = clone(kernel.lexicon.snapshot()), revision = revisionOf(snapshot); let offset = 0;
      if (cursor) {
        try {
          if (typeof cursor !== 'string' || cursor.length > 2048) throw Error('cursor');
          const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
          if (parsed.revision !== revision || parsed.section !== section || parsed.q !== q || !Number.isSafeInteger(parsed.offset) || parsed.offset < 0) throw Error('changed');
          offset = parsed.offset;
        } catch { return fail('cursor.changed', '词库或筛选条件已变化，不能继续旧页', '刷新列表，从第一页重新查看'); }
      }
      const rows = (section === 'pending' ? snapshot.candidates : snapshot.confirmed)
        .filter((item) => !q || [item.word, item.meaning, item.context].some((v) => String(v || '').toLocaleLowerCase().includes(q.toLocaleLowerCase())))
        .sort((a, b) => (b.hits || b.count || 0) - (a.hits || a.count || 0) || String(a.word).localeCompare(String(b.word)));
      if (offset > rows.length) return fail('cursor.changed', '这一页已不存在', '刷新列表，从第一页重新查看');
      const end = offset + Number(limit);
      return { ok: true, data: { section, items: rows.slice(offset, end), total: rows.length, counts: kernel.lexicon.stats(), revision,
        writable: !kernel.degraded, nextCursor: end < rows.length ? Buffer.from(JSON.stringify({ revision, section, q, offset: end })).toString('base64url') : null } };
    },
    confirm(body) { return write('confirm', body); },
    reject(body) { return write('reject', body); },
  };
}
