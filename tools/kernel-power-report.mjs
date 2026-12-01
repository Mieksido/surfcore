import { randomUUID } from 'node:crypto';

const issue = (code, message, hint) => ({ code, message, hint, retryable: true });
const ready = item => ['ready', 'running'].includes(item?.state);
const unknownMedia = () => issue('kernel.media.unknown', '暂时无法核对模型服务状态', '刷新状态，查看对应模型页的运行记录');

// The feature controls own the selected profiles, execution consent and job ledger.
export function mediaServices(senses, image) {
  const services = [
    { id: 'vision', name: '视觉', control: senses },
    { id: 'hearing', name: '听觉', control: senses },
    { id: 'image', name: '生图', control: image },
  ];
  function read({ id, name, control }) {
    try {
      const result = control.status();
      if (!result.ok) return { id, name, state: 'failed', error: result.error };
      const { data } = result;
      const config = id === 'image' ? data.config : data.config[id];
      const profile = config[config.source];
      if (!data.writable) return { id, name, state: 'blocked', error: issue('kernel.media.readonly', '服务尚未开放', '核对记忆和内核存储状态') };
      const managedReady = id === 'image' ? data.managedReady : profile.managedReady;
      if (profile.managedModelId && !managedReady) return { id, name, state: 'blocked', modelId: profile.managedModelId,
        error: issue('kernel.media.model', '选用的本地模型尚未就绪', '在对应模型页核对启动记录后重试') };
      let detail = '服务入口可用，尚未配置模型';
      if (profile.managedModelId) detail = '已连接选用的本地模型';
      else if (profile.configured) detail = '模型已配置，本次启动仅核对配置';
      return { id, name, state: 'ready', detail };
    } catch { return { id, name, state: 'unknown', error: unknownMedia() }; }
  }
  async function startSelected(errors, setStarting = () => {}) {
    await Promise.all(services.map(async service => {
      const { id, control } = service;
      const { modelId } = read(service);
      if (!modelId) return;
      try {
        const submitted = control.startModel({ kind: id, modelId, requestKey: randomUUID(), allowExecute: true });
        if (!submitted.ok) { errors[id] = submitted.error; return; }
        setStarting(id,true);
        const settled = await control.waitForSelected(id);
        const job = settled.data?.operations?.find(item => item.jobId === submitted.data.jobId);
        if (job?.error || settled.error || !job) errors[id] = job?.error ?? settled.error ?? unknownMedia();
      } catch { errors[id] = unknownMedia(); }
      finally { setStarting(id,false); }
    }));
  }
  return { snapshot: () => services.map(read), startSelected };
}

export function powerReport(raw, { media, pictures, orbit, nexusError, mediaErrors = {}, stage, startingMedia }) {
  const off = raw.state === 'stopped', cold = raw.state === 'starting';
  const { brain, memory, voice } = raw;
  const row = (id, name, state, error, children = []) => ({ id, name, state: state ?? 'unknown', error: error ?? null, children });
  function progress(state) {
    if (off) return 'stopped';
    if (cold && ['stopped', 'unavailable', 'blocked'].includes(state)) return 'queued';
    return state;
  }
  function group(id, name, children) {
    let state = 'blocked';
    if (off) state = 'stopped';
    else if (children.every(ready)) state = 'ready';
    else if (children.some(child => child.state === 'starting')) state = 'starting';
    else if (children.some(child => child.state === 'unknown')) state = 'unknown';
    else if (children.some(child => child.state === 'queued')) state = 'queued';
    return row(id, name, state, null, children);
  }
  let brainError = brain?.error;
  if (!brainError && brain?.state === 'unavailable') brainError = issue('brain.model.unavailable', '所选宿主模型不可用', '到大脑页核对提供商和模型');
  if (!brainError && brain?.state === 'disabled') brainError = issue('brain.disabled', '大脑已在配置中停用', '到大脑页启用所选模型');
  const parts = media.map(item => {
    let state = progress(item.state);
    if (startingMedia?.has?.(item.id)) state = 'starting';
    const pending = state === 'queued' || state === 'starting';
    return { ...item, state, error: off || cold || pending || ready(item) ? null : mediaErrors[item.id] ?? item.error };
  });
  const voiceRow = row('voice', '语音', voice?.state, voice?.error);
  if (voiceRow.state === 'running' && voice?.modelId) voiceRow.detail = voice.label || voice.modelId;
  const expression = [voiceRow, ...parts.filter(item => item.id === 'image'),
    { ...pictures, state: progress(pictures.state), detail: ready(pictures) ? pictures.detail : undefined }];
  const components = [
    row('brain', '大脑', progress(brain?.state), off || cold ? null : brainError),
    row('memory', '记忆', memory?.error && memory.state === 'running' ? 'failed' : memory?.state, memory?.error),
    group('senses', '感官', parts.filter(item => item.id !== 'image')),
    group('expression', '表达', expression),
    row('nexus', '自主意识', progress(raw.nexus?.state === 'running' ? 'running' : 'blocked'), off || cold ? null : nexusError),
  ];
  const orbitReady = !orbit.error && orbit.modules.every(item => item.state === 'running' && item.arcs.every(arc => arc.state === 'loaded'));
  let state = raw.state;
  if (stage) state = 'starting';
  else if (state === 'running' && !(components.every(ready) && orbitReady)) state = 'partial';
  return { ...raw, state, components, orbit, stage: stage || null };
}
