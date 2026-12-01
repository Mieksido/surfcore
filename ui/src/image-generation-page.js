/* 生图用户流程；共享API/任务快照，不认识后端文件与平台。 */
const imageApi = createImageApi(memRequest);
function useImageTasks() {
  const storeRef = useRef(null);
  if (!storeRef.current) storeRef.current = createImageTasks({ api: imageApi });
  const store = storeRef.current;
  const [snapshot, setSnapshot] = useState(() => store.snapshot());
  useEffect(() => { const unsubscribe = store.subscribe(setSnapshot); store.start(); return () => { unsubscribe(); store.stop(); }; }, [store]);
  return { ...snapshot, reload: store.refresh, submit: store.submit, resume: store.resume, stopWaiting: store.stopWaiting,
    acknowledge: store.acknowledge, busy: snapshot.action.phase === 'submitting' };
}

function ImageConfiguration({ config, blocked, onSave }) {
  const [source, setSource] = useState(config.source);
  const [drafts, setDrafts] = useState(() => ({ local: { ...config.local, apiKey: '', clearApiKey: false }, provider: { ...config.provider, apiKey: '', clearApiKey: false } }));
  const [origins, setOrigins] = useState(() => ({ local: config.local.downloadOrigins.join('\n'), provider: config.provider.downloadOrigins.join('\n') }));
  const p = drafts[source];
  const change = (key, value) => setDrafts(old => ({ ...old, [source]: { ...old[source], [key]: value } }));
  const field = (label, name, type = 'text', hint = '') => h('label', { className: 'sc-voicec-field' }, h('span', null, label),
    h('input', { className: 'sc-mem-input', 'aria-label': label, type, value: p[name], disabled: blocked, autoComplete: type === 'password' ? 'new-password' : 'off',
      onChange: e => change(name, type === 'number' ? Number(e.target.value) : e.target.value) }), hint ? h('small', null, hint) : null);
  const save = () => onSave({ source, [source]: { protocol: p.protocol, endpoint: p.endpoint, model: p.model,
    ...(p.apiKey ? { apiKey: p.apiKey } : {}), clearApiKey: p.clearApiKey, taskBase: p.taskBase,
    timeoutMs: p.timeoutMs, pollMs: p.pollMs, downloadOrigins: origins[source].split(/[\n,，]/).map(v => v.trim()).filter(Boolean) } });
  return h('details', { className: 'sc-sect sc-mem-card sc-image-settings' }, h('summary', null, '模型设置'),
    h('div', { className: 'sc-mem-toolbar' }, ['local', 'provider'].map(kind => h('button', { key: kind, className: 'sc-mem-sub' + (source === kind ? ' on' : ''), disabled: blocked, onClick: () => setSource(kind) }, kind === 'local' ? '本地模型' : '服务商模型'))),
    h('p', { className: 'note' }, source === 'local' ? '此处手动连接已启动的兼容图片服务。导入的模型包请在上方启动并选用；手动保存本地接口会解除模型包绑定。' : '填写你选用的服务商或本机反代。保存配置不会调用模型；生成时可能产生费用。'),
    h('div', { className: 'sc-voicec-grid' }, field('模型名称', 'model'), field('完整生成接口地址', 'endpoint', 'url'),
      h('label', { className: 'sc-voicec-field' }, h('span', null, '接口协议'), h('select', { className: 'sc-mem-input', 'aria-label': '接口协议', value: p.protocol, disabled: blocked, onChange: e => change('protocol', e.target.value) },
        h('option', { value: 'images' }, '同步图片接口'), h('option', { value: 'async-image' }, '异步任务接口（旧格式）'), h('option', { value: 'async-multimodal-image' }, '异步图文接口'))),
      field('访问密钥（留空保留原密钥）', 'apiKey', 'password', p.hasApiKey ? '后端已保存密钥，不会回传明文。' : '尚未保存密钥；本地服务可按其要求留空。'),
      ['async-image', 'async-multimodal-image'].includes(p.protocol) ? field('任务查询基址', 'taskBase', 'url', '与生成接口同源，不填具体任务编号。') : null),
    p.protocol === 'async-multimodal-image' ? h('p', { className: 'note' }, '此协议当前支持1280×1280单图；生成前请选择对应尺寸。任务查询间隔建议10000毫秒。') : null,
    h('label', null, h('input', { type: 'checkbox', checked: p.clearApiKey, disabled: blocked, onChange: e => change('clearApiKey', e.target.checked) }), '清除已保存密钥'),
    h('details', { className: 'sc-image-advanced' }, h('summary', null, '高级设置 · 超时与图片下载来源'),
      h('div', { className: 'sc-voicec-grid' }, field('单次等待上限（毫秒）', 'timeoutMs', 'number'), ['async-image', 'async-multimodal-image'].includes(p.protocol) ? field('任务查询间隔（毫秒）', 'pollMs', 'number') : null),
      h('label', { className: 'sc-voicec-field' }, h('span', null, '允许下载的图片来源（每行一个HTTPS域名源）'),
        h('textarea', { className: 'sc-mem-input', 'aria-label': '允许下载的图片来源（每行一个HTTPS域名源）', rows: 3, value: origins[source], disabled: blocked, placeholder: 'https://图片服务的域名', onChange: e => setOrigins(old => ({ ...old, [source]: e.target.value })) })),
      h('p', { className: 'note' }, '只添加核对过的结果下载域名，不填路径、签名或密钥。下载受阻的任务会显示所需域名；保存后只继续取回原结果。')),
    h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn', disabled: blocked || !p.model.trim() || !p.endpoint.trim(), onClick: save }, blocked ? '等待当前操作完成' : '保存并选用' )));
}

function ImageJobCard({ job, tasks, stale = false, compact = false }) {
  const [imageState, setImageState] = useState('loading');
  const source = job.source === 'local' ? '本地' : '服务商';
  return h('article', { className: 'sc-mem-card sc-image-job', 'data-image-job': job.jobId },
    h('div', { className: 'sc-mem-card-hd' }, h('b', null, job.title || '生图任务'), h('span', { className: 'sc-mem-pill' }, stale ? '状态待刷新' : imageJobLabel(job))),
    h('p', { className: 'sc-mem-note' }, source + ' · ' + job.model),
    Number.isFinite(job.archivedAt) ? h('p', { className: 'sc-mem-note' }, '已归档 · ' + new Date(job.archivedAt).toLocaleString('zh-CN')) : null,
    !compact ? h('p', { className: 'sc-mem-note' }, '实际模型：' + (job.actualModel || '服务未回报') + ' · ' + new Date(job.createdAt).toLocaleString('zh-CN')) : null,
    job.active && !stale ? h('p', { role: 'status' }, '可切换其他页面，任务继续在后端运行。') : null,
    job.error ? h(MemErrorBlock, { error: job.error, phase: job.state === 'unknown' ? 'unknown' : 'failed' }) : null,
    job.downloadOrigin ? h('p', { className: 'sc-mem-note' }, '请先核对图片下载来源：' + job.downloadOrigin + '，再到模型设置中添加。') : null,
    !compact && job.state === 'done' && job.output ? h('div', null,
      imageState === 'loading' ? h('p', null, '正在读取已保存图片…') : null,
      imageState === 'failed' ? h('p', { role: 'alert' }, '原件预览未读到。任务记录仍保留；确认已启动内核记忆后刷新。') : null,
      h('img', { className: 'sc-picture-preview', src: imageApi.imageUrl(job.output.pictureId), alt: job.title || '已生成图片', loading: 'lazy',
        onLoad: () => setImageState('success'), onError: () => setImageState('failed') }),
      h('p', { className: 'sc-mem-note' }, job.output.duplicate ? '相同图片已在图储，保留原收藏与使用范围。' : '图片已存入私密图储，可到图储管理使用范围。')) : null,
    !compact ? h('p', { className: 'sc-mem-note' }, job.usage ? '服务回报用量：' + Object.entries(job.usage).map(([key, val]) => key + ' ' + val).join(' · ') : '服务未回报用量，费用尚未确认。') : null,
    h('div', { className: 'sc-mem-toolbar' },
      job.active ? h('button', { className: 'sc-btn ghost', disabled: tasks.busy || stale, onClick: () => tasks.stopWaiting(job.jobId) }, '停止本机等待') : null,
      job.canResume && !job.active ? h('button', { className: 'sc-btn', disabled: tasks.busy || stale || tasks.items.some(j => j.active), onClick: () => tasks.resume(job.jobId) }, job.state === 'awaiting_save' ? '继续保存图片' : '继续取回结果') : null),
    job.active || job.state === 'paused' ? h('p', { className: 'sc-mem-note' }, '停止等待不等于取消远程生成，服务端可能继续运行和计费。') : null);
}

function ImageTaskDock({ tasks }) {
  const [collapsed, setCollapsed] = useState(false), [dismissed, setDismissed] = useState('');
  const current = tasks.items.find(j => j.active) || tasks.items[0];
  if (!current && !tasks.pendingKey) return null;
  if (current?.jobId === dismissed && !tasks.pendingKey && ['done', 'failed'].includes(current.state)) return null;
  return h('aside', { className: 'sc-memory-task-dock', 'aria-label': '生图后台任务', onContextMenu: e => e.stopPropagation() },
    h('div', { className: 'sc-mem-card-hd' }, h('b', null, '生图后台任务'),
      h('button', { className: 'sc-btn ghost', onClick: () => setCollapsed(!collapsed) }, collapsed ? '展开' : '收起'),
      current && !current.active && ['done', 'failed'].includes(current.state) ? h('button', { className: 'sc-btn ghost', onClick: () => setDismissed(current.jobId) }, '关闭') : null),
    collapsed ? h('p', null, tasks.phase === 'unknown' ? '状态未知' : current ? imageJobLabel(current) : '提交结果待确认') : h('div', null,
      tasks.pendingKey ? h('p', { role: 'alert' }, '提交结果待确认，请返回生图页核对，不要重复生成。') : null,
      tasks.error ? h(MemErrorBlock, { error: tasks.error, phase: 'unknown', onRetry: tasks.reload }) : null,
      current ? h(ImageJobCard, { job: current, tasks, compact: true, stale: tasks.phase !== 'ready' }) : null,
      tasks.action.error ? h(MemErrorBlock, { error: tasks.action.error, phase: tasks.action.phase }) : null));
}

function ImageGenerationPage({ onBack, tasks, modelTasks }) {
  const status = useMemoryLoad(signal => imageApi.status(signal), []), configAction = useMemoryAction();
  const [prompt, setPrompt] = useState(''), [size, setSize] = useState('1024x1024'), [usage, setUsage] = useState('image');
  const [title, setTitle] = useState(''), [tags, setTags] = useState(''), [seed, setSeed] = useState('');
  const [filter, setFilter] = useState('all'), [page, setPage] = useState(0), [acknowledged, setAcknowledged] = useState(false);
  const [configRevision, setConfigRevision] = useState(0), [notice, setNotice] = useState(''), [research, setResearch] = useState(false), [historyOpen, setHistoryOpen] = useState(false), [historyPage, setHistoryPage] = useState(0);
  const history = useMemoryLoad(signal => imageApi.archivedJobs({ offset: historyPage * 20, limit: 20 }, signal), [historyPage, historyOpen], { enabled: historyOpen });
  const alive = useRef(true), active = useRef(null);
  useEffect(() => { alive.current = true; tasks.reload(); return () => { alive.current = false; active.current?.abort(); }; }, []);
  const config = status.phase === 'ready' ? status.data?.config : null;
  const selected = config?.[config.source], activeJob = tasks.items.some(j => j.active);
  const uncertain = tasks.pendingKey || tasks.items.some(j => j.state === 'unknown');
  const managed = selected?.managedModelId, managedState = modelTasks.items.find(m => m.id === managed)?.state;
  const managedReady = !managed || (status.data?.managedReady === true && modelTasks.phase === 'ready' && managedState === 'running');
  const bindingId = status.data?.config?.source === 'local' ? status.data?.config?.local?.managedModelId : '';
  const bindingState = modelTasks.items.find(m => m.id === bindingId)?.state;
  useEffect(() => { if (bindingId) status.reload(); }, [bindingId, bindingState]);
  const modelBlocked = modelTasks.busy || modelTasks.backendBusy || Boolean(modelTasks.pendingKey);
  const blocked = tasks.busy || modelBlocked || !managedReady || configAction.busy || configAction.phase === 'unknown' || activeJob || tasks.phase !== 'ready' || !config || !status.data?.writable || !selected?.configured;
  const refresh = () => { tasks.reload(); modelTasks.reload(); status.reload(); };
  const saveConfig = body => configAction.run('保存模型配置', async () => {
    const ctrl = new AbortController(); active.current = ctrl;
    try {
      const out = await imageApi.save(body, ctrl.signal);
      if (alive.current && out.ok) { setConfigRevision(v => v + 1); setNotice('配置已保存；连通性尚未验证，生成时才会调用模型。'); await status.reload(); }
      return out;
    } finally { if (active.current === ctrl) active.current = null; }
  });
  const useModel = modelId => configAction.run('选用本地模型', async () => {
    const ctrl = new AbortController(); active.current = ctrl;
    try {
      const out = await imageModelsApi.use(modelId, ctrl.signal);
      if (alive.current && out.ok) { setConfigRevision(v => v + 1); setNotice('已选用这个本地模型，新生成将使用它。'); await status.reload(); }
      return out;
    } finally { if (active.current === ctrl) active.current = null; }
  });
  const generate = async () => {
    if (blocked || !prompt.trim() || (uncertain && !acknowledged)) return;
    let key;
    if (globalThis.crypto?.randomUUID) key = globalThis.crypto.randomUUID();
    else { setNotice('当前环境无法生成安全请求键，请更新浏览器。尚未提交生成。'); return; }
    const out = await tasks.submit({ requestKey: key, source: config.source, expectedSelection: imageSelection(config), prompt: prompt.trim(), size, usage, ...(title.trim() ? { title: title.trim() } : {}),
      tags: tags.split(/[,，]/).map(v => v.trim()).filter(Boolean), seed: seed === '' ? null : Number(seed) });
    if (alive.current && out?.ok) { setNotice('后端已接受任务，结果以任务卡为准。你可以切换其他页面。'); setAcknowledged(false); }
    if (alive.current && out?.error?.code === 'image.config.changed') { setNotice('模型选择发生变化，尚未生成。请核对上方当前模型，再决定是否生成。'); await status.reload(); }
  };
  const filtered = tasks.items.filter(j => filter === 'all' || (filter === 'active' ? j.active : filter === 'attention' ? ['unknown', 'paused', 'awaiting_save', 'failed'].includes(j.state) : j.state === 'done'));
  const pages = Math.max(1, Math.ceil(filtered.length / 10)), currentPage = Math.min(page, pages - 1);
  const input = (label, value, set, maxLength) => h('label', { className: 'sc-voicec-field' }, h('span', null, label), h('input', { className: 'sc-mem-input', 'aria-label': label, value, maxLength, disabled: blocked, onChange: e => set(e.target.value) }));
  return h('div', { className: 'sc-page sc-image-page' },
    h('div', { className: 'top' }, h('h2', null, '生图'), h('span', { className: 'en' }, 'IMAGE GENERATION')),
    h('section', { className: 'sc-sect sc-mem-card' }, h('h3', null, '当前生图模型'),
      config ? h('p', { className: 'sc-current-model' }, (config.source === 'local' ? '本地 · ' : '服务商 · ') + (selected.model || '尚未选择模型')) : h('p', null, status.phase === 'loading' ? '正在读取…' : '模型状态未知'),
      h('p', { className: 'note' }, managed ? (managedReady ? '所选模型包已确认就绪；只有点“生成一张”才生成图片。' : '所选本地模型包尚未确认就绪，请在本地模型包中启动；重启过模型后需重新选用。') : '手动接口已配置不代表连接成功。只有点“生成一张”才调用模型；服务商可能收费，图片默认私密。'),
      config && !status.data.writable ? h('p', { role: 'alert' }, '当前记忆不可写。请返回内核页→启动内核；若已启动，请处理内核写保护后刷新。') : null,
      status.error ? h(MemErrorBlock, { error: status.error, phase: status.phase, onRetry: refresh }) : null,
      h('button', { className: 'sc-btn ghost', disabled: configAction.busy, onClick: refresh }, '刷新模型与任务')),
    h(ImageModelsCard, { tasks: modelTasks, config, blocked: tasks.busy || activeJob || configAction.busy || configAction.phase === 'unknown', onUse: useModel }),
    config ? h(ImageConfiguration, { key: configRevision, config, blocked: configAction.busy || modelBlocked || tasks.busy || activeJob || configAction.phase === 'unknown', onSave: saveConfig }) : null,
    configAction.error ? h(MemErrorBlock, { error: configAction.error, phase: configAction.phase, onRetry: () => { configAction.reset(); status.reload(); } }) : null,
    notice ? h('p', { role: 'status' }, notice) : null,
    h('section', { className: 'sc-sect sc-mem-card' }, h('h3', null, '想生成什么'),
      h('label', { className: 'sc-voicec-field' }, h('span', null, '画面描述'), h('textarea', { className: 'sc-mem-input', 'aria-label': '画面描述', rows: 5, maxLength: 4000, value: prompt, disabled: blocked, placeholder: '描述主体、动作、场景和画面风格', onChange: e => setPrompt(e.target.value) })),
      h('div', { className: 'sc-voicec-grid' },
        h('label', { className: 'sc-voicec-field' }, h('span', null, '图片尺寸'), h('select', { className: 'sc-mem-input', 'aria-label': '图片尺寸', value: size, disabled: blocked, onChange: e => setSize(e.target.value) }, ['512x512', '768x768', '1024x1024', '1280x1280', '1024x1536', '1536x1024'].map(v => h('option', { key: v, value: v }, v)))),
        h('label', { className: 'sc-voicec-field' }, h('span', null, '图片用途'), h('select', { className: 'sc-mem-input', 'aria-label': '图片用途', value: usage, disabled: blocked, onChange: e => setUsage(e.target.value) }, h('option', { value: 'image' }, '普通图片'), h('option', { value: 'sticker' }, '表情素材')))),
      h('details', { className: 'sc-image-advanced' }, h('summary', null, '可选：名称、标签与随机种子'), h('div', { className: 'sc-voicec-grid' }, input('名称（可留空）', title, setTitle, 80), input('标签（逗号分隔，最多8个）', tags, setTags, 200), input('随机种子（可留空，0–2147483647）', seed, setSeed, 10))),
      !selected?.configured ? h('p', { className: 'note' }, '先展开模型设置，保存并选用一个模型。') : null,
      uncertain ? h('div', { className: 'sc-mem-confirm' }, h('p', null, '有请求的结果尚未确认，可能已经生成或计费。先核对任务与服务端记录，勿重复提交。'),
        h('label', null, h('input', { type: 'checkbox', checked: acknowledged, disabled: tasks.busy, onChange: e => setAcknowledged(e.target.checked) }), '我已核对原任务，明确要发起新的生成'),
        tasks.pendingKey ? h('button', { className: 'sc-btn ghost', disabled: !acknowledged || tasks.busy, onClick: () => { tasks.acknowledge(); setAcknowledged(false); } }, '解除未确认提交锁') : null) : null,
      h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn', disabled: blocked || !prompt.trim() || Boolean(tasks.pendingKey) || Boolean(uncertain && !acknowledged), onClick: generate }, tasks.busy ? '正在提交…' : activeJob ? '当前任务仍在处理' : '生成一张')),
      h('p', { className: 'note' }, '每次生成一张，尺寸须由所选模型支持。当前图片上限4MiB；不自动替换模型或重做失败任务。')),
    tasks.action.error ? h(MemErrorBlock, { error: tasks.action.error, phase: tasks.action.phase, onRetry: refresh, retryLabel: '刷新模型与任务核对' }) : null,
    h('section', { className: 'sc-sect' }, h('div', { className: 'sc-mem-card-hd' }, h('h3', null, '生成任务'), h('span', { className: 'note' }, '历史 ' + (tasks.archivedCount || 0))),
      h('div', { className: 'sc-mem-toolbar' }, h('select', { className: 'sc-mem-input', 'aria-label': '生成任务筛选', value: filter, onChange: e => { setFilter(e.target.value); setPage(0); } },
        [['all', '全部任务'], ['active', '正在处理'], ['attention', '需要处理'], ['done', '已存入图储']].map(([value, label]) => h('option', { key: value, value }, label))), h('button', { className: 'sc-btn ghost', onClick: tasks.reload }, '刷新任务')),
      tasks.error ? h(MemErrorBlock, { error: tasks.error, phase: 'unknown', onRetry: tasks.reload }) : null,
      tasks.phase === 'loading' && !tasks.items.length ? h('p', null, '正在读取任务…') : !filtered.length ? h('p', null, tasks.phase === 'ready' ? '这里还没有符合条件的任务。' : '任务状态尚未确认，不能当作没有任务。') : null,
      h('div', { className: 'sc-image-jobs' }, filtered.slice(currentPage * 10, currentPage * 10 + 10).map(job => h(ImageJobCard, { key: job.jobId, job, tasks, stale: tasks.phase !== 'ready' }))),
      pages > 1 ? h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn ghost', disabled: currentPage === 0, onClick: () => setPage(v => Math.max(0, v - 1)) }, '上一页'),
        h('span', null, (currentPage + 1) + ' / ' + pages), h('button', { className: 'sc-btn ghost', disabled: currentPage >= pages - 1, onClick: () => setPage(currentPage + 1) }, '下一页')) : null),
    h('section', { className: 'sc-sect sc-mem-card', 'aria-label': '生图历史记录' }, h('div', { className: 'sc-mem-card-hd' }, h('h3', null, '历史记录'), h('button', { className: 'sc-btn ghost', onClick: () => setHistoryOpen(value => !value) }, historyOpen ? '收起历史' : '查看历史')),
      historyOpen ? h('div', null, h('p', { className: 'note' }, '完成项从活动任务中移出到历史；图片本身仍保存在图储，历史记录不会删图。'),
        h('button', { className: 'sc-btn ghost', disabled: history.phase === 'loading' || history.phase === 'refreshing', onClick: history.reload }, '刷新历史'),
        history.error ? h(MemErrorBlock, { error: history.error, phase: history.phase, onRetry: history.reload }) : null,
        !history.error && !history.data?.items?.length ? h('p', null, history.phase === 'loading' ? '正在读取历史…' : '还没有已归档任务。') : null,
        (history.data?.items || []).map(job => h(ImageJobCard, { key: job.jobId, job, tasks, stale: false })),
        history.data?.total > 20 ? h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn ghost', disabled: historyPage === 0, onClick: () => setHistoryPage(value => Math.max(0, value - 1)) }, '上一页'), h('span', null, Math.floor(historyPage * 20 / 20) + 1 + ' / ' + Math.ceil(history.data.total / 20)), h('button', { className: 'sc-btn ghost', disabled: !history.data.hasMore, onClick: () => setHistoryPage(value => value + 1) }, '下一页')) : null) : null),
    h('details', { className: 'sc-sect', open: research, onToggle: e => setResearch(e.currentTarget.open) }, h('summary', null, '模型调研参考（不代表已安装）'), research ? h(ImageResearchPage, { embedded: true }) : null),
    h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'));
}
