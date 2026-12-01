/* 感官页面只展示真实配置与任务；模型是否在线由识别结果确认。 */
function browseSenseModelZip(controller) {
  return requestNativeWindow('/models/browse', { base: '/surfcore-api/senses', domain: 'senses', label: '感官模型选择器' }, controller);
}
const senseModelsApi = createSenseModelsApi(memRequest);
function useSenseModelTasks() {
  const ref = useRef(null); if (!ref.current) ref.current = createSenseModelTasks({ api: senseModelsApi });
  const store = ref.current, [state, setState] = useState(store.snapshot);
  useEffect(() => { const off = store.subscribe(setState); store.start(); return () => { off(); store.stop(); }; }, [store]);
  return { ...state, reload: store.refresh, mutate: store.mutate, acknowledge: store.acknowledge, busy: state.action.phase === 'submitting' };
}
const sensesApi = createSensesApi(memRequest);
function useSensesTasks() {
  const ref = useRef(null); if (!ref.current) ref.current = createSensesTasks({ api: sensesApi });
  const store = ref.current, [state, setState] = useState(store.snapshot);
  useEffect(() => { const off = store.subscribe(setState); store.start(); return () => { off(); store.stop(); }; }, [store]);
  return { ...state, reload: store.refresh, submit: store.submit, stopWaiting: store.stopWaiting, storeResult: store.storeResult,
    recoverResult: store.recoverResult, recoverMemory: store.recoverMemory, acknowledge: store.acknowledge, busy: state.action.phase === 'submitting' };
}
function SenseConfiguration({ kind, config, blocked, onSave }) {
  const [source, setSource] = useState(config.source), [drafts, setDrafts] = useState(() => ({ local: { ...config.local, apiKey: '' }, provider: { ...config.provider, apiKey: '' } }));
  const p = drafts[source], change = (key, value) => setDrafts(old => ({ ...old, [source]: { ...old[source], [key]: value } }));
  const field = (label, name, type = 'text') => h('label', { className: 'sc-voicec-field' }, h('span', null, label), h('input', { className: 'sc-mem-input', 'aria-label': label,
    type, value: p[name], disabled: blocked, autoComplete: type === 'password' ? 'new-password' : 'off', onChange: e => change(name, type === 'number' ? Number(e.target.value) : e.target.value) }));
  return h('details', { className: 'sc-sect sc-mem-card' }, h('summary', null, '模型设置'),
    h('div', { className: 'sc-mem-toolbar' }, ['local', 'provider'].map(s => h('button', { key: s, className: 'sc-btn ' + (source === s ? '' : 'ghost'), disabled: blocked, onClick: () => setSource(s) }, s === 'local' ? '本地模型' : '服务商模型'))),
    h('p', { className: 'note' }, source === 'local' ? '可在本地模型包中导入、启动并选用；也可在这里手动连接已启动的兼容服务。手动保存会解除托管模型绑定。' : '保存配置不会上传原件；开始识别前需逐次确认上传。'),
    h('div', { className: 'sc-voicec-grid' }, field('模型名称', 'model'), field('完整识别接口地址', 'endpoint', 'url'), field('访问密钥（留空保留）', 'apiKey', 'password'),
      kind === 'hearing' ? h('label', { className: 'sc-voicec-field' }, '接口协议', h('select', { className: 'sc-mem-input', 'aria-label': '接口协议', disabled: blocked, value: p.protocol, onChange: e => change('protocol', e.target.value) }, h('option', { value: 'transcriptions' }, '通用音频转写'), h('option', { value: 'tools-asr' }, '工具式ASR上传'))) : null),
    h('p', { className: 'note' }, p.hasApiKey ? '后端已保存密钥，不回传明文。' : '尚未保存密钥。'),
    h('label', null, h('input', { type: 'checkbox', checked: !!p.clearApiKey, disabled: blocked, onChange: e => change('clearApiKey', e.target.checked) }), ' 清除已保存密钥'),
    h('details', null, h('summary', null, '高级设置'), field('等待上限（毫秒）', 'timeoutMs', 'number')),
    h('button', { className: 'sc-btn', disabled: blocked || !p.endpoint.trim() || !p.model.trim(), onClick: () => onSave({ kind, source, profile: { protocol: p.protocol, endpoint: p.endpoint, model: p.model, apiKey: p.apiKey, clearApiKey: !!p.clearApiKey, timeoutMs: p.timeoutMs } }) }, '保存并选用'));
}
function SenseJobCard({ job, tasks, compact = false, writable = false, selected = false, selectionBlocked = false, onSelect }) {
  const stale = tasks.phase !== 'ready', label = job.kind === 'vision' ? '视觉' : '听觉';
  return h('article', { className: 'sc-mem-card sc-sense-job', 'data-sense-job': job.jobId },
    h('div', { className: 'sc-mem-card-hd' }, h('b', null, label + ' · ' + job.model), h('span', null, stale ? '状态待刷新' : senseLabels[job.state])),
    h('p', { className: 'sc-mem-note' }, (job.source === 'local' ? '本地模型' : '服务商模型') + ' · ' + new Date(job.createdAt).toLocaleString('zh-CN')),
    Number.isFinite(job.archivedAt) ? h('p', { className: 'sc-mem-note' }, '已归档 · ' + new Date(job.archivedAt).toLocaleString('zh-CN')) : null,
    job.active ? h('p', null, '可切换其他页面，识别继续在后台进行。') : null,
    job.error ? h(MemErrorBlock, { error: job.error, phase: job.state === 'unknown' ? 'unknown' : 'failed' }) : null,
    !compact && job.result ? h('div', null, h('p', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, job.result.text), h('p', { className: 'note' }, '识别结果可能有误；收录前请核对。')) : null,
    !compact && job.state === 'done' && onSelect ? h('label', null, h('input', { type: 'checkbox', checked: selected,
      disabled: selectionBlocked || stale || !writable, onChange: () => onSelect(job) }), ' 用于提问') : null,
    !compact && job.memoryState === 'saved' ? h('p', { role: 'status' }, '已保存为私密记忆，并关联原件。') : null,
    !compact && job.memoryState === 'unknown' ? h('p', { role: 'alert' }, '记忆保存曾中断。可继续保存，系统会核对已完成的部分；不会重新识别。旧任务若缺少凭据，会提示人工核对。') : null,
    h('div', { className: 'sc-mem-toolbar' },
      job.active ? h('button', { className: 'sc-btn ghost', disabled: tasks.busy || stale, onClick: () => tasks.stopWaiting(job.jobId) }, '停止本机等待') : null,
      !compact && job.state === 'unknown' ? h('button', { className: 'sc-btn ghost', disabled: tasks.busy || stale, onClick: () => tasks.recoverResult(job.jobId) }, '恢复本机结果副本') : null,
      !compact && job.state === 'done' && job.memoryState === 'unknown' ? h('button', { className: 'sc-btn', disabled: tasks.busy || stale || !writable, onClick: () => tasks.recoverMemory(job.jobId) }, '继续保存到记忆') : null,
      !compact && job.state === 'done' && job.memoryState === 'none' ? h('button', { className: 'sc-btn', disabled: tasks.busy || stale || !writable, onClick: () => tasks.storeResult(job.jobId) }, '保存为私密记忆') : null),
    job.active ? h('p', { className: 'note' }, '停止本机等待不等于取消远程任务，服务商可能仍会计费。') : null,
    !compact ? h(SenseTaskMedia, { jobId: job.jobId, writable: writable && !stale }) : null);
}
function SensesTaskDock({ tasks }) {
  const [dismissed, setDismissed] = useState(''), job = tasks.items.find(j => j.active) || tasks.items[0];
  if (!job && !tasks.pendingKey || job?.jobId === dismissed && !job.active && !tasks.pendingKey) return null;
  return h('aside', { className: 'sc-memory-task-dock', 'aria-label': '感官后台任务' },
    h('div', { className: 'sc-mem-card-hd' }, h('b', null, '感官后台任务'), job && !job.active ? h('button', { className: 'sc-btn ghost', onClick: () => setDismissed(job.jobId) }, '收起此任务') : null),
    tasks.pendingKey ? h('p', { role: 'alert' }, '提交结果待确认，请返回感官页刷新核对。') : null,
    tasks.error ? h(MemErrorBlock, { error: tasks.error, phase: 'unknown', onRetry: tasks.reload }) : null,
    job ? h(SenseJobCard, { job, tasks, compact: true }) : null);
}
function useSensesDraft() {
  const ref = useRef(null);
  if (!ref.current) ref.current = createSensesDraft();
  const store = ref.current, [state, setState] = useState(store.snapshot);
  useEffect(() => store.subscribe(setState), [store]);
  return { ...state, toggle: job => store.toggle(job), remove: store.remove, setQuestion: store.setQuestion, clear: store.clear };
}
function SensesPage({ kind, tasks, modelTasks, onBack, draft, onOpenSense }) {
  const [dialogueBusy, setDialogueBusy] = useState(false);
  const [materialBusy, setMaterialBusy] = useState(false), materialPreparing = useRef(false);
  const dialogueJobs = draft.jobs, selectJob = draft.toggle;
  const status = useMemoryLoad(signal => sensesApi.status(signal), [kind]), action = useMemoryAction();
  const [materials, setMaterials] = useState([]), [prompt, setPrompt] = useState(''), [upload, setUpload] = useState(''), [page, setPage] = useState(0), [stamp, setStamp] = useState(0), [historyOpen, setHistoryOpen] = useState(false), [historyPage, setHistoryPage] = useState(0);
  const history = useMemoryLoad(signal => sensesApi.archivedJobs({ kind, offset: historyPage * 20, limit: 20 }, signal), [kind, historyPage, historyOpen], { enabled: historyOpen });
  const active = useRef(null), mounted = useRef(true), inFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; active.current?.abort(); }; }, []);
  const config = status.data?.config?.[kind], selected = config?.[config.source], writable = status.phase === 'ready' && status.data?.writable;
  const expectedSelection = senseSelection(config), selectionKey = JSON.stringify(expectedSelection);
  const consentKey = JSON.stringify([selectionKey, materials.map(v => v.key), prompt]), confirmedUpload = upload === consentKey;
  useEffect(() => { setUpload(''); }, [selectionKey]);
  const blocked = materialBusy || action.busy || tasks.busy || tasks.items.some(j => j.active) || modelTasks.busy || modelTasks.backendBusy, label = kind === 'vision' ? '视觉' : '听觉';
  const run = (name, fn) => action.run(name, async () => {
    if (inFlight.current) return null; inFlight.current = true; const ctrl = new AbortController(); active.current = ctrl;
    try { return await fn(ctrl.signal); } finally { inFlight.current = false; if (active.current === ctrl) active.current = null; }
  });
  const submit = () => materialPreparing.current ? null : run('提交识别', async signal => {
    const prepared = await prepareSenseMaterials({ kind, items: materials, api: sensesApi, signal });
    if (!prepared?.ok || !mounted.current || signal.aborted) return prepared;
    const out = await tasks.submit({ requestKey: 'sense_' + crypto.randomUUID(), kind, ...prepared.data, prompt, allowUpload: confirmedUpload, expectedSelection });
    if (mounted.current) setUpload('');
    return out;
  });
  const localTasks = { ...modelTasks, items: modelTasks.items.filter(m => m.senseKind === kind), operations: modelTasks.operations.filter(j => j.senseKind === kind),
    mutate: (name, body) => modelTasks.mutate(name, { ...body, kind }) };
  const modelVersion = modelTasks.operations.map(j => j.jobId + ':' + j.state).join('|');
  useEffect(() => { status.reload(); }, [modelVersion]);
  const managedItem = selected?.managedModelId ? localTasks.items.find(m => m.id === selected.managedModelId) : null;
  const managedReady = !selected?.managedModelId || (status.phase === 'ready' && selected.managedReady === true && modelTasks.phase === 'ready' && managedItem?.state === 'running');
  const rows = tasks.items.filter(j => j.kind === kind), maxPage = Math.max(0, Math.ceil(rows.length / 10) - 1), currentPage = Math.min(page, maxPage);
  return h('div', { className: 'sc-page sc-senses-page' }, h('div', { className: 'top' }, h('h2', null, label), h('span', { className: 'en' }, kind.toUpperCase())),
    h(ModelResourceEntry),
    h('div', { className: 'sc-mem-toolbar' }, ['vision', 'hearing'].map(target => h('button', { key: target, className: 'sc-btn ' + (kind === target ? '' : 'ghost'), disabled: dialogueBusy || target === kind, onClick: () => onOpenSense(target) }, target === 'vision' ? '视觉材料' : '听觉材料')),
      h('span', null, '已选提问材料 ' + dialogueJobs.length + '/5')),
    h('p', { className: 'note' }, '视觉与听觉共用提问材料和问题草稿，可切页继续选择；刷新或关闭整个插件面板会清除草稿。'),
    h('p', { className: 'note' }, kind === 'vision' ? '理解图片内容；识别完成后由你决定是否保存为记忆。' : '把人声转成文字；本期不判断音乐、环境音或说话情绪。'),
    h('div', { className: 'sc-sect sc-mem-card' }, h('h3', null, '当前' + label + '模型'),
      h('p', null, selected?.configured ? (config.source === 'local' ? '本地 · ' : '服务商 · ') + selected.model : status.phase === 'ready' ? '尚未选择模型' : '模型状态未确认'),
      selected?.configured ? h('p', { className: 'note' }, selected.managedModelId ? managedReady ? '本地模型已确认就绪。' : '托管模型尚未就绪或连接已变化；请启动后重新选用。' : '配置已保存；是否可用需以实际识别结果为准。') : null,
      status.phase === 'ready' && !writable ? h('p', { role: 'alert' }, '请返回内核页，打开设置勾选「启动记忆」，再保存并启动内核。') : null,
      status.error ? h(MemErrorBlock, { error: status.error, phase: status.phase, onRetry: status.reload }) : null,
      h('button', { className: 'sc-btn ghost', disabled: blocked, onClick: () => { status.reload(); tasks.reload(); modelTasks.reload(); } }, '刷新状态')),
    h(LocalModelsCard, { key: kind, tasks: localTasks, config, label, browseZip: browseSenseModelZip, manifestFile: 'sense-model.json', blocked: blocked || status.phase !== 'ready', onUse: modelId => run('选用本地模型', async signal => {
      const out = await senseModelsApi.use(kind, modelId, signal); if (mounted.current && out.ok) { setUpload(''); await status.reload(); if (mounted.current) setStamp(v => v + 1); } return out;
    }) }),
    config ? h(SenseConfiguration, { key: kind + stamp, kind, config, blocked: blocked || status.phase !== 'ready', onSave: body => run('保存模型配置', async signal => {
      const out = await sensesApi.save(body, signal); if (mounted.current && out.ok) { setUpload(''); await status.reload(); if (mounted.current) setStamp(v => v + 1); } return out;
    }) }) : null,
    h('div', { className: 'sc-sect sc-mem-card' }, h('h3', null, '识别材料'),
      h(SenseMaterials, { key: kind, kind, items: materials, blocked, onBusy: value => { materialPreparing.current = value; setMaterialBusy(value); }, onChange: items => { setMaterials(items); setUpload(''); } }),
      kind === 'vision' ? h('label', { className: 'sc-voicec-field' }, '想了解什么（可选）', h('textarea', { className: 'sc-mem-input', 'aria-label': '识别问题', rows: 2, value: prompt, maxLength: 2000, disabled: blocked, onChange: e => { setPrompt(e.target.value); setUpload(''); } })) : h('p', { className: 'note' }, '模型接收16位PCM WAV或Ogg Opus；制作副本会将双声道合为单声道，不分析音乐或环境声。'),
      config?.source === 'provider' ? h('label', null, h('input', { type: 'checkbox', checked: confirmedUpload, disabled: blocked, onChange: e => setUpload(e.target.checked ? consentKey : '') }), ' 本次允许把实际识别材料上传给当前服务商（可能计费；已制作副本时只上传副本，保留原件不上传）') : null,
      h('button', { className: 'sc-btn', disabled: blocked || !writable || !selected?.configured || !managedReady || modelTasks.phase !== 'ready' || !validateSenseMaterials(kind, materials).ok || tasks.phase !== 'ready' || !!tasks.pendingKey || config?.source === 'provider' && !confirmedUpload, onClick: submit }, action.busy ? '正在提交…' : '开始识别')),
    action.error ? h(MemErrorBlock, { error: action.error, phase: action.phase }) : null,
    tasks.action.error ? h(MemErrorBlock, { error: tasks.action.error, phase: tasks.action.phase }) : null,
    tasks.pendingKey ? h('div', { className: 'sc-sect' }, h('p', null, '上次提交结果待确认，已阻止再次识别。请先刷新并核对任务或服务商记录。'),
      h('button', { className: 'sc-btn ghost', disabled: blocked, onClick: tasks.reload }, '刷新任务'),
      h('button', { className: 'sc-btn ghost', disabled: blocked, onClick: tasks.acknowledge }, '已核对，解除提交限制')) : null,
    tasks.error ? h(MemErrorBlock, { error: tasks.error, phase: tasks.phase, onRetry: tasks.reload }) : null,
    h('h3', null, '识别记录'), !rows.length ? h('p', null, tasks.phase === 'ready' ? '还没有识别任务。' : '正在核对任务记录…') : null,
    rows.slice(currentPage * 10, currentPage * 10 + 10).map(job => h(SenseJobCard, { key: job.jobId, job, tasks, writable,
      selected: dialogueJobs.some(j => j.jobId === job.jobId), selectionBlocked: dialogueBusy || dialogueJobs.length >= 5 && !dialogueJobs.some(j => j.jobId === job.jobId), onSelect: selectJob })),
    rows.length > 10 ? h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn ghost', disabled: currentPage === 0, onClick: () => setPage(currentPage - 1) }, '上一页'), h('span', null, (currentPage + 1) + ' / ' + (maxPage + 1)), h('button', { className: 'sc-btn ghost', disabled: currentPage === maxPage, onClick: () => setPage(currentPage + 1) }, '下一页')) : null,
    h('section', { className: 'sc-sect sc-mem-card', 'aria-label': '识别历史记录' }, h('div', { className: 'sc-mem-card-hd' }, h('h3', null, '历史记录 · ' + (tasks.archivedCount || 0)), h('button', { className: 'sc-btn ghost', onClick: () => setHistoryOpen(value => !value) }, historyOpen ? '收起历史' : '查看历史')),
      historyOpen ? h('div', null, h('p', { className: 'note' }, '已完成并安全移出的识别记录仍可查看；原件与记忆不随任务归档删除。'),
        h('button', { className: 'sc-btn ghost', disabled: history.phase === 'loading' || history.phase === 'refreshing', onClick: history.reload }, '刷新历史'),
        history.error ? h(MemErrorBlock, { error: history.error, phase: history.phase, onRetry: history.reload }) : null,
        !history.error && !history.data?.items?.length ? h('p', null, history.phase === 'loading' ? '正在读取历史…' : '还没有已归档记录。') : null,
        (history.data?.items || []).map(job => h(SenseJobCard, { key: job.jobId, job, tasks, writable,
          selected: dialogueJobs.some(j => j.jobId === job.jobId), selectionBlocked: dialogueBusy || history.phase !== 'ready' || dialogueJobs.length >= 5 && !dialogueJobs.some(j => j.jobId === job.jobId), onSelect: selectJob })),
        history.data?.total > 20 ? h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn ghost', disabled: historyPage === 0, onClick: () => setHistoryPage(value => Math.max(0, value - 1)) }, '上一页'), h('span', null, Math.floor(historyPage * 20 / 20) + 1 + ' / ' + Math.ceil(history.data.total / 20)), h('button', { className: 'sc-btn ghost', disabled: !history.data.hasMore, onClick: () => setHistoryPage(value => value + 1) }, '下一页')) : null) : null),
    draft.error ? h(MemErrorBlock, { error: draft.error, phase: 'failed' }) : null,
    h(SensesDialogue, { jobs: dialogueJobs, writable, onBusy: setDialogueBusy, onRemove: draft.remove, question: draft.question, onQuestion: draft.setQuestion, onClear: draft.clear }),
    h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'));
}
