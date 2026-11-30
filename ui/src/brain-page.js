/* 构建时内联到既有 UI 工厂；依赖共享组件和 hooks，不认识内核实现。 */
function HostModelPicker({pair, onChange, follow = false, legacy = false, busy}) {
  const api = useMemo(() => createBrainApi(memRequest), []);
  const catalog = useMemoryLoad(signal => api.models(signal), []);
  const entries = catalog.data?.models ?? [];
  const value = legacy || !follow && !pair?.model ? '' : JSON.stringify([pair?.provider || '',pair?.model || '']);
  const hasChoice = entries.some(m => m.provider === pair?.provider && m.model === pair?.model);
  return h('div', {className:'sc-mem-field'},h('label',null,'DSH 模型 ',
    h('select', {value, disabled:busy || catalog.phase === 'loading', onChange:e => {
      const [provider,model] = JSON.parse(e.target.value); onChange({provider,model});
    }}, h('option',{value:'',disabled:true},'请选择模型'),
      follow && h('option',{value:JSON.stringify(['',''])},'跟随 DSH 当前模型'),
      pair?.model && !hasChoice && h('option',{value,disabled:true},pair.provider+' / '+pair.model+'（待核对）'),
      entries.map(m => {const key = JSON.stringify([m.provider,m.model]); return h('option',{key,value:key},m.provider+' / '+(m.name||m.model));}))),
    h('button',{type:'button',className:'sc-btn ghost',disabled:busy || catalog.phase==='loading',onClick:catalog.reload},'刷新模型清单'),
    catalog.error ? h(MemErrorBlock,{error:catalog.error}) : h('small',{role:'status'},catalog.phase==='loading'?'正在读取模型…':catalog.data?.partial?'部分服务暂时无法读取':catalog.data && !entries.length?'当前没有可确认的远程模型':''));
}
function SessionModelSetting({role,config,busy,save}) {
  const [draft,setDraft] = useState(null);
  const encode = p => p ? JSON.stringify([p.provider,p.model]) : '';
  const current = encode(config.roleModels?.[role]);
  const selected = draft ?? current;
  useEffect(() => { if (draft === current) setDraft(null); },[draft,current]);
  return h('div',{className:'sc-mem-field'},h('label',null,'会话模型 ',h('select',{value:selected,disabled:busy,onChange:e=>setDraft(e.target.value)},
    h('option',{value:''},'跟随 DSH 当前模型'),...(config.savedModels ?? []).map(p=>h('option',{key:encode(p),value:encode(p)},p.provider+' / '+p.model)))),
    h('button',{type:'button',className:'sc-btn',disabled:busy || selected===current,onClick:()=>{
      const [provider,model]=selected ? JSON.parse(selected) : ['','']; save({forRole:role,provider,model});
    }},'保存会话选择'), role==='senses' && h('small',null,'此模型回答识别结果的文字提问。原件识别模型在视觉和听觉页配置。'),
    role==='coding' && h('small',null,'此模型用于制定含编码申请的计划。实际执行使用主人选定的编码器。'));
}
const sessionLabels={configured:'已配置',tracked:'已有记录',unattached:'未接入',ready:'可用',disabled:'已禁用',stopped:'内核已停止',unavailable:'不可用',busy:'处理中',idle:'空闲',unused:'尚未使用',unmounted:'内核会话未挂载','awaiting-configuration':'等待配置','invalid-configuration':'配置无效',judging:'正在判断',closed:'已关闭',unknown:'状态未知'};
const sessionStateLabel=state=>sessionLabels[state]||'状态未知';
const codingStateLabel = state => ({pending:'等待主人审批',denied:'主人已拒绝',permission:'等待权限',renewal:'等待续期',dispatching:'正在提交',created:'已创建',submitted:'已提交','turn-ended':'本轮结束',blocked:'受阻','turn-stopped':'本轮已停止',quota:'达到目录上限','system-quota':'系统配额无法确认','permission-changed':'会话权限或目录已变化'}[state] || '状态未知');
function SessionPromptEditor({session, busy, save}) {
  const makeNew = () => ({id:'user-'+crypto.randomUUID(), name:'', prompt:'', variableTemplate:'{{输入}}', revision:0});
  const [draft, setDraft] = useState(() => session ? null : makeNew());
  const value = draft ?? session;
  const official = session && !session.custom;
  const stale = Boolean(session && draft && draft.revision !== session.revision);
  const dirty = !session || ['name','prompt','variableTemplate'].some(key => value[key] !== session[key]);
  const write = (key,text) => setDraft({...value,[key]:text});
  const field = (label,key,rows) => h('label',{className:'sc-mem-field'},label,
    h('textarea',{className:'sc-mem-input',value:value[key],maxLength:8000,rows,disabled:busy,onChange:e=>write(key,e.target.value)}));
  async function submit(reset=false) {
    const {id,name,prompt,variableTemplate,revision} = value;
    const body = official ? {sessionPreset:reset ? {id,revision,reset:true} : {id,revision,prompt,variableTemplate}} : {userSession:{id,name,prompt,variableTemplate,revision}};
    const receipt = await save(body);
    if (receipt?.ok && receipt.data?.session?.id === id) setDraft(session ? null : makeNew());
  }
  return h('details',{className:'sc-mem-field'},h('summary',null,session ? '编辑提示词' : '新建会话'),
    !official && h('label',{className:'sc-mem-field'},'会话名称',h('input',{className:'sc-mem-input',value:value.name,maxLength:100,disabled:busy,onChange:e=>write('name',e.target.value)})),
    field('固定提示词','prompt',5),
    official && ['behavior','worldview-training','value-training','ideal-training'].includes(session.id) && h('small',null,'{{节点指令}} 会带入当前步骤的具体任务。'),
    field('可变输入模板','variableTemplate',3),
    h('small',null,'{{输入}} 代表本次完整输入。输入是 JSON 对象时，可用 {{输入.字段名}} 取其中一个字段。'),
    stale && h('p',{role:'status'},'此会话已在别处更新。草稿仍在，请核对后载入已保存版本。'),
    h('div',{className:'sc-mem-actions'},h('button',{type:'button',className:'sc-btn',disabled:busy || stale || !dirty || (!official && !value.name.trim()),onClick:()=>submit()},session?'保存提示词':'创建会话'),
      draft && session && h('button',{type:'button',className:'sc-btn ghost',disabled:busy,onClick:()=>setDraft(null)},'载入已保存版本'),
      official && session.modified && h('button',{type:'button',className:'sc-btn ghost',disabled:busy || stale || dirty,onClick:()=>submit(true)},'恢复官方提示词')));
}
function brainModelDraft({source,enabled,provider,model,timeoutMs,maxOutputTokens,temperature}) {
  return {source,enabled,provider,model,timeoutMs,maxOutputTokens,temperature};
}
function BrainPage({ onBack }) {
  const api = useMemo(() => createBrainApi(memRequest), []);
  const status = useMemoryLoad((signal) => api.status(signal), []);
  const sessions = useMemoryLoad((signal) => api.sessions(signal), []);
  const [workingOnly, setWorkingOnly] = useState(false);
  const reloadSessions = useRef(sessions.reload);
  reloadSessions.current = sessions.reload;
  useEffect(() => {
    const refreshVisible = () => { if (!document.hidden) reloadSessions.current(); };
    document.addEventListener('visibilitychange', refreshVisible);
    return () => document.removeEventListener('visibilitychange', refreshVisible);
  }, []);
  const sessionRows = sessions.data?.sessions ?? [];
  const workingRows = sessionRows.filter(item => item.state === 'busy' || item.state === 'judging');
  const action = useMemoryAction();
  const [draft, setDraft] = useState(null);
  const active = useRef(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; active.current?.abort(); }, []);
  useEffect(() => {
    if (!draft && status.data?.config) setDraft(brainModelDraft(status.data.config));
  }, [status.data, draft]);
  const change = (name, value) => setDraft((old) => ({ ...old, [name]: value }));
  const run = (label, fn, updateDraft = true) => action.run(label, async () => {
    const ctrl = new AbortController(); active.current = ctrl;
    try {
      const out = await fn(ctrl.signal);
      if (mounted.current && out?.ok) {
        if (updateDraft && out.data?.config) setDraft(brainModelDraft(out.data.config));
        await Promise.all([status.reload(), sessions.reload()]);
      }
      return out;
    } finally { if (active.current === ctrl) active.current = null; }
  });
  const field = (label, name, type = 'text', hint) => h('label', { className: 'sc-mem-field' }, h('span', null, label),
    h('input', { className: 'sc-mem-input', type, value: draft?.[name] ?? '', disabled: action.busy,
      onChange: (e) => change(name, type === 'number' ? Number(e.target.value) : e.target.value) }),
    hint ? h('small', null, hint) : null);
  const data = status.data;
  const states = { disabled: '已禁用', stopped: '内核尚未启动', ready: '模型接口已配置', unavailable: '宿主模型不可用' };
  const title = data?.selected?.model || (data?.config?.source === 'host' ? '尚未读到 DSH 当前模型' : '尚未配置模型');
  return h('div', { className: 'sc-page' },
    h('div', { className: 'top' }, h('h2', null, '大脑'), h('span', { className: 'en' }, 'BRAIN')),
    h('p', { className: 'note' }, '大脑将记忆与人格提示词交给模型。'),
    h('div',{className:'sc-sect'},h('div',{className:'sc-mem-actions'},h('h3',null,'当前会话与提示词'),h('button',{className:'sc-btn ghost',disabled:sessions.phase==='loading',onClick:sessions.reload},'刷新会话')),
      h(SessionPromptEditor,{busy:action.busy,save:body=>run('创建会话',signal=>api.save(body,signal),false)}),
      sessions.phase==='loading'?h('p',{role:'status'},'正在读取会话…'):null,
      sessions.error?h(MemErrorBlock,{error:sessions.error,phase:sessions.phase,onRetry:sessions.reload}):null,
      sessions.phase==='ready' && h('div', {className:'sc-mem-actions'},
        h('label', null, h('input', {type:'checkbox', checked:workingOnly, onChange:e=>setWorkingOnly(e.target.checked)}), '只看正在处理的职责'),
        h('small', null, `更新于 ${new Date(sessions.at).toLocaleTimeString()} · ${sessionRows.length} 类职责中有 ${workingRows.length} 类已确认在处理`)),
      sessions.phase==='ready' && workingOnly && !workingRows.length && h('p', {role:'status'}, '这次读取没有确认正在处理的职责。'),
      sessions.phase==='ready' && !workingOnly && !sessionRows.length && h('p', {role:'status'}, '宿主尚未返回会话职责。'),
      ...(workingOnly ? workingRows : sessionRows).map(item=>h('details',{key:item.id,className:'sc-brain-session','data-session':item.id},
        h('summary',null,h('strong',null,item.name),h('span',null,sessionStateLabel(item.state)),h('small',null,item.purpose)),
        h('small',null,item.custom?'自建会话':item.modified?'官方预设 · 已在本机修改':'官方预设'),
        h(SessionPromptEditor,{session:item,busy:action.busy,save:body=>run('修改会话',signal=>api.save(body,signal),false)}),
        data?.config && (item.id==='butler' ? h(ButlerModelEditor,{savedModels:data.config.savedModels ?? []}) : h(SessionModelSetting,{role:item.id,config:data.config,busy:action.busy,save:body=>run('保存会话选择',signal=>api.save(body,signal),false)})),
        item.rotation?h('p',null,`轮转第 ${item.rotation.generation} 代 · 本代第 ${item.rotation.turn} 轮 · 最近节点 ${item.rotation.lastNode||'尚无'}`):null,
        item.id==='conversation'&&item.snapshot?h('p',null,`对话频道 ${item.snapshot.channels} 个 · 当前轮 ${item.snapshot.turns} 轮 · 待摘要 ${item.snapshot.pending} 轮 · 已有摘要 ${item.snapshot.summaries} 份`):null,
        item.id==='expression'?h('p',null,`模型请求 ${item.pending??'未知'} 个 · 当前模型 ${item.model||'尚未确认'}`):null,
        item.id==='butler'?h('p',null,`判断请求 ${item.pending??'未知'} 个 · 模型会话 ${sessionStateLabel(item.session?.state)} · 轮转第 ${item.session?.generation??'未知'} 代`):null,
        item.id==='coding' && item.items?.length ? h('ul',null,...item.items.map((row,i)=>h('li',{key:i},`${row.engine?.toUpperCase()||'待选择编码器'} · ${codingStateLabel(row.state)}${row.generation ? ' · 第 '+row.generation+' 代' : ''}`))) : null,
        item.snapshot?.windows?.length ? h('ul',null,...item.snapshot.windows.map((row,i)=>h('li',{key:i},`窗口 ${i+1} · ${row.turns} 轮 · 待摘要 ${row.pending} 轮`))) : null,
        item.jobs?.length ? h('ul',null,...item.jobs.map((job,i)=>h('li',{key:i},`${job.kind==='vision'?'图像识别':'声音识别'} · ${job.model||'模型未知'} · ${{queued:'排队中',running:'处理中'}[job.state]||'状态未知'}`))) : null,
        item.fixed.length>0 && h('h4',null,'固定提示词结构'),item.fixed.length>0 && h('ul',null,...item.fixed.map((line,index)=>h('li',{key:index},line))),
        ['coding','senses'].includes(item.id) && item.fixedExcerpt ? h('details',null,h('summary',null,item.id==='coding'?'查看外部编码器的默认提示词':'查看原件识别的默认提示词'),h('p',null,item.fixedExcerpt)) : null,
        item.variable.length>0 && h('h4',null,'可变输入字段'),h('ul',null,...item.variable.map((line,index)=>h('li',{key:index},line)))
      ))),
    h('div', { className: 'sc-sect' }, h('h3', null, '当前模型：' + title),
      h('p', null, status.phase === 'loading' ? '正在读取…' : status.error ? '状态未知，请刷新核对' : states[data?.state] || '状态未知'),
      h('p', { className: 'sc-mem-note' }, '已配置不代表连接成功。测试会真实调用一次模型，可能产生费用。'),
      data?.selected?.provider ? h('p', null, '来源：DSH · ' + data.selected.provider) : null,
      data?.lastModel ? h('p', null, '上次成功使用：' + data.lastModel) : null,
      data?.selected?.error ? h(MemErrorBlock, { error: data.selected.error }) : null,
      data?.lastError ? h(MemErrorBlock, { error: data.lastError, phase: /^model\.(timeout|cancelled|incomplete|network)$/.test(data.lastError.code) ? 'unknown' : 'failed' }) : null,
      h('button', { className: 'sc-btn ghost', disabled: status.phase === 'loading' || action.busy, onClick: () => status.reload() }, '刷新状态'),
      status.error ? h(MemErrorBlock, { error: status.error, phase: status.phase, onRetry: () => status.reload() }) : null),
    draft ? h('div', { className: 'sc-sect' }, h('h3', null, '模型设置'),
      h('label', null, h('input', { type: 'checkbox', checked: draft.enabled, disabled: action.busy, onChange: (e) => change('enabled', e.target.checked) }), ' 启用大脑'),
      h(HostModelPicker,{pair:draft,follow:true,legacy:draft.source==='legacy',busy:action.busy,onChange:pair=>setDraft(old=>({...old,source:'host',...pair}))}),
      h('button',{type:'button',className:'sc-btn ghost',disabled:action.busy || !draft.provider || !draft.model,onClick:()=>run('加入可选模型',signal=>api.save({addModel:true,provider:draft.provider,model:draft.model},signal),false)},'加入可选模型'),
      field('请求超时（毫秒）', 'timeoutMs', 'number'), field('最大输出 token', 'maxOutputTokens', 'number'),
      h('div', { className: 'sc-mem-actions' }, h('button', { className: 'sc-btn', disabled: action.busy || draft.source==='legacy',
        onClick: () => run('保存模型设置', signal => api.save(draft, signal)) }, action.busy ? '处理中…' : '保存设置'),
      h('button', { className: 'sc-btn ghost', disabled: action.busy,
        onClick: () => run('测试已保存配置', (signal) => api.test(signal, (data?.config?.timeoutMs || 60000) + 5000)) }, '测试已保存配置（会调用模型）')),
      h('p', { className: 'sc-mem-note' }, '测试使用后端已保存的配置；未保存的草稿不参与调用。')) : null,
    action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error }) : null,
    action.phase === 'success' ? h('div', { className: 'sc-sect' }, h('p', null, action.label + '：成功'),
      action.data?.text ? h('p', null, action.data.text) : null) : null,
    h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'));
}
