/* 只展示真实提问结果，组件卸载取消本机等待。 */
function SensesDialogue({ jobs, onRemove, writable, onBusy, question, onQuestion, onClear }) {
  const brainApi = useMemo(() => createBrainApi(memRequest), []);
  const brain = useMemoryLoad(signal => brainApi.status(signal,'senses'), []);
  const ref = useRef(null);
  if (!ref.current) ref.current = createSensesDialogueState({ api: createSensesDialogueApi(memRequest) });
  const store = ref.current, [state, setState] = useState(store.snapshot), [confirm, setConfirm] = useState(false);
  const busy = ['submitting', 'recovering'].includes(state.phase), key = jobs.map(j => j.jobId).join('|');
  useEffect(() => { const off = store.subscribe(setState); store.start(); return () => { off(); store.stop(); onBusy(false); }; }, [store]);
  useEffect(() => { onBusy(busy); }, [busy]);
  const configured = brain.data, model = configured?.selected?.model, provider = configured?.selected?.provider;
  const ready = brain.phase === 'ready' && configured?.state === 'ready' && configured.config?.source === 'host' && !!provider && !!model;
  const modelKey = JSON.stringify([ready, provider, model]);
  useEffect(() => { setConfirm(false); store.reset(); }, [key, question, modelKey]);
  return h('section', { className: 'sc-sect sc-mem-card', 'aria-label': '用识别结果提问' },
    h('h3', null, '用识别结果提问'),
    h('p', { className: 'note' }, '可以把视觉和听觉结果放在一起提问。只使用识别文字，不会重新识别或上传原件；提交时后台会重新核对所选任务和材料。'),
    h('p', null, '当前大脑：' + (model && provider ? provider + ' · ' + model : '模型尚未确认') + (ready ? '' : ' · 尚未确认就绪')),
    brain.error ? h(MemErrorBlock, { error: brain.error, phase: brain.phase, onRetry: brain.reload }) : null,
    h('button', { className: 'sc-btn ghost', disabled: busy, onClick: () => { setConfirm(false); brain.reload(); } }, '刷新大脑状态'),
    !jobs.length ? h('p', null, '请在已完成的识别任务上勾选「用于提问」，一次最多5项。') : h('div', null,
      jobs.map(job => h('div', { key: job.jobId, className: 'sc-mem-toolbar' }, h('span', { style: { overflowWrap: 'anywhere' } }, (job.kind === 'vision' ? '视觉' : '听觉') + ' · ' + job.model + ' · ' + new Date(job.createdAt).toLocaleString('zh-CN')),
        h('button', { className: 'sc-btn ghost', disabled: busy, onClick: () => onRemove(job.jobId), 'aria-label': '移除任务 ' + job.jobId }, '移除')))),
    h('label', { className: 'sc-voicec-field' }, '想问大脑什么', h('textarea', { className: 'sc-mem-input', 'aria-label': '识别结果提问', rows: 3, value: question, maxLength: 2000, disabled: busy,
      onChange: e => { onQuestion(e.target.value); setConfirm(false); store.reset(); } })),
    h('button', { className: 'sc-btn ghost', disabled: busy || !jobs.length && !question, onClick: () => { setConfirm(false); onClear(); } }, '清空材料与问题'),
    h('label', { className: 'sc-mem-note' }, h('input', { type: 'checkbox', checked: confirm, disabled: busy || !ready || !jobs.length,
      onChange: e => setConfirm(e.target.checked) }), ' 本次允许将所选识别文字交给当前大脑模型处理（可能计费）'),
    h('p', { className: 'note' }, '仅文字回答，不执行收藏、改记忆或发送媒体等模型动作。问题会按内核现有机制进入私密记忆和对话；识别结果不因此额外自动收录长期记忆。'),
    !writable ? h('p', { role: 'alert' }, '请回内核页启动内核，再回来刷新。') : !ready ? h('p', { role: 'alert' }, '请先在大脑页启用模型，并启动内核；回来刷新大脑状态。') : null,
    h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn', disabled: busy || !ready || !writable || !jobs.length || !question.trim() || !confirm,
      onClick: () => { setConfirm(false); store.ask({ jobIds: jobs.map(j => j.jobId), mediaIds: [...new Set(jobs.flatMap(j => j.mediaIds))], question, useText: true,
        brainSelection: { source: 'host', model, provider } }, (configured.config.timeoutMs || 60000) * 2 + 10000); } }, state.phase === 'recovering' ? '正在取回上次结果…' : busy ? '大脑正在回答…' : '使用所选结果提问'),
      busy ? h('button', { className: 'sc-btn ghost', onClick: store.cancel }, '停止等待回答') : null,
      state.lastKey ? h('button', { className: 'sc-btn ghost', disabled: busy || !writable, onClick: () => { setConfirm(false); store.recover(); } }, state.phase === 'recovering' ? '正在取回…' : '取回上次回答') : null),
    state.lastKey ? h('p', { className: 'note' }, '已保留上次提问编号。断线或切页后可取回本机已保存的回答，不会再次调用模型；未保存完整结果时会显示未知。') : null,
    state.error ? h(MemErrorBlock, { error: state.error, phase: state.phase }) : null,
    state.phase === 'success' ? h('div', { role: 'status' }, h('h4', null, state.recovered ? '上次提问的结果（已取回）' : state.data.state === 'silent' ? '大脑本次选择不回答' : '大脑回答'),
      state.data.question ? h('p', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, '原问题：' + state.data.question) : null,
      state.recovered && state.data.state === 'silent' ? h('p', null, '大脑在这次提问中选择不回答。') : null,
      h('p', { className: 'note' }, state.data.model ? '实际返回模型：' + state.data.model : '本次接口未返回实际模型标识'),
      state.data.text ? h('p', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, state.data.text) : null) : null);
}
