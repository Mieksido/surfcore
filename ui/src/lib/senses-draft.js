/** 感官共用草稿，只活在面板内存中；不含识别正文，不调用后台或持久存储。 */
export function createSensesDraft() {
  let state = { jobs: [], question: '', error: null };
  const listeners = new Set();
  const snapshot = () => ({ ...state, jobs: state.jobs.map(job => ({ ...job, mediaIds: [...job.mediaIds] })) });
  const emit = patch => { state = { ...state, ...patch }; listeners.forEach(fn => fn(snapshot())); };
  const reject = message => { emit({ error: { code: 'senses.draft.selection', message, hint: '刷新识别记录，移除不需要的材料后重新选择', retryable: false } }); return false; };
  return {
    snapshot, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    toggle(job) {
      if (state.jobs.some(old => old.jobId === job?.jobId)) { this.remove(job.jobId); return true; }
      if (!job || !/^sn_[a-f0-9-]{36}$/.test(job.jobId) || job.state !== 'done' || job.active
        || !['vision', 'hearing'].includes(job.kind) || !['local', 'provider'].includes(job.source)
        || typeof job.model !== 'string' || !Number.isFinite(job.createdAt) || !Array.isArray(job.mediaIds)
        || !job.mediaIds.length || job.mediaIds.length > (job.kind === 'vision' ? 4 : 1)
        || job.mediaIds.some(id => !/^m_[a-f0-9]{16}$/.test(id)) || new Set(job.mediaIds).size !== job.mediaIds.length)
        return reject('只能选择材料完整且已完成的识别任务');
      if (state.jobs.length >= 5) return reject('一次最多选择5个识别任务');
      emit({ jobs: [...state.jobs, { jobId: job.jobId, kind: job.kind, source: job.source, model: job.model, createdAt: job.createdAt, mediaIds: [...job.mediaIds] }], error: null });
      return true;
    },
    remove(id) { emit({ jobs: state.jobs.filter(job => job.jobId !== id), error: null }); },
    setQuestion(question) { if (typeof question === 'string') emit({ question: question.slice(0, 2000), error: null }); },
    clear() { emit({ jobs: [], question: '', error: null }); },
  };
}
