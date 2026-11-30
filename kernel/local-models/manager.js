/** 本地模型的独立安装、持久后台操作和受控进程；不覆盖旧版本。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { isDeepStrictEqual } from 'node:util';
import { localPackageFailure } from './errors.js';
import { createModelArtifact, localModelPath } from './artifact.js';
import { createLocalModelRuntime, localFreePort, localPortOpen } from './runtime.js';

export function createLocalModels(spec, { dir, store, runtime = createLocalModelRuntime(spec), WorkerImpl = Worker,
  detachProfile, freePort = localFreePort, portOpen = localPortOpen, now = () => Date.now() }) {
const failure = localPackageFailure(spec), { plainPath } = createModelArtifact(spec);
const idValid = v => typeof v === 'string' && new RegExp('^' + spec.modelPrefix + '[a-f0-9-]{36}$').test(v);
const opValid = v => typeof v === 'string' && new RegExp('^' + spec.operationPrefix + '[a-f0-9-]{36}$').test(v);
const keyValid = v => typeof v === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(v);
const terminal = ['done', 'failed', 'cancelled', 'unknown'];
const stages = ['queued', 'checking', 'extracting', 'verifying', 'registering', 'starting', 'stopping', 'recovering', 'done'];
const corrupt = () => failure('models.corrupt', '本地' + spec.label + '模型登记无法可靠读取或保存', '保留local-models.json、备份和imports目录，检查磁盘/权限或从已核对备份恢复；不会当作空库覆盖');
const bounded = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n && !/[\x00-\x1f]/.test(v);
const httpPath = v => bounded(v, 200) && /^\/(?!\/)/.test(v) && !/[?#\\]/.test(v) && !v.split('/').some(p => p === '.' || p === '..');
function registryValid(data) {
  return data?.version === 1 && Array.isArray(data.models) && data.models.length <= 100 && Array.isArray(data.operations) && data.operations.length <= 200
    && new Set(data.models.map(m => m?.id)).size === data.models.length && data.models.every(m => idValid(m?.id)
      && bounded(m.label, 100) && bounded(m.model, 200)
      && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(m.packageId) && bounded(m.version, 80) && /^[a-f0-9]{64}$/.test(m.digest)
      && localModelPath(m.root) && new RegExp('^imports/' + spec.operationPrefix + '[a-f0-9-]{36}/assets(?:/[^/]+)?$').test(m.root)
      && Array.isArray(m.licenses) && m.licenses.length > 0 && m.licenses.length <= 32 && m.licenses.every(l => bounded(l.name, 100) && bounded(l.spdx, 100))
      && Number.isFinite(m.createdAt) && (!m.lease || (Number.isSafeInteger(m.lease.port) && m.lease.port > 0 && m.lease.port <= 65535
        && (m.lease.pid === null || (Number.isSafeInteger(m.lease.pid) && m.lease.pid > 0))
        && /^[a-f0-9-]{36}$/.test(m.lease.instance) && /^[a-f0-9]{64}$/.test(m.lease.apiKey)
        && httpPath(m.lease[spec.endpointField]) && httpPath(m.lease.healthPath))))
    && new Set(data.operations.map(j => j?.jobId)).size === data.operations.length
    && new Set(data.operations.map(j => j?.requestKey)).size === data.operations.length
    && data.operations.every(j => opValid(j?.jobId) && keyValid(j.requestKey) && /^[a-f0-9]{64}$/.test(j.fingerprint)
      && ['import', 'start', 'stop', 'recover', 'detach'].includes(j.kind) && ['queued', 'running', ...terminal].includes(j.state)
      && stages.includes(j.stage) && (j.modelId === null || idValid(j.modelId)) && Number.isFinite(j.createdAt) && Number.isFinite(j.updatedAt)
      && typeof j.cancellable === 'boolean' && (j.error === null || (bounded(j.error?.code, 100) && bounded(j.error.message, 500) && bounded(j.error.hint, 1000) && typeof j.error.retryable === 'boolean'))
      && Number.isSafeInteger(j.progress) && j.progress >= 0 && Number.isSafeInteger(j.total) && j.total >= 0);
}

  let active = null, closing = false, closeFlight = null, broken = false, releasePending = false;
  // 仅本实例确认退出的凭据；不跨重启接管旧进程，也不清除后来替换的登记。
  const stoppedLeases = new Map();
  const stopFailure = () => failure('model.stop', '本地模型停止未能完整确认', '刷新后重试停止；保留模型登记，不要重复启动', true);
  const cleanupFailure = () => failure('model.cleanup', '停止清理或模型登记尚未完成核对或保存', '检查磁盘及写入权限后重试停止；登记身份变化时先核对遗留记录', true);
  function release() {
    try { releasePending = store.releaseLock()?.ok !== true; } catch { releasePending = true; }
    return !releasePending;
  }
  function read() {
    if (broken) throw Error('broken');
    if (active) return active.data;
    const out = store.readJsonChecked('local-models');
    if (out.reason === 'missing') return { version: 1, models: [], operations: [] };
    if (!out.ok || !registryValid(out.value)) throw Error('registry'); return out.value;
  }
  function write(data) { store.writeJson('local-models', data); }
  function publicOperation(job) {
    const running = active?.jobId === job.jobId;
    return { jobId: job.jobId, requestKey: job.requestKey, kind: job.kind, modelId: job.modelId,
      state: !running && !terminal.includes(job.state) ? 'unknown' : job.state, stage: job.stage, progress: job.progress, total: job.total,
      active: running, cancellable: running && job.cancellable && Atomics.load(active.control, 0) === 0,
      createdAt: job.createdAt, updatedAt: job.updatedAt, error: !running && !terminal.includes(job.state)
        ? failure('model.interrupted', '上次模型操作结果尚未确认', '核对模型列表和隔离材料；没有自动重复导入或启动', true).error : job.error || null };
  }
  function publicModel(m) {
    const state = runtime.state(m.id) || (m.lease ? 'unknown' : 'installed');
    return { id: m.id, packageId: m.packageId, label: m.label, model: m.model, version: m.version, licenses: m.licenses,
      state, owned: runtime.owns(m.id), recoveryRequired: Boolean(m.lease && !runtime.owns(m.id)), createdAt: m.createdAt };
  }
  function update(patch, changeModels) {
    const candidate = structuredClone(active.data), job = candidate.operations.find(j => j.jobId === active.jobId);
    Object.assign(job, patch, { updatedAt: now() }); changeModels?.(candidate.models);
    write(candidate); active.data = candidate; return job;
  }
  async function worker(kind, details) {
    return new Promise(resolve => {
      let result = null, persisted = 0, stage = '';
      const thread = new WorkerImpl(new URL('./worker.js', import.meta.url), { workerData: { spec, kind, ...details, control: active.control.buffer } });
      active.worker = thread;
      thread.on('message', message => {
        if (message.result) result = message.result;
        if (message.progress && !broken) {
          const p = message.progress;
          if (!stages.includes(p.stage) || !Number.isSafeInteger(p.done) || !Number.isSafeInteger(p.total) || p.done < 0 || p.total < 0) return;
          try {
            if (stage !== p.stage || now() - persisted > 750 || p.done === p.total) {
              stage = p.stage; persisted = now(); update({ stage: p.stage, progress: p.done, total: p.total });
            }
          } catch { broken = true; Atomics.store(active.control, 0, 1); }
        }
      });
      thread.once('error', () => { result = null; });
      thread.once('exit', code => { active.worker = null; resolve(code === 0 && result ? result
        : failure('model.worker', '后台校验线程中断，结果未知', '保留模型包及隔离材料，刷新核对后再操作', true)); });
    });
  }
  async function perform(job, payload) {
    const check = () => { if (Atomics.load(active.control, 0) === 1) throw Object.assign(Error('cancelled'), { result: failure('model.cancelled', '模型操作已取消', '源包、旧模型与隔离材料保留', true) }); };
    check(); update({ state: 'running', stage: 'checking' });
    if (job.kind === 'import') {
      plainPath(dir);
      const workspace = path.join(dir, 'imports', job.jobId); fs.mkdirSync(workspace, { recursive: true }); plainPath(workspace);
      // 登记与快照均持有同一写锁，直到导入结束。
      const installed = spec.uniquePackageVersion ? active.data.models.map(({ packageId, version }) => ({ packageId, version })) : undefined;
      const checked = await worker('import', { sourceZip: payload.sourceZip, workspace, installed });
      if (!checked.ok) {
        // 预检未解包时移除空工作目录，有部分材料则保留。
        if (fs.readdirSync(workspace).length === 0) fs.rmdirSync(workspace);
        return checked;
      }
      check();
      if (installed?.some(m => m.packageId === checked.manifest.id && m.version === checked.manifest.version)) return failure('model.already-installed', '这个版本已经导入', '请使用已有模型或选择其他版本。');
      const relative = path.relative(dir, checked.root).replaceAll('\\', '/');
      if (!localModelPath(relative) || !relative.startsWith('imports/' + job.jobId + '/assets')) throw Error('root');
      const model = { id: spec.modelPrefix + randomUUID(), packageId: checked.manifest.id, label: checked.manifest.label, model: checked.manifest.model,
        version: checked.manifest.version, digest: checked.digest, root: relative, licenses: checked.manifest.licenses.map(({ name, spdx }) => ({ name, spdx })), createdAt: now(), lease: null };
      Atomics.store(active.control, 0, 2);
      update({ stage: 'registering', cancellable: false });
      update({ state: 'done', stage: 'done', modelId: model.id, cancellable: false }, models => { models.push(model); });
      return { ok: true, committed: true };
    }
    const model = active.data.models.find(m => m.id === payload.modelId);
    if (!model) return failure('model.missing', '没有找到这个本地模型', '刷新模型列表');
    if (job.kind === 'detach') {
      if (model.lease || runtime.owns(model.id) || stoppedLeases.has(model.id)) {
        return failure('model.busy', '模型仍在运行或停止状态待核对', '先停止模型，核对遗留记录后再解除关联', true);
      }
      // 已持有模块写锁。先清除受管连接，再原子提交登记与回执，重试可安全续做。
      detachProfile?.(model.id);
      update({ state: 'done', stage: 'done', cancellable: false }, models => {
        models.splice(models.findIndex(item => item.id === model.id), 1);
      });
      return { ok: true };
    }
    if (job.kind === 'recover') {
      update({ stage: 'recovering', cancellable: false });
      if (runtime.owns(model.id)) return failure('model.owned', '这个模型仍由当前实例管理', '使用停止按钮，不需要解除遗留记录');
      if (model.lease) {
        let alive = false;
        if (model.lease.pid) { try { process.kill(model.lease.pid, 0); alive = true; } catch (e) { alive = e.code !== 'ESRCH'; } }
        if (alive || await portOpen(model.lease.port)) return failure('model.unconfirmed', '旧进程或服务仍存在，不能解除记录', '在原程序中停止模型后重试；不会根据旧PID杀进程', true);
      }
      update({ state: 'done', stage: 'done', cancellable: false }, models => { models.find(m => m.id === model.id).lease = null; });
      stoppedLeases.delete(model.id);
      return { ok: true, committed: true };
    }
    if (job.kind === 'stop') {
      update({ stage: 'stopping', cancellable: false });
      const stopped = await runtime.stop(model.id); if (!stopped.ok) return stopped;
      stoppedLeases.set(model.id, structuredClone(model.lease));
      update({ state: 'done', stage: 'done', cancellable: false }, models => { models.find(m => m.id === model.id).lease = null; });
      stoppedLeases.delete(model.id);
      return { ok: true, committed: true };
    }
    if (model.lease || runtime.owns(model.id) || stoppedLeases.has(model.id)) return failure('model.process-exists', '模型已有进程或遗留状态待核对', '先停止当前实例的模型；遗留进程请在原程序中核对停止，不能重复启动', true);
    const root = path.join(dir, model.root), checked = await worker('verify', { root });
    if (!checked.ok) return checked; check();
    if (checked.digest !== model.digest || checked.manifest.id !== model.packageId || checked.manifest.model !== model.model) return failure('model.changed', '模型说明已发生变化', '重新导入为独立版本，不直接修改已登记包');
    const lease = { port: await freePort(), instance: randomUUID(), apiKey: randomBytes(32).toString('hex'), pid: null,
      [spec.endpointField]: checked.manifest.runtime[spec.endpointField], healthPath: checked.manifest.runtime.healthPath };
    check(); update({ stage: 'starting', progress: 0, total: 0 }, models => { models.find(m => m.id === model.id).lease = lease; });
    const aborter = new AbortController(); active.aborter = aborter;
    if (Atomics.load(active.control, 0) === 1) aborter.abort();
    const started = await runtime.start({ id: model.id, root, manifest: checked.manifest, lease, signal: aborter.signal,
      work: path.join(dir, 'work', lease.instance), onSpawn: pid => update({}, models => { models.find(m => m.id === model.id).lease.pid = pid; }) });
    active.aborter = null;
    if (!started.ok) {
      if (!runtime.owns(model.id)) update({}, models => { models.find(m => m.id === model.id).lease = null; });
      return started;
    }
    if (runtime.state(model.id) !== 'running') return failure('model.start', '模型在启动确认后退出', '刷新模型状态并检查模型包运行条件', true);
    update({ state: 'done', stage: 'done', cancellable: false }); return { ok: true, committed: true };
  }
  function begin(kind, payload) {
    try {
      if (!keyValid(payload?.requestKey)) return failure('model.request', '缺少有效操作请求键', '刷新页面后提交；同一次操作保留同一个请求键');
      if (kind === 'import' && (typeof payload.sourceZip !== 'string' || payload.sourceZip.length > 4096 || !path.isAbsolute(payload.sourceZip) || /^(?:\\\\|\/\/)/.test(payload.sourceZip) || !/\.zip$/i.test(payload.sourceZip))) return failure('model.source', '需要完整的本机ZIP路径', '填写你已准备好的本地ZIP文件路径；不使用网络共享或自动下载、启动模型');
      if (kind !== 'import' && !idValid(payload.modelId)) return failure('model.id', '模型编号无效', '从已导入模型列表选择');
      if (kind === 'start' && payload.allowExecute !== true) return failure('model.consent', '尚未允许执行模型包内程序', '核对模型包来源，明确允许执行后再启动；导入本身不执行程序');
      if (kind === 'recover' && payload.acknowledgeStopped !== true) return failure('model.confirm', '请先核对旧模型进程已经停止', '确认原模型已停止后再解除记录；插件不会按旧PID终止程序');
      const args = kind === 'import' ? { sourceZip: payload.sourceZip } : { modelId: payload.modelId };
      const fingerprint = createHash('sha256').update(JSON.stringify([kind, args])).digest('hex'), data = read();
      const previous = data.operations.find(j => j.requestKey === payload.requestKey);
      if (previous) return previous.fingerprint === fingerprint ? { ok: true, data: publicOperation(previous), reused: true }
        : failure('model.conflict', '同一请求键对应了不同模型操作', '原操作保留；新操作使用新的请求键');
      if (active || closing || releasePending) return failure('model.busy', '已有模型操作或停止清理尚未结束', '等待当前后台操作完成；清理未完成时重试停止', true);
      if (data.operations.length >= 200 || (kind === 'import' && data.models.length >= 100)) return failure('models.full', '模型或操作记录已达保护上限', '保留现有记录和模型，等待安全归档；不自动删除旧版本或请求键');
      const lock = store.acquireLock(); if (!lock.ok) return failure('model.busy', spec.label + '或模型目录有其他写入者', '等待操作结束；不要手动删除活跃写锁', true);
      let job;
      try {
        const current = read(), repeated = current.operations.find(j => j.requestKey === payload.requestKey);
        if (repeated) { store.releaseLock(); return repeated.fingerprint === fingerprint ? { ok: true, data: publicOperation(repeated), reused: true } : failure('model.conflict', '同一请求键对应了不同操作', '使用新的请求键'); }
        if (current.operations.length >= 200 || (kind === 'import' && current.models.length >= 100)) { store.releaseLock(); return failure('models.full', '记录已达保护上限', '保留现有材料，等待安全归档'); }
        job = { jobId: spec.operationPrefix + randomUUID(), requestKey: payload.requestKey, fingerprint, kind, modelId: args.modelId || null,
          state: 'queued', stage: 'queued', progress: 0, total: 0, cancellable: !['stop', 'recover', 'detach'].includes(kind), createdAt: now(), updatedAt: now(), error: null };
        current.operations.push(job); write(current);
        active = { jobId: job.jobId, data: current, control: new Int32Array(new SharedArrayBuffer(4)), promise: null, worker: null, aborter: null };
      } catch { store.releaseLock(); return corrupt(); }
      const running = active;
      running.promise = Promise.resolve().then(() => perform(job, args)).then(out => {
        if (!out.ok) update({ state: out.error?.code === spec.domain + '.model.cancelled' ? 'cancelled' : 'failed', error: out.error, cancellable: false });
      }).catch(error => {
        try { update({ state: error.result?.error?.code === spec.domain + '.model.cancelled' ? 'cancelled' : 'unknown', error: error.result?.error || corrupt().error, cancellable: false }); }
        catch { broken = true; }
      }).finally(() => { release(); if (active === running) active = null; });
      return { ok: true, data: publicOperation(job) };
    } catch { return corrupt(); }
  }
  const api = {
    get busy() { return Boolean(active || closing || releasePending); },
    status() { try { const data = read(); return { ok: true, data: { items: data.models.map(publicModel), operations: data.operations.slice().reverse().map(publicOperation), busy: api.busy } }; } catch { return corrupt(); } },
    import: body => begin('import', body), start: body => begin('start', body), stop: body => begin('stop', body), recover: body => begin('recover', body), detach: body => begin('detach', body),
    cancel(body) {
      if (!opValid(body?.operationId)) return failure('model.operation', '操作编号无效', '刷新操作列表');
      if (!active || active.jobId !== body.operationId) return api.status();
      const job = active.data.operations.find(j => j.jobId === active.jobId);
      if (!job.cancellable || Atomics.compareExchange(active.control, 0, 0, 1) === 2) return failure('model.committing', '操作正处于不能取消的提交或停止阶段', '等待该阶段结束，不要关闭后端');
      active.aborter?.abort(); return api.status();
    },
    connection(modelId) {
      try {
        const model = read().models.find(m => m.id === modelId);
        if (closing || releasePending || stoppedLeases.has(modelId) || !model?.lease || runtime.state(modelId) !== 'running') return failure('model.not-running', '所选本地模型尚未由本实例确认就绪', '先启动已导入模型并确认就绪，再选用；重启后的遗留记录需核对');
        const l = model.lease;
        return { ok: true, profile: { managedModelId: model.id, model: model.model, endpoint: `http://127.0.0.1:${l.port}${l[spec.endpointField]}`, apiKey: l.apiKey, ...spec.connectionFields } };
      } catch { return corrupt(); }
    },
    async verify(profile, signal) {
      const connection = api.connection(profile.managedModelId);
      return Boolean(connection.ok && ['endpoint', 'model', 'apiKey'].every(k => connection.profile[k] === profile[k]) && await runtime.verify(profile.managedModelId, signal));
    },
    async wait() { await active?.promise; return api.status(); },
    close() {
      if (closeFlight) return closeFlight;
      closing = true;
      closeFlight = Promise.resolve().then(async () => {
        const errors = [];
        const pending = active;
        if (pending) {
          try { Atomics.compareExchange(pending.control, 0, 0, 1); pending.aborter?.abort(); await pending.promise; }
          catch { errors.push(stopFailure()); }
        }
        if (releasePending && !release()) errors.push(cleanupFailure());
        try { read(); } catch { errors.push(corrupt()); }
        for (const id of runtime.ids()) {
          let expected = null;
          try { expected = structuredClone(read().models.find(m => m.id === id)?.lease ?? null); } catch { /* 无身份时仍停止自有句柄，但不猜测登记。 */ }
          try {
            const stopped = await runtime.stop(id);
            if (!stopped?.ok) { errors.push(stopped?.error ? stopped : stopFailure()); continue; }
            stoppedLeases.set(id, expected);
          } catch { errors.push(stopFailure()); }
        }
        // 退出确认和磁盘保存分开：重试不再停进程，只补完全相同登记的清理。
        for (const [id, expected] of stoppedLeases) {
          let locked = false, saved = false;
          try {
            if (releasePending) { errors.push(cleanupFailure()); break; }
            locked = store.acquireLock()?.ok === true;
            if (!locked) { errors.push(cleanupFailure()); continue; }
            const data = read(), model = data.models.find(m => m.id === id);
            if (!model || (model.lease && (!expected || !isDeepStrictEqual(model.lease, expected)))) { errors.push(cleanupFailure()); continue; }
            if (model.lease) { model.lease = null; write(data); }
            saved = true;
          } catch { errors.push(cleanupFailure()); }
          finally {
            if (locked && !release()) errors.push(cleanupFailure());
            if (saved && !releasePending) stoppedLeases.delete(id);
          }
        }
        return errors[0] || { ok: true };
      }).catch(() => stopFailure()).finally(() => { closing = false; closeFlight = null; });
      return closeFlight;
    },
  };
  return api;
}
