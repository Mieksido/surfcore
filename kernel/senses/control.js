/** 独立感官任务。查询只观察；识别不唤醒大脑、不自动写长期记忆。 */
import { createSenseModels } from './models.js';
import { randomUUID, createHash } from 'node:crypto';
import { createSensesRepository, publicSenses } from './config.js';
import { senseInput, senseJobId, senseMediaId, validResult, digestSense, matchesSenseSelection } from './schema.js';
import { failSense } from './errors.js';
import { createSensesTransport } from './transport.js';
import { inspectSenseAudio } from './audio.js';
import { sniffImageMime } from '../expression/vision.js';
import { readSenseImageCopy } from './image-copy.js';
import { readSenseAudioCopy } from './audio-copy.js';
import { createSenseTaskMedia } from './task-media.js';
import { importSenseVideo, verifySenseVideo } from './video-frames.js';

const unknownError = () => failSense('result.unknown', '识别结果未确认', '先核对服务记录；不会因为刷新、重启或查询而重新调用模型').error;
const memoryUnknown = () => failSense('memory.unknown', '长期记忆收录未确认，已停止重复提交', '点击继续保存到记忆，核对本机凭据并补齐；不会重新识别或重复追加').error;
const stopped = () => failSense('kernel.stopped', '内核记忆尚未运行，暂不能接收识别材料', '返回内核页，打开设置勾选启动记忆，再保存并启动；回来刷新', true);
const caught = error => {
  const code = error?.code === 'senses.config.corrupt' ? 'config.corrupt' : error?.code === 'senses.jobs.corrupt' ? 'jobs.corrupt'
    : /^senses\.archive\.(corrupt|conflict|write-failed|request)$/.test(error?.code ?? '') ? error.code.slice('senses.'.length) : 'save.failed';
  return failSense(code, '感官配置、任务或历史记录暂不可用，原文件已保留', '不要重提可能已发送的请求；核对磁盘空间、写入权限和历史备份后刷新');
};
export function createSensesControl({ dir, getKernel, transport = createSensesTransport(), now = () => Date.now(), modelOptions = {} }) {
  const repo = createSensesRepository({ dir }); let flight = null, closing = false, closeFlight = null;
  const models = Object.fromEntries(['vision', 'hearing'].map(kind => [kind, createSenseModels({ ...modelOptions[kind], kind, dir, store: repo.store, now, detachProfile: id => repo.detachProfile(kind, id) })]));
  const modelsBusy = () => models.vision.busy || models.hearing.busy;
  const badKind = () => failSense('model.kind', '需要选择视觉或听觉模型', '从对应感官页面操作');
  const ready = (kind, profile) => {
    if (!profile.managedModelId) return true;
    const conn = models[kind].connection(profile.managedModelId);
    return conn.ok && ['endpoint', 'model', 'apiKey', 'protocol'].every(key => conn.profile[key] === profile[key]);
  };
  const operation = (name, body) => {
    if (!['vision', 'hearing'].includes(body?.kind)) return badKind();
    if (flight || closing) return failSense('busy', '感官正在识别或停止', '等待任务结束后管理模型', true);
    return models[body.kind][name](body);
  };
  const kernel = () => { const k = getKernel?.(); return k && !k.degraded ? k : null; };
  const taskMedia = createSenseTaskMedia({ getKernel: () => closing ? null : kernel(), findJob: id => repo.archive.all().find(j => j.jobId === id) });
  function view(j) {
    const active = flight?.jobId === j.jobId;
    return { jobId: j.jobId, requestKey: j.requestKey, kind: j.kind, source: j.source, model: j.model,
      mediaIds: [...j.input.mediaIds], createdAt: j.createdAt, updatedAt: j.updatedAt, result: j.result,
      state: !active && ['queued', 'running'].includes(j.state) ? 'unknown' : j.state, active,
      memoryState: j.memoryState === 'saving' ? 'unknown' : j.memoryState,
      error: !active && ['queued', 'running'].includes(j.state) ? unknownError() : j.error };
  }
  function change(jobId, patch) {
    const write = () => {
      const items = repo.jobs(), index = items.findIndex(j => j.jobId === jobId);
      if (index < 0) return failSense('job.missing', '感官任务记录不存在', '保留任务目录并从备份核对');
      items[index] = { ...items[index], ...patch, updatedAt: now() }; repo.writeJobs(items);
      return { ok: true, job: items[index], data: view(items[index]) };
    };
    return flight?.jobId === jobId ? write() : repo.locked(write);
  }
  function materials(k, input) {
    if (!verifySenseVideo(k, input)) throw Error('video-source');
    return input.mediaIds.map(id => {
      const item = k.media.get(id), expected = input.kind === 'vision' ? 'image' : 'audio';
      if (!item || item.kind !== expected) throw Error('media-kind');
      const bytes = k.media.readBytes(id, { maxBytes: expected === 'image' ? 4 * 1024 * 1024 : 8 * 1024 * 1024 });
      const metadata = expected === 'image' ? { mime: sniffImageMime(bytes) } : inspectSenseAudio(bytes);
      if (!bytes || !metadata?.mime || metadata.mime === 'image/bmp') throw Error('media-file');
      return { ...metadata, bytes };
    });
  }
  function launch(job, profile, bytes, access = {}) {
    const current = { jobId: job.jobId, controller: new AbortController(), work: null }; flight = current;
    current.work = Promise.resolve().then(async () => {
      let dispatched = false;
      try {
        current.controller.signal.throwIfAborted();
        const updated = change(job.jobId, { state: 'running' }); if (!updated.ok) return;
        const verified = !profile.managedModelId || await models[job.kind].verify(profile, current.controller.signal);
        current.controller.signal.throwIfAborted();
        if (!verified) {
          change(job.jobId, { state: 'failed', error: failSense('model.identity', '本地模型身份或就绪状态未确认', '刷新模型包列表；启动完成后重新选用；本次没有发送识别材料', true).error }); return;
        }
        access.signal?.throwIfAborted();
        access.assertCurrent?.();
        dispatched = true;
        const out = await transport.recognize({ kind: job.kind, profile, input: job.input, materials: bytes, signal: access.signal ? AbortSignal.any([current.controller.signal, access.signal]) : current.controller.signal });
        if (out?.ok && validResult(out.result)) {
          // 先落可恢复的结果副本；更新任务失败也不需要再次识别。
          const result = { version: 1, jobId: job.jobId, fingerprint: job.fingerprint, result: out.result };
          repo.store.writeJson('result-' + job.jobId, { ...result, checksum: digestSense(result) });
          const saved = change(job.jobId, { state: 'done', result: out.result, error: null }); if (!saved.ok) throw Error('save');
        } else {
          const error = out?.error && /^senses\./.test(out.error.code) ? out.error : unknownError();
          change(job.jobId, { state: out?.unknown || /response\./.test(error.code) ? 'unknown' : 'failed', error });
        }
      } catch {
        const stoppedBeforeSend = !dispatched && current.controller.signal.aborted;
        const error = stoppedBeforeSend ? failSense('request.stopped', '已停止本次识别，材料尚未发送', '如需识别，请明确提交新任务；不会自动重新发送', true).error : unknownError();
        try { change(job.jobId, { state: stoppedBeforeSend ? 'failed' : 'unknown', error }); } catch { /* 遗留running按unknown展示，结果副本仍保留。 */ }
      } finally { if (flight === current) { flight = null; repo.store.releaseLock(); } }
    });
  }
  function storeMemory({ jobId } = {}, recover) {
    if (!senseJobId(jobId)) return failSense('job.invalid', '任务编号无效', '刷新后选择已完成任务');
    if (flight || modelsBusy()) return failSense('busy', '感官仍在识别或管理模型', '等待任务结束后保存记忆', true);
    const k = kernel(); if (!k || closing) return stopped();
    try {
      return repo.locked(() => {
        const items = repo.jobs(), index = items.findIndex(j => j.jobId === jobId); let j = items[index];
        if (!j || j.state !== 'done' || !j.result) return failSense('result.missing', '没有可收录的完整结果', '等待识别完成或恢复已有本机结果');
        if (j.memoryState === 'saved') return { ok: true, data: view(j), reused: true };
        if (j.memoryState !== 'none' && !recover) return { ok: false, error: memoryUnknown() };
        if (recover && j.memoryState === 'none') return failSense('memory.not-started', '此结果尚未请求收录', '请使用保存为私密记忆按钮');
        if (recover && j.memoryProtocol !== 1) return failSense('memory.legacy', '这条旧任务缺少可核对的保存凭据', '保留原件、任务和档案，人工核对后处理；不会冒险重复追加');
        try {
          const refs = j.input.mediaIds.map(id => { const item = k.media.get(id); if (!item) throw Error('original-missing'); return { id, kind: item.kind }; });
          if (j.input.sourceVideoId) { if (!verifySenseVideo(k, j.input)) throw Error('video-source'); refs.push({ id: j.input.sourceVideoId, kind: 'video' }); }
          if (!recover) { j = items[index] = { ...j, memoryState: 'saving', memoryProtocol: 1, updatedAt: now() }; repo.writeJobs(items); }
          const out = k.rememberOnce({ key: jobId, event: {
            text: (j.kind === 'vision' ? '[视觉识别，内容未核实] ' : '[听觉转写，内容未核实] ') + j.result.text,
            media: refs, tags: ['perception', jobId], source: 'user',
            from: { adapter: 'internal', channel: 'senses-private', kind: 'private', actor: jobId, at: j.createdAt }, to: { owner: true, circle: [], sensitive: false },
          } });
          if (!out.ok) {
            items[index] = { ...j, memoryState: 'unknown', updatedAt: now() }; repo.writeJobs(items);
            return { ok: false, error: { ...out.error, code: 'senses.' + out.error.code } };
          }
          items[index] = { ...j, memoryState: 'saved', updatedAt: now() }; repo.writeJobs(items);
          return { ok: true, data: view(items[index]), reused: !!out.reused };
        } catch {
          try { items[index] = { ...j, memoryState: 'unknown', updatedAt: now() }; repo.writeJobs(items); } catch {}
          return { ok: false, error: memoryUnknown() };
        }
      });
    } catch (error) { return caught(error); }
  }
  return {
    status() {
      try {
        const cfg = repo.config(), data = publicSenses(cfg);
        for (const kind of ['vision', 'hearing']) data[kind].local.managedReady = ready(kind, cfg[kind].local);
        return { ok: true, data: { config: data, writable: !!kernel() && !closing, busy: closing || !!flight || modelsBusy() } };
      } catch (error) { return caught(error); }
    },
    configure(body) {
      if (flight || closing || modelsBusy()) return failSense('busy', '感官正在识别或管理模型，暂不能更换模型', '等待当前任务结束再保存配置', true);
      try { return repo.configure(body); } catch (error) { return caught(error); }
    },
    media(body = {}) {
      const k = kernel(); if (!k || closing) return stopped();
      if (Object.hasOwn(body, 'videoBase64')) return importSenseVideo(k, body);
      if (!['vision', 'hearing'].includes(body.kind) || typeof body.base64 !== 'string') return failSense('media.invalid', '请选择图片或音频原件', '图片最大4MiB，音频最大8MiB且不超过120秒');
      const max = (body.kind === 'vision' ? 4 : 8) * 1024 * 1024;
      if (!body.base64.length || body.base64.length > Math.ceil(max / 3) * 4 || body.base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.base64)) return failSense('media.invalid', '原件无效或过大', '压缩图片到4MiB以内；音频最大8MiB/120秒，使用16位PCM WAV或Ogg Opus');
      const bytes = Buffer.from(body.base64, 'base64'), mime = body.kind === 'vision' ? sniffImageMime(bytes) : inspectSenseAudio(bytes)?.mime;
      if (!mime || mime === 'image/bmp' || bytes.length > max || bytes.toString('base64') !== body.base64) return failSense('media.invalid', '原件格式或时长不符合要求', '图片使用PNG/JPEG/GIF/WebP；音频使用16位PCM WAV或完整Ogg Opus，最长120秒');
      let original;
      try { original = body.kind === 'vision' ? readSenseImageCopy(body, bytes) : readSenseAudioCopy(body, bytes); }
      catch { return body.kind === 'vision'
        ? failSense('media.copy.invalid', '原图或识别副本不符合要求，尚未保存或识别', '原图限静态PNG/JPEG、20MiB/8192边长/32Mi像素；副本保持格式、最长边2048、最大4MiB且比原图小，请重新制作')
        : failSense('media.audio-copy.invalid', '原音频或识别副本不符合要求，尚未保存或识别', '原音频最大8MiB/120秒，支持MP3/M4A/FLAC/WAV/Ogg Opus；重新制作单声道16kHz、16位PCM WAV副本'); }
      const id = 'm_' + createHash('sha256').update(bytes).digest('hex').slice(0, 16), before = k.media.snapshot();
      try {
        const old = k.media.get(id);
        if (old && old.kind !== (body.kind === 'vision' ? 'image' : 'audio')) return failSense('media.invalid', '相同内容的原件类型不同', '核对源文件，不会覆盖已有媒体记录');
        let originalMediaId = null;
        if (original) {
          originalMediaId = 'm_' + createHash('sha256').update(original.bytes).digest('hex').slice(0, 16);
          const existing = k.media.get(originalMediaId);
          const originalKind = body.kind === 'vision' ? 'image' : 'audio';
          if (existing && existing.kind !== originalKind) return failSense('media.invalid', '原件登记类型不一致', '核对媒体目录，不会覆盖已有记录');
          if (!existing || !k.media.readBytes(originalMediaId, { maxBytes: (body.kind === 'vision' ? 20 : 8) * 1024 * 1024 })) k.media.put({ kind: originalKind, bytes: original.bytes });
        }
        if (!old || !k.media.readBytes(id, { maxBytes: max })) k.media.put({ kind: body.kind === 'vision' ? 'image' : 'audio', bytes });
        if (originalMediaId) k.media.linkCopy(originalMediaId, id);
        const saved = k.save({ incremental: true }); if (!saved || saved.ok === false || k.degraded) throw Error('save');
        return { ok: true, data: { mediaId: id, mime, bytes: bytes.length, ...(originalMediaId ? { originalMediaId, originalBytes: original.bytes.length } : {}) } };
      } catch { k.media.restore(before); return failSense('media.save.failed', '原件目录未能确认保存', '检查记忆磁盘与写锁后重试导入；未登记原件会保留，不覆盖旧文件', true); }
    },
    jobs() {
      try { const state = repo.archive.summary(); return { ok: true, data: { items: state.items.map(view).reverse(), archivedCount: state.archivedCount } }; } catch (error) { return caught(error); }
    },
    taskMaterials(body) { return taskMedia.list(body); },
    taskMaterial(body) { return taskMedia.read(body); },
    // 私有任务只能显式交给主人的私聊；只读结果与原件，不唤醒模型或改记忆。
    conversation({ jobIds, mediaIds, viewer = {} } = {}) {
      if (viewer.isOwner !== true || viewer.kind !== 'private' || !viewer.channelId)
        return failSense('conversation.visibility', '私密识别结果不能用于当前对话', '仅可由主人在私聊中明确选用；不会带入群聊或其他人的对话');
      if (!Array.isArray(jobIds) || !jobIds.length || jobIds.length > 5 || jobIds.some(id => !senseJobId(id)) || new Set(jobIds).size !== jobIds.length
        || !Array.isArray(mediaIds) || mediaIds.some(id => !senseMediaId(id)))
        return failSense('conversation.request', '对话任务或材料编号无效', '选择已完成的任务，并附带与任务一致的材料');
      const k = kernel(); if (!k || closing) return stopped();
      try {
        const all = repo.archive.all(), items = [];
        for (const jobId of jobIds) {
          const job = all.find(item => item.jobId === jobId);
          if (!job || job.state !== 'done' || !validResult(job.result))
            return failSense('conversation.not-ready', '所选识别任务尚未得到完整结果', '等待或核对原任务；未知任务先恢复结果，不会重新识别');
          if (job.input.mediaIds.some(id => !mediaIds.includes(id)))
            return failSense('conversation.media', '识别任务与当前附件不一致', '附带该任务全部材料；不会把其他图片或音频的结果带进来');
          const staged = repo.store.readJsonChecked('result-' + jobId), value = staged.value;
          if (!staged.ok || value?.version !== 1 || value.jobId !== jobId || value.fingerprint !== job.fingerprint
            || !validResult(value.result) || digestSense(value.result) !== digestSense(job.result)
            || value.checksum !== digestSense({ version: 1, jobId, fingerprint: value.fingerprint, result: value.result }))
            return failSense('conversation.result', '识别结果副本未通过完整性核对', '核对任务结果和备份；不会重新识别或使用损坏内容');
          materials(k, job.input);
          items.push({ jobId, kind: job.kind, mediaIds: [...job.input.mediaIds], source: job.source, model: job.result.model, text: job.result.text });
        }
        return { ok: true, data: { items } };
      } catch { return failSense('conversation.unavailable', '识别结果或原件暂不可读', '核对原任务、原件和备份后再试；不会发送或重新识别'); }
    },
    archivedJobs({ offset = 0, limit = 20, kind } = {}) {
      if (kind !== undefined && !['vision', 'hearing'].includes(kind)) return failSense('archive.request', '历史记录筛选条件无效', '选择视觉或听觉后刷新');
      try {
        const out = repo.archive.list({ offset, limit, filter: job => !kind || job.kind === kind });
        return { ...out, data: { ...out.data, items: out.data.items.map(j => ({ ...view(j), archivedAt: j.archivedAt })) } };
      } catch (error) { return caught(error); }
    },
    submit(body = {}, access = {}) {
      const checked = senseInput(body); if (!checked.ok) return checked;
      try {
        const existing = repo.archive.findRequest(body.requestKey)?.job;
        if (existing) return existing.fingerprint === checked.fingerprint ? { ok: true, data: view(existing), reused: true } : failSense('request.conflict', '请求编号已用于其他识别内容', '先核对原任务；新的识别请使用新编号');
        const result = repo.locked(() => {
          const old = repo.archive.findRequest(body.requestKey)?.job;
          if (old) return old.fingerprint === checked.fingerprint ? { ok: true, data: view(old), reused: true } : failSense('request.conflict', '请求编号已用于其他识别内容', '先核对原任务；新的识别请使用新编号');
          const k = kernel(); if (!k || closing) return stopped();
          if (flight) return failSense('busy', '感官正在识别另一份材料', '等待当前任务结束后再提交', true);
          const selection = repo.config()[body.kind], profile = selection[selection.source];
          if (body.expectedSelection !== undefined && !matchesSenseSelection(body.expectedSelection, selection))
            return failSense('model.changed', '识别模型配置已变化，本次尚未发送材料', '刷新模型状态，核对来源和模型后重新确认上传与提交', true);
          if (!ready(body.kind, profile)) return failSense('model.not-running', '所选托管模型尚未就绪或连接已变化', '启动本地模型后重新选用；不会使用旧地址或改用服务商', true);
          if (!profile.endpoint) return failSense('model.missing', '尚未配置这个感官的模型', '先保存本地服务或服务商的完整接口和模型名');
          if (selection.source === 'provider' && !checked.input.allowUpload) return failSense('upload.confirm', '服务商识别需要你明确允许上传原件', '核对所选服务商，在本次任务中确认上传后再提交');
          let bytes;
          try { bytes = materials(k, checked.input); } catch { return failSense('media.unavailable', '识别原件缺失、格式不支持或校验失败', '重新导入源文件或核对完整记忆备份；不会改用外部链接'); }
          if (body.kind === 'hearing' && profile.protocol === 'tools-asr' && bytes[0].mime === 'audio/wav'
            && ![8000, 16000, 22050, 24000, 32000, 44100, 48000].includes(bytes[0].sampleRate)) {
            return failSense('audio.rate.unsupported', '所选听觉接口不支持这段WAV的采样率，本次尚未发送',
              '将原件另存为16位PCM WAV，采样率8000、16000、22050、24000、32000、44100或48000Hz；不会自动转换或上传');
          }
          let items = repo.archive.activeJobs();
          if (items.length >= 100) {
            repo.archive.archiveEligible(job => job.state === 'done' && !!job.result && job.memoryState === 'saved'
              || job.state === 'failed' && job.result === null && job.memoryState === 'none', { limit: 100 });
            items = repo.archive.activeJobs();
          }
          if (items.length >= 100) return failSense('jobs.full', '感官活动任务已满，新任务尚未发送', '已安全归档可移出的完成项；未知结果、未收录记忆和其他待处理项仍保留。请先核对这些任务或备份后处理');
          const job = { jobId: 'sn_' + randomUUID(), requestKey: body.requestKey, fingerprint: checked.fingerprint, input: checked.input,
            kind: body.kind, source: selection.source, model: profile.model, state: 'queued', memoryState: 'none', result: null, error: null, createdAt: now(), updatedAt: now() };
          repo.writeJobs([...items, job]); launch(job, profile, bytes, access); return { ok: true, data: view(job) };
        }, () => !!flight);
        return result;
      } catch (error) { return caught(error); }
    },
    recoverResult({ jobId } = {}) {
      if (!senseJobId(jobId)) return failSense('job.invalid', '任务编号无效', '刷新后选择已有任务');
      if (flight) return failSense('busy', '感官任务仍在运行', '等待完成后再恢复', true);
      try {
        return repo.locked(() => {
          const items = repo.jobs(), index = items.findIndex(j => j.jobId === jobId), j = items[index];
          if (!j) return failSense('job.missing', '任务不存在', '核对任务记录和备份');
          const staged = repo.store.readJsonChecked('result-' + jobId), v = staged.value;
          if (!staged.ok || v?.version !== 1 || v.jobId !== jobId || v.fingerprint !== j.fingerprint || !validResult(v.result)
            || v.checksum !== digestSense({ version: 1, jobId: v.jobId, fingerprint: v.fingerprint, result: v.result })) return failSense('result.missing', '没有可校验的本机结果副本', '核对服务端记录；本操作不会重新识别');
          items[index] = { ...j, state: 'done', result: v.result, error: null, updatedAt: now() }; repo.writeJobs(items);
          return { ok: true, data: view(items[index]) };
        });
      } catch (error) { return caught(error); }
    },
    async stopWaiting({ jobId } = {}) {
      if (!senseJobId(jobId)) return failSense('job.invalid', '任务编号无效', '刷新后选择已有任务');
      if (flight?.jobId === jobId) { const current = flight; current.controller.abort(); await current.work; }
      const list = this.jobs(); return list.ok && list.data.items.some(j => j.jobId === jobId) ? { ok: true, data: list.data.items.find(j => j.jobId === jobId) } : failSense('job.missing', '任务不存在', '刷新任务记录');
    },
    storeResult(body) { return storeMemory(body, false); },
    recoverMemory(body) { return storeMemory(body, true); },

    waitForSelected(kind) { return models[kind].wait(); },
    models() {
      const vision = models.vision.status(), hearing = models.hearing.status();
      return !vision.ok ? vision : !hearing.ok ? hearing : { ok: true, data: { vision: vision.data, hearing: hearing.data } };
    },
    importModel: body => operation('import', body), startModel: body => operation('start', body),
    stopModel: body => operation('stop', body), recoverModel: body => operation('recover', body), detachModel: body => operation('detach', body),
    cancelModel(body) { return ['vision', 'hearing'].includes(body?.kind) ? models[body.kind].cancel(body) : badKind(); },
    useModel(body) {
      if (!['vision', 'hearing'].includes(body?.kind)) return badKind();
      if (flight || closing || modelsBusy()) return failSense('busy', '感官正在识别或管理模型', '等待结束后选用', true);
      const connection = models[body.kind].connection(body.modelId); if (!connection.ok) return connection;
      try { return repo.configure({ kind: body.kind, source: 'local', profile: connection.profile }, { managed: true }); } catch (error) { return caught(error); }
    },
    async waitModels() { await Promise.all([models.vision.wait(), models.hearing.wait()]); return this.models(); },
    async wait() { await flight?.work; },
    close() {
      if (closeFlight) return closeFlight;
      closing = true;
      closeFlight = Promise.resolve().then(async () => {
        const errors = [], failed = () => failSense('stop.failed', '感官停止或保存尚未完整确认', '保留任务与模型登记；刷新后重试停止，不要重复识别', true);
        if (flight) { const current = flight; try { current.controller.abort(); await current.work; } catch { errors.push(failed()); } }
        // 先结束后台写入，避免另一感官的导入持锁导致已停止进程无法清除登记。
        for (const manager of Object.values(models)) {
          try {
            const snapshot = manager.status();
            if (snapshot.ok) for (const job of snapshot.data.operations) if (job.active && job.cancellable) manager.cancel({ operationId: job.jobId });
          } catch { errors.push(failed()); }
        }
        const waits = await Promise.allSettled(Object.values(models).map(manager => Promise.resolve().then(() => manager.wait())));
        if (waits.some(result => result.status === 'rejected')) errors.push(failed());
        // 共用写锁，依次结束两个管理器；任何退出未确认都上报，不能丢弃所有权。
        for (const manager of Object.values(models)) {
          try { const result = await manager.close(); if (!result?.ok) errors.push(result?.error ? result : failed()); }
          catch { errors.push(failed()); }
        }
        return errors[0] || { ok: true };
      }).finally(() => { closing = false; closeFlight = null; });
      return closeFlight;
    },
  };
}
