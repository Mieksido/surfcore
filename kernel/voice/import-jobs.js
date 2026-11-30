/** 语音导入任务所属内核voice：单任务、耐久状态、线程执行、安全取消。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { writeVoiceConfig } from './config-file.js';

const terminal = new Set(['done', 'failed', 'cancelled', 'unknown']);
const failure = (code, message, hint) => ({ ok: false, error: { code: 'voice-import.' + code, message, hint, retryable: true } });
const normalize = (out) => ({ code: out?.error?.code || out?.code || 'voice-import.failed',
  message: out?.error?.message || (typeof out?.error === 'string' ? out.error : '模型导入未完成'),
  hint: out?.error?.hint || out?.hint || '检查源包和恢复标记后重试', retryable: true });
export function createVoiceImportJobs({ configFile, providersFile, preflight }) {
  const file = path.resolve(configFile) + '.import-jobs.json';
  let jobs = [], loaded = false, broken = false, active = null, closing = false;
  function read() {
    if (loaded) return; loaded = true;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw.version !== 1 || !Array.isArray(raw.jobs) || raw.jobs.length > 100 || raw.jobs.some((j) => !j || typeof j.jobId !== 'string' || !['queued','running','cancel_requested',...terminal].includes(j.state))) throw Error('shape');
      jobs = raw.jobs.map((j) => terminal.has(j.state) ? j : { ...j, state: 'unknown', cancellable: false,
        error: normalize(failure('interrupted', '上次导入未确认结束', '后端已重新加载；检查模型状态及目标旁的恢复标记，不能把旧进度当成功')) });
    } catch (e) { if (e.code !== 'ENOENT') broken = true; }
  }
  function save() { writeVoiceConfig(file, JSON.stringify({ version: 1, jobs })); }
  const publicJob = (j) => { const { requestId, fingerprint, ...rest } = j; return structuredClone(rest); };
  function unavailable() { return failure('journal-bad', '导入任务记录无法读取或保存', '保留任务记录及模型目录，检查权限、磁盘空间或从有效备份恢复'); }
  function update(job, values, persist = true) {
    Object.assign(job, values, { updatedAt: Date.now() });
    if (persist) try { save(); } catch { broken = true; job.state = 'unknown'; job.error = unavailable().error; if (active) Atomics.compareExchange(active.control, 0, 0, 1); }
  }
  function finish(job, out) {
    const error = out?.ok ? null : normalize(out);
    update(job, { state: out?.ok ? 'done' : error.code === 'voice-model.import-cancelled' ? 'cancelled' : 'failed',
      stage: out?.ok ? 'done' : job.stage, result: out?.ok ? out : null, error, cancellable: false, finishedAt: Date.now() });
  }
  const api = {
    get busy() { return active !== null; },
    list() { read(); return broken ? unavailable() : { ok: true, items: jobs.slice().reverse().map(publicJob) }; },
    get(id) { read(); if (broken) return unavailable(); const job = jobs.find((j) => j.jobId === id); return job ? { ok: true, job: publicJob(job) } : failure('missing', '没有找到这个导入任务', '刷新后台任务列表；历史任务最多保留100项'); },
    submit(payload, requestId) {
      read(); if (broken) return unavailable();
      if (!payload?.sourceDir || !payload?.targetDir) return failure('args', '请选择源包和安装目录', '选择完整模型包及独立安装目录');
      if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(requestId)) return failure('request-id', '缺少有效的提交编号', '刷新页面后重新提交');
      const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      const prior = jobs.find((j) => j.requestId === requestId);
      if (prior) return prior.fingerprint === fingerprint ? { ok: true, job: publicJob(prior) } : failure('request-conflict', '同一次提交的内容发生了变化', '重新提交新的导入请求');
      if (active || closing) return failure('busy', '已有导入任务或正在关闭语音', '等待当前任务结束后再导入');
      while (jobs.length >= 100) jobs.shift();
      const job = { jobId: 'voice_' + randomUUID(), requestId, fingerprint, kind: 'voice-import', label: String(payload.model?.label || payload.model?.id || '语音模型').slice(0,80), targetDir: path.resolve(payload.targetDir),
        state: 'queued', stage: 'checking', progress: 0, total: 0, cancellable: true, startedAt: Date.now(), updatedAt: Date.now(), finishedAt: null, result: null, error: null };
      jobs.push(job); try { save(); } catch { jobs.pop(); broken = true; return unavailable(); }
      const control = new Int32Array(new SharedArrayBuffer(4));
      let resolve; const done = new Promise((r) => { resolve = r; }); active = { job, control, done };
      Promise.resolve().then(async () => {
        const snapshot = await preflight();
        if (Atomics.load(control, 0) === 1) { finish(job, { code: 'voice-model.import-cancelled', error: '导入在开始前已取消', hint: '源包与原模型保留' }); return; }
        if (!snapshot.ok) { finish(job, snapshot); return; }
        update(job, { state: 'running' }); if (broken) return;
        await new Promise((complete) => {
          let result = null, persistedAt = 0;
          const worker = new Worker(new URL('./import-worker.js', import.meta.url), { workerData: { configFile: path.resolve(configFile), providersFile: path.resolve(providersFile), payload, snapshot, control: control.buffer } });
          worker.on('message', (message) => {
            if (message.result) result = message.result;
            if (message.progress) {
              const p = message.progress; const persist = Date.now() - persistedAt > 1000 || p.stage !== job.stage;
              if (persist) persistedAt = Date.now();
              if (!broken) update(job, { stage: p.stage, progress: p.progress, total: p.total, cancellable: p.cancellable && Atomics.load(control,0) === 0 }, persist);
            }
          });
          worker.once('error', () => { result = null; });
          worker.once('exit', (code) => {
            if (!broken) {
              if (code === 0 && result) finish(job, result);
              else update(job, { state: 'unknown', cancellable: false, finishedAt: Date.now(), error: normalize(failure('worker-exit', '导入执行中断，结果尚未确认', '保留模型目录及恢复标记，检查后再恢复或重新导入')) });
            }
            complete();
          });
        });
      }).catch(() => { if (!broken) finish(job, failure('start-failed', '后台导入未能开始', '检查模型状态和目录后重试')); })
        .finally(() => { active = null; resolve(); });
      return { ok: true, job: publicJob(job) };
    },
    cancel(id) {
      read(); if (!active || active.job.jobId !== id) return api.get(id);
      const previous = Atomics.compareExchange(active.control, 0, 0, 1);
      if (previous === 2) return failure('committing', '模型正在完成替换与登记，暂不能取消', '等待此阶段结束；不要关闭后端进程');
      update(active.job, { state: 'cancel_requested', cancellable: false });
      return broken ? unavailable() : { ok: true, job: publicJob(active.job) };
    },
    async drain() { closing = true; if (active) { api.cancel(active.job.jobId); await active.done; } closing = false; },
    async wait() { if (active) await active.done; },
  };
  return api;
}
