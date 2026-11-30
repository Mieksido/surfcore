/** 表达内部的生图用例：持久任务、单写者、明确恢复；没有自动重新生成。 */
import { randomUUID } from 'node:crypto';
import { createImageRepository, publicImageConfig, configIdentity, failure } from './config.js';
import { imageRequest, requestDigest, requestKeyValid, jobIdValid, matchesImageSelection, imageProtocolSizeValid } from './schema.js';
import { createImageTransport } from './transport.js';
import { createImageResults, decodeImageBase64 } from './results.js';
import { createImageModels } from './models.js';

function problem(code) {
  const messages = {
    'image.config.corrupt': ['生图配置损坏，已拒绝覆盖', '保留原文件，从已核对的备份恢复配置'],
    'image.jobs.corrupt': ['生图任务记录损坏，已拒绝覆盖', '保留任务和结果目录，核对备份后恢复，勿重新提交同一生成请求'],
    'image.archive.corrupt': ['生图历史记录损坏，已停止归档和新请求', '保留历史、活动任务和结果目录；核对备份后恢复，不要重提旧请求'],
    'image.archive.conflict': ['生图历史与活动记录编号冲突，已停止写入', '保留全部文件并核对任务编号和备份；不要手动删除或重新生成'],
    'image.archive.write-failed': ['生图任务历史归档未能写入，任务和图片均已保留', '检查磁盘空间与写入权限；刷新后系统会继续核对归档进度'],
    'image.kernel.stopped': ['记忆未运行或处于写保护，图片暂不能存入图储', '返回内核页→设置齿轮→勾选启动记忆→保存并启动；已生成结果只需继续保存'],
    'image.pictures.full': ['图储已满，生成结果保留在暂存区', '整理收藏容量后继续保存，勿再次生成'],
    'image.download.blocked': ['结果下载地址未获允许', '核对任务显示的下载域名，加入此来源的downloadOrigins后继续取回结果'],
    'image.result.invalid': ['图片结果不完整、格式或校验无效', '保留任务与暂存文件核对；不会自动重新生成'],
    'image.response.invalid': ['服务端未返回唯一完整的图片结果', '保留原任务并核对接口协议与结果；不会自动重新生成'],
    'image.size.unsupported': ['当前图文异步接口不支持所选尺寸，尚未生成', '请选择1280×1280尺寸后提交；其它协议的尺寸选择不变'],
    'image.provider.rejected': ['生成服务未确认成功', '检查模型、接口协议和服务商任务记录；不会自动重发生成请求'],
    'image.provider.task-failed': ['服务端任务报告失败或取消', '查看服务商任务及用量记录；如确需重新生成，请发起新任务'],
    'image.provider.task-unknown': ['服务端任务状态未知', '保留任务，稍后继续查询；不要重复生成'],
    'image.wait.stopped': ['已停止本机等待，远程任务可能仍在运行和计费', '有任务编号时可继续查询；结果未知时先核对服务端记录'],
    'image.wait.timeout': ['等待超时，生成结果尚未确认', '有任务编号时继续查询；没有编号时先核对服务端记录，避免重复付费'],
    'image.save.failed': ['本机保存未确认成功，已保留能取得的结果', '检查磁盘和写入权限后继续保存，不要重新生成'],
    'image.model.not-running': ['所选本地模型尚未确认就绪', '在本地模型包中启动并选用模型，再生成图片'],
    'image.model.identity': ['本地模型服务身份无法确认，尚未提交生成', '核对模型状态，重新启动并选用；不会转用其他服务'],
  };
  const known = messages[code] ? code : 'image.request.unknown';
  const [message, hint] = messages[known] ?? ['请求结果未知', '保留当前任务并核对服务端记录；不会自动重发生成请求'];
  return { code: known, message, hint, retryable: !['image.config.corrupt', 'image.jobs.corrupt', 'image.archive.corrupt', 'image.archive.conflict', 'image.result.invalid'].includes(known) };
}
const caught = error => ({ ok: false, error: problem(error?.code) });
const fail = (code, message, hint, retryable = false) => failure(code, message, hint, retryable);

