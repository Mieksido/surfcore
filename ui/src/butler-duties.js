const pendingButlerModelSave = {current:null};
function ButlerModelEditor({savedModels, pendingModelSave = pendingButlerModelSave}) {
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const options = {base:'/surfcore-api/butler',domain:'butler',label:'管家模型'};
  const selection = useMemoryLoad(async signal => {
    if (pendingModelSave.current) await pendingModelSave.current;
    if (signal?.aborted) return {ok:false,aborted:true};
    const out = await memRequest('/model',{...options,signal});
    if (!out.ok) return out;
    const data = out.data ?? out.raw;
    const pair = data?.selection;
    if (pair !== null && !(pair?.provider === '' && pair.model === '') && !(typeof pair?.provider === 'string' && pair.provider.trim() && typeof pair.model === 'string' && pair.model.trim())) {
      return {ok:false,error:{code:'model.selection.invalid-response',message:'无法确认已保存的管家模型',hint:'请重新读取当前选择',unknown:true,retryable:true}};
    }
    return {...out,data};
  },[]);
  const [draft,setDraft] = useState(null);
  const action = useMemoryAction();
  const confirmed = selection.phase === 'ready';
  const current = confirmed ? selection.data.selection : null;
  async function save() {
    const write = memRequest('/model',{...options,method:'POST',body:draft});
    pendingModelSave.current = write;
    let out;
    try { out = await write; }
    finally { if (pendingModelSave.current === write) pendingModelSave.current = null; }
    if (alive.current) await selection.reload();
    const receipt = out.data ?? out.raw;
    if (out.ok && receipt?.selection?.provider === draft.provider && receipt.selection.model === draft.model) return out;
    if (out.ok || out.error?.unknown || out.error?.notWired || out.status >= 500) {
      return {ok:false,error:{code:out.error?.code || 'model.selection.receipt',message:'本次保存回执未确认',hint:'请以重新读取的当前选择为准。',unknown:true,retryable:true}};
    }
    return out;
  }
  const savedOnly = Array.isArray(savedModels);
  const keyOf = p => p?.model ? JSON.stringify([p.provider,p.model]) : '';
  const present = draft ?? current;
  const available = p => p?.model === '' || savedModels.some(item => keyOf(item) === keyOf(p));
  return h('section',{className:'sc-model-card','aria-labelledby':'duty-model-heading'},
    h('h2',{id:'duty-model-heading'},'管家模型'),
    selection.phase==='loading' && h('p',{role:'status'},'正在读取管家模型…'),
    selection.error && h(MemErrorBlock,{phase:'unknown',error:selection.error,onRetry:selection.reload,retryLabel:'重新读取当前选择'}),
    savedOnly ? h('label',{className:'sc-mem-field'},'已保存的模型',h('select',{
      disabled:action.busy || !confirmed,value:keyOf(present),
      onChange:e=>setDraft(savedModels.find(item=>keyOf(item)===e.target.value) ?? {provider:'',model:''})},
      h('option',{value:''},'跟随 DSH 当前模型'),
      present && !available(present) && h('option',{value:keyOf(present),disabled:true},present.provider+' / '+present.model+'（未列入已保存模型）'),
      savedModels.map(item=>h('option',{key:keyOf(item),value:keyOf(item)},item.provider+' / '+item.model)))) :
      h(HostModelPicker,{pair:draft ?? current,follow:true,busy:action.busy,onChange:setDraft}),
    h('button',{type:'button',disabled:action.busy || !draft || !confirmed || savedOnly && !available(draft) || draft.provider === current?.provider && draft.model === current?.model,onClick:()=>action.run('保存管家模型',save)},action.busy?'保存中…':'保存管家模型'),
    action.error && h(MemErrorBlock,{phase:action.phase,error:action.error}),
    confirmed && h('p',{role:'status'},current?.model?'已保存：'+current.provider+' / '+current.model:current?'跟随 DSH 当前模型':'尚未选择管家模型'));
}
function ButlerDutyGroup({group, disabled, submit, expanded, onToggle}) {
  const bodyId = 'sc-duty-body-'+group.packId;
  const [selected, select] = useState('开发者默认');
  const [name, rename] = useState('');
  const action = (label, run, extra={}) => h('button',{type:'button',disabled,onClick:run,...extra},label);
  const send = fields => submit({packId:group.packId,...fields});
  const lane = supervised => {
    const rows = group.capabilities.filter(item => item.supervised === supervised);
    const title = supervised ? '启用监管' : '停止监管';
    return h('section',{key:title,'aria-label':title}, h('h4',null,title),
      rows.length ? rows.map(item => h('article',{key:item.id}, h('strong',{title:item.description},item.title), h('small',null,item.id),
        h('small',null,item.enabled === true ? '能力已启用' : item.enabled === false ? '能力已禁用' : '能力状态未知'),
        action(supervised?'停止监管':'启用监管',()=>send({action:'set',capabilityId:item.id,supervised:!supervised}),{'aria-label':(supervised?'停止监管 ':'启用监管 ')+item.id}))) : h('p',null,'暂无'));
  };
  const preset = group.presets.includes(selected) ? selected : '开发者默认';
  return h('section',{className:'sc-duty-group'},
    h('h3',{'aria-label':group.packId},h(ModuleFoldButton,{className:'sc-duty-toggle',expanded,onToggle,bodyId,title:group.packId},
      h('span',null,group.packId))),
    h('div',{id:bodyId,hidden:!expanded},h('details',null,h('summary',null,'预设'),
    h('div',null,h('select',{'aria-label':'监管预设',disabled,value:preset,onChange:e=>select(e.target.value)},group.presets.map(p=>h('option',{key:p},p))),
      action('应用',()=>send({action:'apply',name:preset})),
      h('input',{'aria-label':'个人预设名称',placeholder:'个人预设名称',maxLength:80,value:name,disabled,onChange:e=>rename(e.target.value)}),
      action(group.presets.includes(name.trim())?'覆盖预设':'保存预设',()=>send({action:'save',name:name.trim()}),{disabled:disabled||!name.trim()||name.trim()==='开发者默认'}))),
    h('div',{className:'sc-duty-lanes'},[lane(false),lane(true)])));
}
function uniqueDutyKeys(keys) {
  return keys.every(key => typeof key === 'string' && key.trim().length > 0) && new Set(keys).size === keys.length;
}
function isDutySnapshot(value) {
  if (typeof value?.version !== 'string' || !value.version.trim() || !Array.isArray(value.groups)) return false;
  return uniqueDutyKeys(value.groups.map(group => group?.packId)) && value.groups.every(group =>
    Array.isArray(group.presets) && uniqueDutyKeys(group.presets) && group.presets.includes('开发者默认') &&
    Array.isArray(group.capabilities) && uniqueDutyKeys(group.capabilities.map(item => item?.id)) &&
    group.capabilities.every(item => typeof item.title === 'string' && typeof item.description === 'string' && typeof item.supervised === 'boolean'));
}
function confirmsDutyCommand(snapshot, command) {
  if (snapshot.version === command.version) return false;
  const group = snapshot.groups.find(group => group.packId === command.packId);
  if (command.action === 'set') return group?.capabilities.some(item => item.id === command.capabilityId && item.supervised === command.supervised);
  return group?.presets.includes(command.name);
}
function describeDutyReadback(command, snapshot) {
  const group = snapshot.groups.find(group => group.packId === command.packId);
  if (!group) return '当前监管清单中已没有此模块。';
  if (command.action === 'set') {
    const item = group.capabilities.find(item => item.id === command.capabilityId);
    if (!item) return '当前清单中已没有这项一级能力。';
    return item.title + '目前' + (item.supervised ? '已启用监管。' : '已停止监管。');
  }
  if (command.action === 'save') {
    return group.presets.includes(command.name) ? '当前清单中有预设「' + command.name + '」。' : '当前清单中没有预设「' + command.name + '」。';
  }
  return '已读取当前监管组合，请核对两栏中的能力。';
}
function ButlerDuties({unconfirmedDuty,pendingModelSave,active}) {
  const [state, display] = useState({snap:null,busy:false,message:'正在读取监管清单…'});
  const [expanded, setExpanded] = useState({});
  const command = useRef(null), refresh = useRef(null);
  useEffect(()=>{
    if (!active) return;
    let alive=true, sequence=0, current, writing=false, timer, pending=false, snap=null;
    const dutyChannel = openRefreshChannel('surfcore:butler-duties-changed');
    let hintDuringWrite, waitingForWrite = false;
    async function load(body, fromHint=false) {
      if (!alive || document.hidden) return;
      if (writing) { if (!body) pending=true; return; }
      const previous = unconfirmedDuty.current;
      if (previous?.request) {
        if (waitingForWrite) return;
        waitingForWrite = true;
        display({snap:null,busy:true,message:'正在提交…'});
        await previous.request;
        waitingForWrite = false;
        return load();
      }
      clearTimeout(timer);
      current?.abort(); current=new AbortController();
      const generation=++sequence;
      writing=Boolean(body);
      if (body) display({snap,busy:true,message:'正在提交…'});
      const request=memRequest('/duties',{base:'/surfcore-api/butler',domain:'butler',label:'管家职能',method:body?'POST':'GET',body,signal:current.signal});
      const operation = body ? {body,request} : null;
      if (operation) unconfirmedDuty.current = operation;
      const result = await request;
      const next = result.raw ?? result.data;
      const valid = result.ok && isDutySnapshot(next) && (!body || confirmsDutyCommand(next,body));
      const error = result.error;
      const rejected = body && ['butler.duties.conflict','butler.duties.invalid'].includes(error?.code);
      if (operation) {
        operation.request = null;
        if (valid) operation.receipt = {message:{save:'已保存监管预设。',apply:'已应用监管预设。',set:'已更新监管状态。'}[body.action]};
        if (rejected) operation.receipt = {message:['监管操作未应用。',error.message,error.hint,error.code].filter(Boolean).join(' ')};
        // Keep the receipt if the submitting tab has closed. Its replacement reads the current lanes.
        // An interrupted POST may already be committed. Peers only receive a request to read.
        const sender = alive ? dutyChannel : openRefreshChannel('surfcore:butler-duties-changed');
        try { sender?.postMessage('refresh'); } finally { if (!alive) sender?.close(); }
      }
      if (!alive || generation!==sequence) return;
      writing=false;
      const latestOperation = unconfirmedDuty.current;
      const receipt = latestOperation?.receipt;
      const pendingDuty = receipt ? null : latestOperation?.body;
      if (receipt && (valid || operation === latestOperation)) unconfirmedDuty.current = null;
      if (valid) {
        const alreadyShown=fromHint && next.version===snap?.version;
        snap=next;
        if (!alreadyShown || receipt) display({snap,busy:false,message:pendingDuty
          ? '本次提交结果无法确认。' + describeDutyReadback(pendingDuty,snap)
          : receipt?.message || ''});
      } else {
        snap=null;
        const message = pendingDuty ? '提交结果暂时无法确认，请读取当前监管清单。' : '监管状态暂时无法确认。';
        const details = pendingDuty ? [error?.message,error?.code] : [error?.message,error?.hint,error?.code];
        const text = rejected ? receipt.message : [receipt?.message,message,...details].filter(Boolean).join(' ');
        display({snap,busy:false,message:text,failed:true});
      }
      const needsHintRead=body && snap && hintDuringWrite && hintDuringWrite!==snap.version;
      hintDuringWrite=undefined;
      if (pending) {pending=false; void load();}
      else if (needsHintRead) void load(undefined,true);
      else if (!document.hidden && snap) timer=setTimeout(()=>load(),5000);
    }
    function sync(){
      if(document.hidden){clearTimeout(timer); if(!writing){sequence++;current?.abort();} return;}
      void load();
    }
    if (dutyChannel) dutyChannel.onmessage = event => { if (event.data === 'refresh') sync(); };
    function onDutyVersion({detail}) {
      if (document.hidden) return;
      if (writing) { hintDuringWrite=detail; return; }
      if (snap?.version!==detail && (snap || !unconfirmedDuty.current)) void load(undefined,true);
    }
    window.addEventListener('surfcore:butler-duty-version',onDutyVersion);
    refresh.current=sync;
    command.current=fields=>{if(snap && !writing) void load({...fields,version:snap.version});};
    document.addEventListener('visibilitychange',sync); window.addEventListener('focus',sync);
    const unsubscribe=subscribeModuleChanges(sync);window.addEventListener('online',sync);sync();
    return ()=>{alive=false;clearTimeout(timer);
      // A submitted write belongs to the shell. A tab owns only its pending reads.
      if (!writing) current?.abort();
      command.current=null;refresh.current=null;
      document.removeEventListener('visibilitychange',sync);window.removeEventListener('focus',sync);
      window.removeEventListener('surfcore:butler-duty-version',onDutyVersion);
      dutyChannel?.close();unsubscribe();window.removeEventListener('online',sync);};
  },[unconfirmedDuty,active]);
  return h('div',{className:'sc-duties','aria-busy':state.busy},
    active && h(ButlerModelEditor,{pendingModelSave}),
    state.message && h('p',{role:'status'},state.message),state.failed && h('button',{type:'button',onClick:()=>refresh.current?.()},'刷新清单'),
    state.snap?.groups.length===0 && h('p',null,'当前没有已登记的一级能力。'),
    state.snap?.groups.map(group=>h(ButlerDutyGroup,{key:group.packId,group,disabled:state.busy,
      expanded:expanded[group.packId]===true,onToggle:()=>setExpanded(current=>({...current,[group.packId]:current[group.packId]!==true})),
      submit:fields=>command.current?.(fields)})));
}
