/* 本地模型包的用户流程；共享根更新器，不自行轮询。 */
const imageModelsApi = createImageModelsApi(memRequest);
function useImageModelTasks() {
  const ref = useRef(null); if (!ref.current) ref.current = createImageModelTasks({ api: imageModelsApi });
  const store = ref.current, [snapshot, setSnapshot] = useState(() => store.snapshot());
  useEffect(() => { const off = store.subscribe(setSnapshot); store.start(); return () => { off(); store.stop(); }; }, [store]);
  return { ...snapshot, reload: store.refresh, mutate: store.mutate, acknowledge: store.acknowledge, busy: snapshot.action.phase === 'submitting' };
}
function LocalModelOperation({ operation: j, tasks, compact = false }) {
  const label = j.state === 'done' ? '已完成' : j.state === 'failed' ? '未完成' : j.state === 'cancelled' ? '已取消' : j.state === 'unknown' ? '结果未知' : LOCAL_MODEL_STAGE_LABELS[j.stage];
  return h('article', { className: 'sc-mem-card', 'data-image-model-operation': j.jobId },
    h('div', { className: 'sc-mem-card-hd' }, h('b', null, (j.senseKind ? (j.senseKind === 'vision' ? '视觉 · ' : '听觉 · ') : '') + LOCAL_MODEL_OPERATION_LABELS[j.kind]), h('span', { className: 'sc-mem-pill' }, tasks.phase === 'unknown' ? '状态待核对' : label)),
    !compact ? h('p', { className: 'note' }, new Date(j.createdAt).toLocaleString('zh-CN')) : null,
    j.active && j.total > 0 ? h('p', { role: 'status' }, LOCAL_MODEL_STAGE_LABELS[j.stage] + ' · ' + (j.progress / 1048576).toFixed(1) + ' / ' + (j.total / 1048576).toFixed(1) + ' MiB') : null,
    j.active ? h('p', { className: 'note' }, '可切换其他页面，操作继续在后端运行。') : null,
    j.error ? h(MemErrorBlock, { error: j.error, phase: j.state === 'unknown' ? 'unknown' : 'failed' }) : null,
    j.cancellable ? h('button', { className: 'sc-btn ghost', disabled: tasks.busy || tasks.phase !== 'ready', onClick: () => tasks.mutate('cancel', { operationId: j.jobId }) }, '取消此操作') : null);
}
function LocalModelTaskDock({ tasks, label = '生图' }) {
  const [collapsed, setCollapsed] = useState(false), [dismissed, setDismissed] = useState('');
  const current = tasks.operations.find(j => j.active) || tasks.operations[0];
  if (!current && !tasks.pendingKey) return null;
  if (dismissed === current?.jobId && !current?.active && !tasks.pendingKey) return null;
  return h('aside', { className: 'sc-memory-task-dock', 'aria-label': label + '模型后台操作', onContextMenu: e => e.stopPropagation() },
    h('div', { className: 'sc-mem-card-hd' }, h('b', null, label + '模型后台操作'),
      h('button', { className: 'sc-btn ghost', onClick: () => setCollapsed(!collapsed) }, collapsed ? '展开' : '收起'),
      current && !current.active && !tasks.pendingKey ? h('button', { className: 'sc-btn ghost', onClick: () => setDismissed(current.jobId) }, '关闭') : null),
    collapsed ? h('p', null, tasks.pendingKey ? '提交结果待核对' : current ? LOCAL_MODEL_OPERATION_LABELS[current.kind] + ' · ' + (current.active ? LOCAL_MODEL_STAGE_LABELS[current.stage] : current.state === 'done' ? '已完成' : '需要核对') : '状态未知') : h('div', null,
      tasks.pendingKey ? h('p', { role: 'alert' }, '提交结果未确认，请回' + label + '页刷新核对，不要重复启动。') : null,
      tasks.error ? h(MemErrorBlock, { error: tasks.error, phase: 'unknown', onRetry: tasks.reload }) : null,
      current ? h(LocalModelOperation, { operation: current, tasks, compact: true }) : null));
}
function LocalModelsCard({ tasks, config, blocked, onUse, browseZip, label = '生图', manifestFile = 'image-model.json' }) {
  const [sourceZip, setSourceZip] = useState(''), [allowExecute, setAllowExecute] = useState(false), [ackStopped, setAckStopped] = useState(false), [ackUnknown, setAckUnknown] = useState(false);
  const [page, setPage] = useState(0), [opPage, setOpPage] = useState(0), [history, setHistory] = useState(false);
  const [importKey, setImportKey] = useState('');
  const lastImport = tasks.operations.find(j => j.kind === 'import' && (importKey ? j.requestKey === importKey : true));
  const picker = useRef(null);
  const [choosing, setChoosing] = useState(false), [pickerError, setPickerError] = useState(null);
  useEffect(() => () => { picker.current?.abort(); picker.current = null; }, []);
  const unavailable = blocked || tasks.busy || tasks.backendBusy || tasks.phase !== 'ready' || Boolean(tasks.pendingKey);
  async function chooseZip() {
    if (unavailable || picker.current) return;
    const controller = new AbortController();
    picker.current = controller;
    setChoosing(true);
    setPickerError(null);
    try {
      const result = await browseZip(controller);
      if (controller.signal.aborted || result.data?.cancelled) return;
      if (result.ok && typeof result.data?.path === 'string' && result.data.path) setSourceZip(result.data.path);
      else setPickerError(result.error || { message: '没有取得文件名，请重新浏览文件。' });
    } catch {
      if (!controller.signal.aborted) setPickerError({ message: '无法取得选中的文件，请重新浏览文件。' });
    } finally {
      if (picker.current === controller) { picker.current = null; setChoosing(false); }
    }
  }
  const action = (kind, modelId) => {
    if (unavailable || (kind === 'import' && (picker.current || !sourceZip.trim())) || !globalThis.crypto?.randomUUID) return;
    const requestKey = globalThis.crypto.randomUUID();
    if (kind === 'import') setImportKey(requestKey);
    tasks.mutate(kind, { requestKey, ...(modelId ? { modelId } : { sourceZip: sourceZip.trim() }),
      ...(kind === 'start' ? { allowExecute } : {}), ...(kind === 'recover' ? { acknowledgeStopped: ackStopped } : {}) });
  };
  const currentPage = Math.min(page, Math.max(0, Math.ceil(tasks.items.length / 10) - 1)), operationPage = Math.min(opPage, Math.max(0, Math.ceil(tasks.operations.length / 10) - 1));
  const pagination = (current, length, set) => length > 10 ? h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn ghost', disabled: current === 0, onClick: () => set(current - 1) }, '上一页'),
    h('span', null, (current + 1) + ' / ' + Math.ceil(length / 10)), h('button', { className: 'sc-btn ghost', disabled: (current + 1) * 10 >= length, onClick: () => set(current + 1) }, '下一页')) : null;
  return h('details', { className: 'sc-sect sc-mem-card sc-image-models' }, h('summary', null, '本地模型包 · 导入与启停'),
    h('p', { className: 'note' }, '导入只检查和保存文件；启动会执行包内程序，可能占用内存/显存。启动不处理材料、不自动选用。已有手动服务也可继续用下方模型设置。'),
    h('div', { className: 'sc-mem-toolbar' },
      h('button', { type: 'button', className: 'sc-btn ghost', disabled: unavailable || choosing, onClick: chooseZip }, choosing ? '正在选择文件…' : '浏览文件'),
      h('span', { role: 'status', style: { overflowWrap: 'anywhere' } }, sourceZip ? sourceZip.split(/[\\/]/).pop() : '尚未选择 ZIP 文件')),
    pickerError ? h(MemErrorBlock, { error: pickerError }) : null,
    h('p', { className: 'note' }, '使用已准备好的完整模型包，须含' + manifestFile + '、运行程序、依赖、权重及许可文件。普通权重ZIP不能直接启动；不会自动下载或安装依赖。'),
    h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn', disabled: unavailable || choosing || !sourceZip.trim() || !globalThis.crypto?.randomUUID, onClick: () => action('import') }, '导入模型包'),
      h('button', { className: 'sc-btn ghost', disabled: tasks.busy, onClick: tasks.reload }, '刷新模型包')),
    lastImport ? h('div', { 'aria-live': 'polite', 'aria-label': '本页导入结果' }, h(LocalModelOperation, { operation: lastImport, tasks, compact: true })) : null,
    tasks.error ? h(MemErrorBlock, { error: tasks.error, phase: 'unknown', onRetry: tasks.reload }) : null,
    tasks.action.error ? h(MemErrorBlock, { error: tasks.action.error, phase: tasks.action.phase, onRetry: tasks.reload }) : null,
    tasks.pendingKey ? h('div', { className: 'sc-mem-confirm' }, h('p', { role: 'alert' }, '上次提交结果尚未确认。先刷新检查操作记录；没有自动重发。'),
      h('label', null, h('input', { type: 'checkbox', checked: ackUnknown, onChange: e => setAckUnknown(e.target.checked) }), '我已核对后台及旧进程，允许进行新的操作'),
      h('button', { className: 'sc-btn ghost', disabled: tasks.busy || !ackUnknown, onClick: () => { tasks.acknowledge(); setAckUnknown(false); } }, '解除未确认操作锁')) : null,
    h('label', null, h('input', { type: 'checkbox', checked: allowExecute, disabled: unavailable, onChange: e => setAllowExecute(e.target.checked) }), '我已核对来源与许可，允许启动所选模型包内的程序'),
    tasks.items.some(m => m.recoveryRequired) ? h('label', { className: 'sc-voicec-field' }, h('span', null, h('input', { type: 'checkbox', checked: ackStopped, disabled: unavailable, onChange: e => setAckStopped(e.target.checked) }), '我已在原程序中核对并停止旧模型进程')) : null,
    !tasks.items.length ? h('p', null, tasks.phase === 'ready' ? '还没有导入本地' + label + '模型包。' : tasks.phase === 'loading' ? '正在读取模型包…' : '模型包列表尚未确认。') : null,
    h('div', { className: 'sc-image-jobs' }, tasks.items.slice(currentPage * 10, currentPage * 10 + 10).map(m => h('article', { className: 'sc-mem-card', key: m.id, 'data-image-model': m.id },
      h('div', { className: 'sc-mem-card-hd' }, h('b', null, m.label + ' · ' + m.version), h('span', { className: 'sc-mem-pill' }, tasks.phase === 'ready' ? LOCAL_MODEL_LABELS[m.state] : '状态待刷新')),
      h('p', { className: 'note' }, '模型：' + m.model + ' · 许可：' + m.licenses.map(l => l.spdx).join('、')),
      h('p', { className: 'note' }, '导入：' + new Date(m.createdAt).toLocaleString('zh-CN') + ' · 副本 ' + m.id.slice(-8)),
      config?.source === 'local' && config.local.managedModelId === m.id ? h('p', { role: 'status' }, '当前选用' + (m.state === 'running' ? '' : '，需要先启动并重新选用')) : null,
      m.recoveryRequired ? h('p', { role: 'alert' }, '上次进程的状态未确认，不能重复启动。核对原进程已停止后解除遗留记录；不会按旧进程号终止程序。') : null,
      h('div', { className: 'sc-mem-toolbar' },
        m.state === 'installed' ? h('button', { className: 'sc-btn', disabled: unavailable || !allowExecute, onClick: () => action('start', m.id) }, '启动模型') : null,
        m.owned ? h('button', { className: 'sc-btn ghost', disabled: unavailable, onClick: () => action('stop', m.id) }, '停止模型') : null,
        m.state === 'running' ? h('button', { className: 'sc-btn', disabled: unavailable, onClick: () => onUse(m.id) }, config?.source === 'local' && config.local.managedModelId === m.id ? '重新选用此模型' : '选用此模型') : null,
        h('button', { className: 'sc-btn ghost', disabled: unavailable || m.state !== 'installed' || m.owned || m.recoveryRequired, onClick: () => action('detach', m.id), title: '只解除登记，保留模型文件和源 ZIP' }, '解除关联'),
        m.recoveryRequired ? h('button', { className: 'sc-btn ghost', disabled: unavailable || !ackStopped, onClick: () => action('recover', m.id) }, '解除遗留记录') : null)))),
    pagination(currentPage, tasks.items.length, setPage),
    h('details', { open: history, onToggle: e => setHistory(e.currentTarget.open) }, h('summary', null, '模型操作记录（' + tasks.operations.length + '）'),
      history ? h('div', { className: 'sc-image-jobs' }, tasks.operations.slice(operationPage * 10, operationPage * 10 + 10).map(j => h(LocalModelOperation, { key: j.jobId, operation: j, tasks })), pagination(operationPage, tasks.operations.length, setOpPage)) : null));
}

function ImageModelTaskDock(props) { return h(LocalModelTaskDock, props); }
function ImageModelsCard(props) { return h(LocalModelsCard, { ...props, browseZip: controller => requestNativeWindow('/zip', { base: '/surfcore-api/model-files', domain: 'model-files', label: '模型文件选择器' }, controller) }); }