export function createImageGenerationControl({ dir, getKernel, transport = createImageTransport(), now = () => Date.now(), modelOptions = {} }) {
  const repo = createImageRepository({ dir });
  const models = createImageModels({ ...modelOptions, dir, store: repo.store, now, detachProfile: repo.detachProfile });
  const results = createImageResults({ dir, getKernel });
  let flight = null, draining = false, closeFlight = null;
  // 只读查询不恢复/提交任务；旧进程的进行中状态投影成待恢复或未知。
  function view(job) {
    const active = flight?.job.jobId === job.jobId;
    let state = job.state, resumable = false, error = job.errorCode ? problem(job.errorCode) : null;
    if (!active && !['done', 'failed'].includes(state)) {
      let staged = null;
      try { staged = results.inspect(job); } catch { error = problem('image.result.invalid'); }
      state = staged || job.result ? 'awaiting_save' : job.taskId || job.resultUrl || !job.dispatched ? 'paused' : 'unknown';
      resumable = Boolean(staged || job.result || job.taskId || job.resultUrl || !job.dispatched);
      if (state === 'unknown' && !error) error = problem('image.request.unknown');
    }
    const usage = Object.fromEntries(Object.entries(job.usage ?? {}).filter(([k, v]) => ['image_count', 'input_tokens', 'output_tokens', 'total_tokens'].includes(k) && Number.isFinite(v) && v >= 0));
    return { jobId: job.jobId, requestKey: job.requestKey, source: job.source, model: job.model, actualModel: job.actualModel ?? null,
      title: job.request.title, state, active, canResume: !active && resumable, createdAt: job.createdAt, updatedAt: job.updatedAt,
      usage: Object.keys(usage).length ? usage : null, output: job.output ? { mediaId: job.output.mediaId, pictureId: job.output.pictureId, duplicate: job.output.duplicate === true } : null,
      error, ...(job.downloadOrigin ? { downloadOrigin: job.downloadOrigin } : {}) };
  }
  function writable() { const k = getKernel(); return k && !k.degraded && !draining; }
  function readJobs() {
    const rows = repo.jobs();
    return flight ? rows.map(j => j.jobId === flight.job.jobId ? flight.job : j) : rows;
  }
  function locked(action) {
    if (flight || draining || models.busy) return fail('busy', '已有生图或模型操作正在处理', '等待当前操作完成，或停止本机等待后再操作', true);
    const lock = repo.store.acquireLock();
    if (!lock.ok) return fail('busy', '另一个进程正在处理生图任务', '等待原进程结束，不要删除活跃写入锁', true);
    try { repo.archive.recover(); return action(); } catch (e) { return caught(e); } finally { if (!flight) repo.store.releaseLock(); }
  }
  function launch(job, rows, cfg) {
    const controller = new AbortController();
    const running = { job, controller, promise: null }; flight = running;
    const persist = patch => { Object.assign(job, patch, { updatedAt: now() }); repo.writeJobs(rows); };
    const onUsage = usage => { if (Object.keys(usage ?? {}).length) persist({ usage }); };
    running.promise = Promise.resolve().then(async () => {
      const timer = setTimeout(() => controller.abort('timeout'), cfg.timeoutMs);
      try {
        const staged = results.inspect(job);
        if (staged) persist({ result: staged, state: 'awaiting_save' });
        if (!job.result) {
          let value;
          if (!job.dispatched) {
            controller.signal.throwIfAborted();
            const verified = !cfg.managedModelId || await models.verify(cfg, controller.signal);
            controller.signal.throwIfAborted();
            if (!verified) throw Object.assign(Error('model-identity'), { code: 'image.model.identity', definitive: true });
            // 此行必须在POST之前刷盘；中断后宁可未知，也绝不重复付费请求。
            persist({ dispatched: true, state: 'submitting', errorCode: null });
            value = await transport.submit(cfg, job.request, { signal: controller.signal, onUsage,
              onTask: taskId => persist({ taskId, state: 'polling' }) });
          }
          if (!value && !job.resultUrl && job.taskId) {
            persist({ state: 'polling' });
            value = await transport.poll(cfg, job.taskId, { signal: controller.signal, onUsage });
          }
          if (value) {
            const metadata = { actualModel: value.actualModel ?? job.actualModel,
              ...(value.usage && Object.keys(value.usage).length ? { usage: value.usage } : {}) };
            // 先保留服务已经回报的信息；即使图片本身无效，错误落盘也不能丢掉它。
            Object.assign(job, metadata);
            if (value.url) {
              if (typeof value.url !== 'string' || value.url.length > 8192 || !/^https?:\/\//.test(value.url)) throw Object.assign(Error('url'), { code: 'image.result.invalid' });
              persist({ ...metadata, resultUrl: value.url, state: 'downloading' });
            } else {
              // 完整图片先落既有暂存文件；任务信息写失败不能丢掉已完成的推理。
              const result = results.stage(job, decodeImageBase64(value.base64));
              persist({ ...metadata, result, state: 'awaiting_save' });
            }
          }
          if (!job.result && job.resultUrl) {
            persist({ state: 'downloading' });
            const bytes = await transport.download(cfg, job.resultUrl, { signal: controller.signal });
            persist({ result: results.stage(job, bytes), state: 'awaiting_save' });
          }
        }
        if (!job.result) throw Object.assign(Error('unknown'), { code: 'image.request.unknown' });
        persist({ state: 'saving', errorCode: null });
        const output = results.collect(job);
        persist({ output, state: 'done', errorCode: null, resultUrl: null, downloadOrigin: null });
      } catch (error) {
        let code = error.code;
        if (controller.signal.aborted) code = controller.signal.reason === 'timeout' ? 'image.wait.timeout' : 'image.wait.stopped';
        else if (!String(code ?? '').startsWith('image.')) code = job.result ? 'image.save.failed' : 'image.request.unknown';
        let hasResult = Boolean(job.result);
        try { const staged = results.inspect(job); if (staged) { job.result = staged; hasResult = true; } } catch { code = 'image.result.invalid'; }
        const state = hasResult ? 'awaiting_save' : error.definitive ? 'failed' : job.taskId || job.resultUrl || !job.dispatched ? 'paused' : 'unknown';
        const origin = error.downloadOrigin;
        try { persist({ state, errorCode: problem(code).code, ...(typeof origin === 'string' && /^https?:\/\//.test(origin) ? { downloadOrigin: origin } : {}) }); }
        catch { Object.assign(job, { state, errorCode: 'image.save.failed', updatedAt: now() }); }
      } finally {
        clearTimeout(timer); repo.store.releaseLock(); if (flight === running) flight = null;
      }
    });
  }
  const api = {
    status() {
      try {
        const cfg = repo.config(); repo.jobs(); const selected = cfg[cfg.source], connection = selected.managedModelId ? models.connection(selected.managedModelId) : null;
        return { ok: true, data: { config: publicImageConfig(cfg), activeJobId: flight?.job.jobId ?? null, writable: Boolean(writable()),
          managedReady: !selected.managedModelId || Boolean(connection?.ok && ['endpoint', 'model', 'apiKey'].every(k => connection.profile[k] === selected[k])) } };
      }
      catch (e) { return caught(e); }
    },
    jobs() { try { const state = repo.archive.summary(); return { ok: true, data: { items: state.items.map(j => j.jobId === flight?.job.jobId ? flight.job : j).reverse().map(view), archivedCount: state.archivedCount } }; } catch (e) { return caught(e); } },
    archivedJobs(options = {}) {
      try { const out = repo.archive.list(options); return { ...out, data: { ...out.data, items: out.data.items.map(job => ({ ...view(job), archivedAt: job.archivedAt })) } }; }
      catch (e) {
        if (e?.code === 'image.archive.corrupt' || e?.code === 'image.archive.conflict') {
          return { ok: false, error: problem(e.code) };
        }
        return fail(e?.code === 'image.archive.write-failed' ? 'archive.write-failed' : 'request.invalid',
          e?.code === 'image.archive.write-failed' ? '历史归档恢复时写入失败，任务和结果均已保留' : '历史任务分页参数无效',
          e?.code === 'image.archive.write-failed' ? '检查磁盘空间与权限，刷新后继续核对历史进度' : '使用非负偏移量和1到100条的页大小', true);
      }
    },
    configure(patch) { return locked(() => { repo.jobs(); return repo.configure(patch); }); },
    waitForSelected() { return models.wait(); },
    models() { return models.status(); },
    importModel(body) { return flight || draining ? fail('busy', '生图仍在处理', '先等待任务结束', true) : models.import(body); },
    startModel(body) { return flight || draining ? fail('busy', '生图仍在处理', '先等待任务结束', true) : models.start(body); },
    stopModel(body) { return flight || draining ? fail('busy', '生图仍在处理', '先等待任务结束或停止本机等待', true) : models.stop(body); },
    detachModel(body) { return flight || draining ? fail('busy', '生图仍在处理', '先等待任务结束', true) : models.detach(body); },
    recoverModel(body) { return flight || draining ? fail('busy', '生图仍在处理', '先等待任务结束', true) : models.recover(body); },
    cancelModel(body) { return models.cancel(body); },
    useModel(body) { return locked(() => { const connection = models.connection(body?.modelId); return connection.ok ? repo.configure({ source: 'local', local: connection.profile }) : connection; }); },
    async waitModels() { return models.wait(); },
    submit(body) {
      try {
        const request = imageRequest(body);
        if (!request || !requestKeyValid(body.requestKey)) return fail('request.invalid', '生图参数或请求键无效', '填写描述（最多4000字）、尺寸和唯一请求键；同一次操作始终使用同一个请求键');
        const cfg = repo.config(), source = body.source ?? cfg.source;
        if (!['local', 'provider'].includes(source)) return fail('source.invalid', '模型来源无效', '选择本地或服务商');
        const hash = requestDigest(source, request);
        const previous = repo.archive.findRequest(body.requestKey)?.job;
        if (previous) return previous.requestHash === hash ? { ok: true, data: view(previous), reused: true }
          : fail('request.conflict', '同一个请求键对应了不同参数', '原任务保留；新操作需要新的请求键');
        return locked(() => {
          const current = repo.config(), profile = current[source];
          const repeated = repo.archive.findRequest(body.requestKey)?.job;
          if (repeated) return repeated.requestHash === hash ? { ok: true, data: view(repeated), reused: true }
            : fail('request.conflict', '同一个请求键对应了不同参数', '原任务保留；新操作需要新的请求键');
          if (!writable()) return { ok: false, error: problem('image.kernel.stopped') };
          if (body.expectedSelection !== undefined && !matchesImageSelection(body.expectedSelection, current, source))
            return fail('config.changed', '当前生图模型选择已改变，这次尚未提交生成', '刷新模型与任务，确认现在的模型后再点击生成；已填写的描述会保留', true);
          if (!profile.endpoint || !profile.model) return fail('config.missing', '尚未配置所选生图模型', '保存对应本地或服务商的模型与接口配置');
          if (!imageProtocolSizeValid(profile.protocol, request.size)) return { ok: false, error: problem('image.size.unsupported') };
          if (profile.managedModelId) { const ready = models.connection(profile.managedModelId); if (!ready.ok) return ready;
            if (!['endpoint', 'model', 'apiKey'].every(k => ready.profile[k] === profile[k])) return { ok: false, error: problem('image.model.identity') }; }
          let rows = repo.archive.activeJobs();
          if (rows.length >= 200) {
            repo.archive.archiveEligible(job => {
              if (job.state === 'done' && job.output) return true;
              if (job.state !== 'failed' || job.result || job.resultUrl || job.taskId || job.dispatched) return false;
              try { return !results.inspect(job); } catch { return false; }
            }, { limit: 200 });
            rows = repo.archive.activeJobs();
          }
          if (rows.length >= 200) return fail('jobs.full', '生图活动任务已满，新请求尚未发送', '已安全归档可移出的完成项；未知结果、未收录图片和其他待处理项仍保留。请先核对这些任务或备份后处理');
          const job = { jobId: 'img_' + randomUUID(), requestKey: body.requestKey, requestHash: hash, source, model: profile.model,
            identity: configIdentity(profile), request, dispatched: false, state: 'queued', createdAt: now(), updatedAt: now() };
          rows.push(job); repo.writeJobs(rows); launch(job, rows, profile);
          return { ok: true, data: view(job), reused: false };
        });
      } catch (e) { return caught(e); }
    },
    resume(body) {
      if (!jobIdValid(body?.jobId)) return fail('job.invalid', '任务编号无效', '从任务列表选择需要继续的任务');
      return locked(() => {
        const rows = repo.archive.activeJobs(), job = rows.find(j => j.jobId === body.jobId);
        if (!job) return fail('job.missing', '找不到这项生图任务', '刷新任务列表');
        const current = view(job); if (job.state === 'done') return { ok: true, data: current, reused: true };
        if (!current.canResume) return fail('job.unknown', '这项任务不能安全地继续', '核对服务端记录；没有任务编号或结果时不能自动重新生成');
        const cfg = repo.config(), profile = cfg[job.source];
        // 图片已经在本机时，保存不依赖原模型仍存在或密钥仍有效。
        const staged = results.inspect(job);
        if (!staged && !job.result && !job.resultUrl && configIdentity(profile) !== job.identity) return fail('config.changed', '原任务使用的模型配置已改变', '恢复原来源的接口/模型/密钥后继续查询；不要把任务转给其他模型');
        launch(job, rows, profile); return { ok: true, data: view(job) };
      });
    },
    async stopWaiting(body) {
      if (!jobIdValid(body?.jobId)) return fail('job.invalid', '任务编号无效', '从任务列表选择任务');
      if (flight?.job.jobId !== body.jobId) {
        try { const job = readJobs().find(j => j.jobId === body.jobId); return job ? { ok: true, data: view(job) } : fail('job.missing', '找不到任务', '刷新任务列表'); }
        catch (e) { return caught(e); }
      }
      const running = flight; running.controller.abort('stopped'); await running.promise;
      return { ok: true, data: view(running.job) };
    },
    close() {
      if (closeFlight) return closeFlight;
      draining = true;
      closeFlight = Promise.resolve().then(async () => {
        const errors = [], failed = () => fail('stop.failed', '生图停止或保存尚未完整确认', '保留原任务及结果；刷新后重试停止，不要重新生成', true);
        const running = flight;
        if (running) { try { running.controller.abort('stopped'); await running.promise; } catch { errors.push(failed()); } }
        try { const result = await models.close(); if (!result?.ok) errors.push(result?.error ? result : failed()); }
        catch { errors.push(failed()); }
        return errors[0] || { ok: true };
      }).finally(() => { draining = false; closeFlight = null; });
      return closeFlight;
    },
    async wait() { await flight?.promise; return api.jobs(); },
  };
  return api;
}
