/** 编码任务：单次执行、真实进度、有界历史。进程重启后旧任务不冒充完成。 */
import { randomUUID } from 'node:crypto';
import { memoryModelError } from './model-config.js';

export function createMemoryJobs() {
  const jobs = new Map();
  let flight = null;
  let accepting = true;
  let controller = null;
  const copy = (value) => structuredClone(value);
  return {
    get busy() { return flight !== null; },
    get accepting() { return accepting; },
    open() { accepting = true; },
    list() { return { items: [...jobs.values()].reverse().map(copy) }; },
    get(id) { return jobs.has(id) ? { ok: true, data: copy(jobs.get(id)) } : memoryModelError('memory.job-missing', '当前进程没有这个任务', '进程可能已重启；刷新索引状态后再决定是否重试'); },
    submit(kind, work) {
      if (!accepting || flight) return memoryModelError('memory.job.busy', '记忆任务正在运行或内核正在停止', '等待当前任务结束后重试', true);
      while (jobs.size >= 100) jobs.delete(jobs.keys().next().value);
      const job = { jobId: `mem_${randomUUID()}`, kind, state: 'running', progress: 0, total: 0, startedAt: Date.now(), finishedAt: null, error: null };
      jobs.set(job.jobId, job);
      controller = new AbortController();
      const signal = controller.signal;
      flight = Promise.resolve().then(() => work((progress, total, detail = {}) => {
        job.progress = progress; job.total = total;
        for (const key of ['stage', 'modelSpace', 'modelName']) if (detail[key] !== undefined) job[key] = String(detail[key]);
      }, { signal }))
        .then((out) => {
          job.state = out?.ok ? 'done' : 'failed';
          job.result = out?.ok ? out : null;
          job.error = out?.ok ? null : out?.error ?? memoryModelError('memory.job.failed', '记忆任务没有完成', '刷新状态并重试').error;
        }).catch(() => {
          job.state = 'failed';
          job.error = memoryModelError('memory.job.exception', '记忆任务执行失败', '检查模型服务及状态目录后重试', true).error;
        }).finally(() => { job.finishedAt = Date.now(); flight = null; controller = null; });
      return { ok: true, data: copy(job) };
    },
    async drain() { accepting = false; controller?.abort(); if (flight) await flight; },
    async wait() { if (flight) await flight; },
  };
}
