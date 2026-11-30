/** 任务历史的安全归档原语；只处理给定的内核任务记录，不解释业务。 */
import { createHash } from 'node:crypto';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const plain = value => value && typeof value === 'object' && !Array.isArray(value);

export function createTaskArchive({ store, readJobs, writeJobs, validJob, prefix = 'tasks' }) {
  if (!store || typeof readJobs !== 'function' || typeof writeJobs !== 'function' || typeof validJob !== 'function'
    || !/^[a-z][a-z0-9-]{0,40}$/.test(prefix)) throw new TypeError('task archive dependencies');
  const archiveName = prefix + '-archive', pendingName = prefix + '-archive-pending';
  const failure = suffix => Object.assign(Error(suffix), { code: prefix + '.archive.' + suffix });
  const write = (name, value) => {
    try { return store.writeJson(name, value); }
    catch { throw failure('write-failed'); }
  };

  function readFile(name, empty) {
    const out = store.readJsonChecked(name);
    if (out.reason === 'missing') return empty;
    if (!out.ok) throw failure('corrupt');
    return out.value;
  }
  function validateEntries(value) {
    if (!plain(value) || value.version !== 1 || !Array.isArray(value.items)
      || value.items.some(entry => !plain(entry) || !Number.isFinite(entry.archivedAt) || !validJob(entry.job)
        || entry.checksum !== digest(entry.job))
      || new Set(value.items.map(entry => entry.job.jobId)).size !== value.items.length
      || new Set(value.items.map(entry => entry.job.requestKey)).size !== value.items.length) throw failure('corrupt');
    return value.items;
  }
  function entries() { return validateEntries(readFile(archiveName, { version: 1, items: [] })); }
  function pending() { return validateEntries(readFile(pendingName, { version: 1, items: [] })); }
  function active() {
    const rows = readJobs();
    if (!Array.isArray(rows) || rows.some(row => !validJob(row))) throw failure('corrupt');
    return rows;
  }
  function merged() {
    const rows = active(), archived = entries(), intent = pending();
    const byId = new Map(archived.map(row => [row.job.jobId, row]));
    for (const item of intent) {
      const old = byId.get(item.job.jobId);
      if (old && old.checksum !== item.checksum) throw failure('conflict');
      if (!old) byId.set(item.job.jobId, item);
    }
    const effectiveArchived = new Set(byId.keys());
    const requestKeys = new Set();
    for (const row of rows) {
      const old = byId.get(row.jobId);
      if (old && old.checksum !== digest(row)) throw failure('conflict');
      if (requestKeys.has(row.requestKey)) throw failure('conflict');
      requestKeys.add(row.requestKey);
    }
    for (const item of byId.values()) {
      if (requestKeys.has(item.job.requestKey) && !rows.some(row => row.jobId === item.job.jobId)) throw failure('conflict');
      requestKeys.add(item.job.requestKey);
    }
    return { rows, archive: [...byId.values()].sort((a, b) => b.archivedAt - a.archivedAt), effectiveArchived };
  }
  function recover() {
    let current = merged();
    if (!pending().length) return { ok: true, recovered: 0 };
    const intent = pending(), existing = entries(), byId = new Map(existing.map(row => [row.job.jobId, row]));
    for (const item of intent) {
      const old = byId.get(item.job.jobId);
      if (old && old.checksum !== item.checksum) throw failure('conflict');
      if (!old) { existing.push(item); byId.set(item.job.jobId, item); }
    }
    write(archiveName, { version: 1, items: existing });
    current = merged();
    const intentIds = new Set(intent.map(item => item.job.jobId));
    const next = current.rows.filter(row => !intentIds.has(row.jobId));
    if (next.length !== current.rows.length) {
      try { writeJobs(next); } catch { throw failure('write-failed'); }
    }
    write(pendingName, { version: 1, items: [] });
    return { ok: true, recovered: intent.length };
  }
  function archiveEligible(predicate, { limit = 100 } = {}) {
    if (typeof predicate !== 'function' || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw failure('request');
    recover();
    const rows = active(), existing = entries(), archivedIds = new Set(existing.map(row => row.job.jobId));
    const selected = rows.filter(row => !archivedIds.has(row.jobId) && predicate(row)).slice(0, limit);
    if (!selected.length) return { ok: true, archived: 0 };
    const archivedAt = Date.now(), intent = selected.map(job => ({ archivedAt, job, checksum: digest(job) }));
    write(pendingName, { version: 1, items: intent });
    const oldIds = new Set(existing.map(row => row.job.jobId));
    write(archiveName, { version: 1, items: [...existing, ...intent.filter(row => !oldIds.has(row.job.jobId))] });
    try { writeJobs(rows.filter(row => !selected.some(item => item.jobId === row.jobId))); }
    catch { throw failure('write-failed'); }
    write(pendingName, { version: 1, items: [] });
    return { ok: true, archived: selected.length };
  }
  function list({ offset = 0, limit = 20, filter = () => true } = {}) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || typeof filter !== 'function') throw failure('request');
    const state = merged(), matches = state.archive.filter(row => filter(row.job)), items = matches.slice(offset, offset + limit);
    return { ok: true, data: { items: items.map(row => ({ ...row.job, archivedAt: row.archivedAt })), offset,
      limit, total: matches.length, hasMore: offset + items.length < matches.length } };
  }
  function findRequest(requestKey) {
    const state = merged();
    const found = [...state.rows.map(job => ({ job, archivedAt: null })), ...state.archive]
      .find(row => row.job.requestKey === requestKey);
    return found ?? null;
  }
  return {
    recover, archiveEligible, list, findRequest,
    activeJobs() { const state = merged(); return state.rows.filter(row => !state.effectiveArchived.has(row.jobId)); },
    activeRows() { return merged().rows; },
    archivedCount() { return merged().archive.length; },
    summary() { const state = merged(); return { items: state.rows.filter(row => !state.effectiveArchived.has(row.jobId)), archivedCount: state.archive.length }; },
    all() { const state = merged(); return [...state.archive.map(row => row.job), ...state.rows.filter(row => !state.effectiveArchived.has(row.jobId))]; },
  };
}
