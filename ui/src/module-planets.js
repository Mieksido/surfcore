const moduleChangeEvent = 'surfcore:capabilities-changed';
let moduleChannel = null, moduleListeners = 0;
function openRefreshChannel(topic) {
  try { return new BroadcastChannel(topic); } catch { return null; }
}
function subscribeModuleChanges(refresh) {
  if (++moduleListeners === 1) {
    moduleChannel = openRefreshChannel(moduleChangeEvent);
    if (moduleChannel) moduleChannel.onmessage = event => {
      if (event.data === 'refresh') window.dispatchEvent(new Event(moduleChangeEvent));
    };
  }
  window.addEventListener(moduleChangeEvent, refresh);
  return () => {
    window.removeEventListener(moduleChangeEvent, refresh);
    if (--moduleListeners === 0) { moduleChannel?.close(); moduleChannel = null; }
  };
}
function notifyModuleChange({local=true}={}) {
  if (local) window.dispatchEvent(new Event(moduleChangeEvent));
  const channel = moduleChannel ?? openRefreshChannel(moduleChangeEvent);
  try { channel?.postMessage('refresh'); } finally { if (channel !== moduleChannel) channel?.close(); }
}
function moduleStateLabel(state) {
  return ({'installed-disabled':'已安装，未运行',running:'运行中',starting:'正在启动',stopping:'正在停止',stopped:'已停止',idle:'待启动',fault:'故障'})[state] || '状态未知';
}
function useInstalledModules(active) {
  const [list,setList]=useState({phase:'loading',rows:[]});
  const refreshRef=useRef(null);
  useEffect(()=>{
    if(!active)return;
    let request,timer;
    // A replacement read must also satisfy callers waiting for the post-write snapshot.
    const waitingForSnapshot = new Set();
    function finishSnapshot() {
      for (const resolve of waitingForSnapshot) resolve();
      waitingForSnapshot.clear();
    }
    function suspend(){clearTimeout(timer);request?.abort();}
    async function refresh(){
      suspend();
      if(document.hidden)return;
      const ctrl=new AbortController();request=ctrl;
      try {
        const result=await reflexModsApi.packages(ctrl.signal);
        if(ctrl.signal.aborted)return;
        const rows=result.data?.packages;
        const valid=result.ok && result.data?.state==='ready' && validInstalledRows(rows);
        const writeReady=result.data?.state==='ready' && result.data.busy===false && result.data.replacementActive===false;
        setList(valid ? {phase:'ready',rows,writeReady} : {phase:'unknown',rows:[],error:result.error});
      }catch{if(!ctrl.signal.aborted)setList({phase:'unknown',rows:[]});}
      finally {
        if (!ctrl.signal.aborted) {
          finishSnapshot();
          timer=setTimeout(refresh,15000);
        }
      }
    }
    refreshRef.current=()=>new Promise(resolve=>{
      waitingForSnapshot.add(resolve);
      refresh();
    });
    setList({phase:'loading',rows:[]});refresh();
    const unsubscribe=subscribeModuleChanges(refresh);
    const events=['focus','online'];
    for(const event of events)window.addEventListener(event,refresh);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{unsubscribe();suspend();finishSnapshot();refreshRef.current=null;for(const event of events)window.removeEventListener(event,refresh);document.removeEventListener('visibilitychange',refresh);};
  },[active]);
  return {...list,refresh:()=>refreshRef.current?.()};
}
function toolCapabilityIds(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  if (!rows.every(cap => typeof cap?.id==='string' && cap.id.trim() && typeof cap.title==='string' && cap.title.trim() && [1,2,2.5,3].includes(cap.level))) return null;
  const ids=rows.map(cap=>cap.id);
  return new Set(ids).size===ids.length ? ids : null;
}
function toolInventoryPending(attempt, inventory) {
  return !!attempt && !attempt.error && !attempt.confirmedDigest &&
    (attempt.afterRead === null || !inventory?.data || inventory.readNumber <= attempt.afterRead);
}
function toolInstallNotice(attempt, inventory, digest) {
  if (!attempt) return '';
  if (attempt.request) return '正在安装 '+attempt.filename+'…';
  if (attempt.error) return attempt.error;
  if (attempt.confirmedDigest) return attempt.confirmedDigest===digest ? '安装完成。' : '';
  if (toolInventoryPending(attempt, inventory)) return '本次安装回执未确认。正在重新核对能力清单。';
  const current=new Set(inventory.data.capabilities.map(cap=>cap.id));
  const missing=attempt.ids.filter(id=>!current.has(id));
  return '本次安装回执未确认。'+(missing.length ? '当前能力清单未列出 '+missing.join('、')+'。' : '当前能力清单已包含 '+attempt.ids.join('、')+'。');
}
function CapabilityToolImport({id,digest,canEdit,blocked,tool,inventory}) {
  const picker = useRef(null), pending = useRef(null);
  const [filename,setFilename] = useState('');
  const [busy,setBusy] = useState(false), [notice,setNotice] = useState('');
  const [preview,setPreview] = useState(null);
  useEffect(()=>()=>pending.current?.abort(),[]);

  function clearPreview() {
    setFilename('');
    setPreview(null);
    setNotice('');
  }
  async function select(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || pending.current || blocked) return;
    tool.clear();
    clearPreview();
    if (!file.size || !/\.zip$/i.test(file.name)) {
      setNotice('请选择非空的能力工具 ZIP。');
      return;
    }
    const ctrl = new AbortController();
    pending.current = ctrl;
    setFilename(file.name);
    setBusy(true);
    setNotice('正在检查 '+file.name+'…');
    try {
      const out = await memRequest('/check-tool-zip?'+new URLSearchParams({packId:id,digest}), {
        base:'/surfcore-api/packs', domain:'packs', label:'检查能力工具', method:'POST', timeoutMs:0,
        form:file.slice(0,file.size,'application/zip'), signal:ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      const result = out.raw ?? out.data;
      const ids = toolCapabilityIds(result?.capabilities);
      const supported = result?.supported;
      const hasReceipt = typeof result?.receipt === 'string' && result.receipt.trim();
      const matchesModule = result?.packId === id && result?.digest === digest;
      if (out.ok && result?.ok === true && result.state === 'checked' && matchesModule && ids &&
          (supported === false || (supported === true && hasReceipt))) {
        setPreview({file, ids, capabilities:result.capabilities, supported, receipt:result.receipt});
        setNotice(supported ? '检查通过。请核对下方能力。' : '当前宿主只返回了检查结果。请核对 SurfCore 版本后重新检查。');
      } else {
        setNotice([out.error?.message,out.error?.hint].filter(Boolean).join(' · ') || '暂时无法确认检查结果，请重新选择文件重试。');
      }
    } catch {
      if (!ctrl.signal.aborted) setNotice('检查中断，请重新选择文件重试。');
    } finally {
      if (!ctrl.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  function install() {
    if (!canEdit || !preview?.supported || pending.current || blocked) return;
    tool.submit(preview,digest);
    clearPreview();
  }
  const message = notice || toolInstallNotice(tool.attempt,inventory,digest);
  return h('section',{className:'sc-box sc-planet-cap-panel','aria-label':'能力工具导入'},
    h('div',{className:'sc-planet-cap-actions'},
      h('input',{type:'file',hidden:true,accept:'.zip,application/zip',ref:picker,onChange:select}),
      h('button',{type:'button',className:'sc-btn ghost',disabled:busy||blocked,onClick:()=>picker.current?.click()},busy?'正在检查…':'导入能力工具 ZIP'),
      filename && !busy && h('span',{className:'sc-planet-tool-file'},filename)),
    h('p',null,'选择面向本模块的工具 ZIP。需要反射弧时，请到「条件反射」自行配置。'),
    message && h('p',{role:'status'},message),
    preview && h(React.Fragment,null,
      h('ul',{className:'sc-planet-tool-list','aria-label':'待导入能力'},preview.capabilities.map(cap=>
        h('li',{key:cap.id},h('strong',null,cap.title),h('span',{className:'sc-chip'},cap.level+' 级闸门'),cap.title!==cap.id && h('small',null,cap.id)))),
      preview.supported && !canEdit && h('p',null,'模块停用后可确认安装。'),
      h('div',{className:'sc-planet-cap-actions'},
        preview.supported && h('button',{type:'button',className:'sc-btn',disabled:busy||blocked||!canEdit,onClick:install},'确认安装'),
        h('button',{type:'button',className:'sc-btn ghost',onClick:clearPreview},'取消导入'))));
}
// Capability settings can change the effective digest while a write is in flight.
function settingsInstallKey(row) {
  return row.packId+'@'+(row.baseDigest || row.identity.version);
}
function useCapabilitySettings(list, moduleId, detail) {
  const records=useRef(new Map());
  const [,redraw]=useState(0);
  const installed=list.rows.find(row=>row.packId===moduleId);
  const key=installed && settingsInstallKey(installed);
  const receipt=records.current.get(key);
  useEffect(()=>()=>{
    for (const record of records.current.values()) record.request?.abort();
    records.current.clear();
  },[]);
  useEffect(()=>{
    if (list.phase!=='ready' || !list.writeReady) return;
    const keys=new Set(list.rows.map(settingsInstallKey));
    for (const [id, record] of records.current) {
      if (keys.has(id)) continue;
      records.current.delete(id);
      record.request?.abort();
    }
  },[list.phase,list.rows,list.writeReady]);
  const {current,readSequence}=detail;
  const checking=(receipt?.phase==='unknown' || receipt?.phase==='saved') &&
    (!current?.data || current.readNumber<=receipt.afterRead);
  const busy=receipt?.phase==='sending' || checking;
  let notice=receipt?.message || '';
  if (receipt?.phase==='unknown' && receipt.capability) {
    const cap=current?.data?.capabilities.find(row=>row.id===receipt.capability);
    const readFailed=current && !current.data && current.readNumber>receipt.afterRead;
    const status=checking ? (readFailed?'暂时读不到能力清单，请重试。':'正在核对能力清单。') : cap
      ? '当前「'+cap.title+'」（'+cap.id+'）'+(cap.enabled?'已启用':'已禁用')+'，闸门为 '+cap.level+' 级。'
      : '当前清单中没有 '+receipt.capability+'。';
    notice='本次设置回执未确认。'+status;
  }
  async function submit(endpoint,body,data) {
    if (!key || data.canConfigure!==true || data.packId!==moduleId || records.current.get(key)?.request || busy) return;
    const savingPreset=body.action==='save';
    let unknown='本次设置结果待核对，请查看刷新后的能力清单。';
    if (savingPreset) unknown=data.presetNames.includes(body.name)
      ? '本次覆盖结果待核对，同名预设的内容尚未确认。'
      : '本次保存结果待核对，请查看刷新后的预设列表。';
    const ctrl=new AbortController();
    const editingPolicy=body.policy ? body.id : null;
    const sending={phase:'sending',message:'正在保存…',request:ctrl,policyFor:editingPolicy};
    records.current.set(key,sending);
    redraw(n=>n+1);
    let result={phase:'unknown',capability:body.id,message:unknown};
    try {
      const out=await memRequest(endpoint,{base:'/surfcore-api/packs',domain:'packs',label:'模块能力设置',method:'POST',signal:ctrl.signal,keepErrorPayload:true,
        body:{packId:data.packId,digest:data.digest,...body}});
      const ack=out.raw??out.data;
      const confirmed=out.ok && out.status>=200 && out.status<300 && ack?.ok===true && ack.packId===data.packId &&
        typeof ack.digest==='string' && /^[a-f0-9]{64}$/.test(ack.digest) && (!savingPreset || ack.digest===data.digest);
      if (confirmed) result={phase:'saved',message:'已保存'};
      else if (!out.ok && out.raw?.ok===false && typeof out.raw.error?.message==='string') result={phase:'rejected',message:out.error.message,policyFor:out.raw.error.code==='extension.settings.policy'?body.id:editingPolicy};
    } catch { /* The snapshot below can still confirm the current settings. */ }
    finally {
      if (!ctrl.signal.aborted && records.current.get(key)===sending) {
        records.current.set(key,{...result,afterRead:readSequence.current});
        redraw(n=>n+1);
      }
      notifyModuleChange();
    }
  }
  return {busy,notice,submit,policyFor:receipt?.policyFor};
}
function CapabilityPresets({data,canEdit,canSave,blocked,settings}) {
  const [preset,setPreset] = useState('开发者默认');
  const [name,setName] = useState('');
  const nameToSave = name.trim();
  const selected = data.presetNames.includes(preset) ? preset : '';
  const overwrite = data.presetNames.includes(nameToSave) && nameToSave !== '开发者默认';
  const validName = nameToSave && nameToSave !== '开发者默认';
  function submit(action, name) {
    if (blocked || (action === 'save' ? !canSave || !validName : !canEdit || !selected)) return;
    settings.submit('/capability-preset',{action,name,revision:data.presetRevision},data);
  }
  return h('section',{className:'sc-box sc-planet-cap-panel','aria-label':'能力预设'},
    h('h4',null,'能力预设'),
    h('p',null,'保存当前模块的能力开关、闸门等级和一级条件。开发者默认受保护。'),
    h('div',{className:'sc-planet-cap-row'},
      h('input',{'aria-label':'能力预设名称',placeholder:'给这套能力设置起个名字',value:name,disabled:blocked||!canSave,onChange:e=>setName(e.target.value)}),
      h('button',{type:'button',className:'sc-btn ghost',disabled:blocked||!canSave||!validName,onClick:()=>submit('save',nameToSave)},overwrite?'覆盖同名预设':'保存当前组合')),
    h('div',{className:'sc-planet-cap-row'},
      h('select',{'aria-label':'模块能力预设',value:selected,disabled:blocked,onChange:e=>setPreset(e.target.value)},
        h('option',{value:''},'选择预设'),
        data.presetNames.map(n=>h('option',{key:n,value:n},n==='开发者默认'?'开发者默认（受保护）':n))),
      h('button',{type:'button',className:'sc-btn',disabled:blocked||!canEdit||!selected,onClick:()=>submit('apply',selected)},'应用预设')),
    data.canConfigure && !canEdit && h('p',null,'模块停用后可应用预设。'));
}
function CapabilityPolicyEditor({cap,data,settings,disabled}) {
  const [draft,setDraft]=useState(''), [error,setError]=useState('');
  function apply() {
    let policy;
    try {policy=JSON.parse(draft);} catch {setError('条件格式有误，请填写有效的 JSON。');return;}
    setError('');
    settings.submit('/set-capability',{id:cap.id,enabled:cap.enabled,level:1,policy},data);
  }
  return h('div',null,
    h('label',null,'这项能力的一级监管条件（JSON）',h('textarea',{value:draft,disabled,
      placeholder:'{"schema":"surfcore.butler-policy/1","all":[…]}',onChange:e=>setDraft(e.target.value)})),
    h('p',null,'填写本次调用中实际提供的 scope 或 parameters 字段及其判断条件。'),
    h('button',{className:'sc-backlink',disabled:disabled||!draft.trim(),onClick:apply},'使用条件并升为一级'),
    error&&h('p',{role:'alert'},error));
}
function CapabilityLanes({data,canEdit,blocked,settings}) {
  function change(cap,enabled,level) {
    if (canEdit && !blocked) settings.submit('/set-capability',{id:cap.id,enabled,level},data);
  }
  function card(cap) {
    return h('article',{key:cap.id},h('strong',null,cap.title),h('span',{className:'sc-chip'},cap.level+' 级闸门'),
      h('p',null,cap.id+' · '+cap.description),h(React.Fragment,null,
        h('button',{className:'sc-backlink',disabled:blocked||!canEdit,onClick:()=>change(cap,!cap.enabled,cap.level)},cap.enabled?'禁用':'启用'),
        h('select',{'aria-label':cap.title+'的闸门等级',value:cap.level,disabled:blocked||!canEdit,onChange:e=>change(cap,cap.enabled,Number(e.target.value))},
          (cap.level===2.5?[1,2,2.5,3]:[1,2,3]).map(n=>h('option',{key:n,value:n},n+' 级闸门'))),
        settings.policyFor===cap.id && h(CapabilityPolicyEditor,{key:data.digest+cap.id,cap,data,settings,disabled:blocked||!canEdit})));
  }
  return h(React.Fragment,null,
    h('div',{style:{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:'0.75rem'}},[false,true].map(enabled=>{
      const cards = data.capabilities.filter(cap=>cap.enabled===enabled);
      return h('section',{key:String(enabled),className:'sc-box','aria-label':enabled?'已启用能力':'已禁用能力'},
        h('h4',null,enabled?'启用':'禁用'),cards.length?cards.map(card):h('p',null,'暂无能力'));
    })));
}
function validModuleDetail(data, id, digest) {
  const text = value => typeof value === 'string' && value.trim().length > 0;
  if (data?.ok !== true || data.packId !== id || data.digest !== digest ||
      typeof data.canConfigure !== 'boolean' || typeof data.description !== 'string' ||
      !Array.isArray(data.capabilities)) return false;
  const seen = new Set();
  for (const cap of data.capabilities) {
    if (!text(cap?.id) || seen.has(cap.id) || !text(cap.title) || !text(cap.description) ||
        typeof cap.enabled !== 'boolean' || ![1, 2, 2.5, 3].includes(cap.level)) return false;
    seen.add(cap.id);
  }
  return true;
}
function validModulePresets(data) {
  const names = data.presetNames;
  return Array.isArray(names) && names.includes('开发者默认') && names.every(name => typeof name === 'string' && name.trim()) &&
    new Set(names).size === names.length && typeof data.presetRevision === 'string' && /^[a-f0-9]{64}$/.test(data.presetRevision);
}
// Keep confirmed writes with the installed module across navigation and digest refreshes.
function useToolInstallation(list, id, readSequence) {
  const records=useRef(new Map());
  const [,redraw]=useState(0);
  const installed=list.rows.find(row=>row.packId===id);
  const key=installed && settingsInstallKey(installed);
  useEffect(()=>()=>{
    for (const item of records.current.values()) item.request?.abort();
    records.current.clear();
  },[]);
  useEffect(()=>{
    if (list.phase!=='ready' || !list.writeReady) return;
    const keys=new Set(list.rows.map(settingsInstallKey));
    for (const [key,item] of records.current) {
      if (keys.has(key)) continue;
      records.current.delete(key);
      item.request?.abort();
    }
  },[list.rows,list.phase,list.writeReady]);
  async function submit(checked,digest) {
    if (!key || installed.digest!==digest || records.current.get(key)?.request) return;
    const ctrl=new AbortController();
    const attempt={ids:checked.ids,filename:checked.file.name,afterRead:null,request:ctrl};
    records.current.set(key,attempt);
    redraw(n=>n+1);
    try {
      const out=await memRequest('/install-tool-zip?'+new URLSearchParams({packId:id,digest}),{
        base:'/surfcore-api/packs',domain:'packs',label:'安装能力工具',method:'POST',timeoutMs:0,
        form:checked.file.slice(0,checked.file.size,'application/zip'),toolReceipt:checked.receipt,signal:ctrl.signal});
      if (ctrl.signal.aborted) return;
      const result=out.raw??out.data;
      const added=toolCapabilityIds(result?.capabilities);
      const expected=new Set(attempt.ids);
      if (out.ok && result?.ok===true && result.packId===id && result.state==='installed-disabled' &&
          typeof result.digest==='string' && /^[a-f0-9]{64}$/.test(result.digest) && result.digest!==digest &&
          added?.length===expected.size && added.every(id=>expected.has(id))) {
        attempt.confirmedDigest=result.digest;
      } else if (out.error?.code?.startsWith('extension.tool.')) {
        attempt.error=[out.error.message,out.error.hint].filter(Boolean).join(' · ');
      }
    } catch { /* Only a fresh inventory can describe the outcome without a receipt. */ }
    finally {
      if (records.current.get(key)===attempt) {
        attempt.request=null;
        attempt.afterRead=readSequence.current;
        redraw(n=>n+1);
      }
      notifyModuleChange();
    }
  }
  function clear() {
    if (!records.current.get(key)?.request) records.current.delete(key);
  }
  return {attempt:records.current.get(key),submit,clear};
}
function useModuleDetail(adapter,list) {
  const readSequence=useRef(0);
  const tool=useToolInstallation(list,adapter?.id,readSequence);
  const [detail,setDetail]=useState(null),[revision,retry]=useState(0);
  const id=adapter?.id,digest=adapter?.digest;
  useEffect(()=>{
    if(!id||!digest){setDetail(null);return;}
    let request;
    async function read(){
      request?.abort();
      if(document.hidden)return;
      const ctrl=new AbortController();
      request=ctrl;
      const readNumber=++readSequence.current;
      let data,error;
      try {
        const out=await memRequest('/capabilities?'+new URLSearchParams({packId:id,digest}),{base:'/surfcore-api/packs',domain:'packs',label:'能力清单',signal:ctrl.signal});
        const body=out.raw??out.data;
        if(out.ok && validModuleDetail(body,id,digest))data=body;
        else if(out.ok)error='能力清单信息不完整，请重试。';
        else error=[out.error?.message,out.error?.hint].filter(Boolean).join(' · ');
      }catch{}
      if(!ctrl.signal.aborted)setDetail({id,digest,readNumber,data,error:error||'暂时无法读取能力清单'});
    }
    const unsubscribe=subscribeModuleChanges(read);
    document.addEventListener('visibilitychange',read);
    window.addEventListener('focus',read);
    window.addEventListener('online',read);
    read();
    return ()=>{
      unsubscribe();
      document.removeEventListener('visibilitychange',read);
      window.removeEventListener('focus',read);
      window.removeEventListener('online',read);
      request?.abort();
    };
  },[id,digest,revision]);
  const current=detail?.id===id && detail?.digest===digest?detail:null;
  return {current,tool,readSequence,refresh:()=>retry(n=>n+1)};
}
function ModulePage({adapter,list,onBack,detail,controls,runtime,settings}) {
  return h('section',{className:'sc-module'},
    h('button',{className:'sc-backlink',onClick:onBack},'← 返回扩展'),
    adapter ? h(InstalledModulePanel,{key:adapter.id+'@'+adapter.digest,adapter,list,detail,controls,runtime,settings}) :
    h('p',{role:'status'},list.phase==='ready'?'这个模块已从安装列表移除。':list.phase==='loading'?'正在读取模块…':'暂时无法确认安装状态。',list.phase==='unknown'&&h('button',{onClick:list.refresh},'重试')),
    adapter && settings.notice && h('p',{role:'status'},settings.notice));
}

function moduleControls(state, writeReady, enableReady, pending) {
  const stopped = ['installed-disabled','stopped','idle'].includes(state);
  const canStop = writeReady && ['running','fault'].includes(state);
  const canStart = writeReady && stopped && enableReady === true;
  const transitioning = !!pending || state==='starting' || state==='stopping';
  const canSave = writeReady && !transitioning;
  return {stopped, canStop, canStart, canSave, canEdit:canSave && stopped, transitioning, pending};
}
const moduleStartBlockers = new Map([
  ['gate-control-unavailable', '闸门服务尚未就绪。'],
  ['installation-unavailable', '请核对安装内容和能力清单。'],
  ['kernel-judge-unavailable', '内核判断尚未就绪，一级或二级能力无法取得许可。'],
  ['reflex-judge-unavailable', '条件反射判断尚未就绪。'],
  ['native-capability-boundary', '部分原生能力在旧小适配器内部执行。请恢复下列能力的原等级和开关，或更新小适配器后启动。'],
  ['reflex-defaults-not-applied', '请到条件反射页应用模块配置。'],
  ['reflex-configuration-needs-review', '请到条件反射页检查模块配置。'],
  ['assembly-unavailable', '宿主尚未接好这个模块的运行入口。'],
  ['management-closed', '扩展管理已关闭，请重新打开宿主。'],
]);
function moduleStartReasons({blockers, warnings, missingKernelJudgeLevels}) {
  return [...(blockers ?? []),...(warnings ?? [])].filter(code => typeof code === 'string').map(code => {
    if (code === 'kernel-judge-unavailable' && Array.isArray(missingKernelJudgeLevels)) {
      const levels = missingKernelJudgeLevels.join(',');
      if (levels === '1') return '鲸鱼娘的一级判断尚未就绪，一级操作暂不可执行。';
      if (levels === '2') return '鲸鱼娘的二级判断尚未就绪，二级操作暂不可执行。';
      if (levels === '1,2') return '鲸鱼娘的判断尚未就绪，一级和二级操作暂不可执行。';
    }
    return moduleStartBlockers.get(code) ?? '后台报告启动条件未就绪（' + code + '）。';
  });
}
// A module can disappear from the view while its start/stop is still in flight.
function useModuleRuntime(list, adapter) {
  const records = useRef(new Map());
  const [, redraw] = useState(0);
  const key = adapter && adapter.id+'@'+adapter.digest;
  const entry = records.current.get(key);
  useEffect(()=>()=>{
    for (const record of records.current.values()) record.request?.abort();
    records.current.clear();
  },[]);
  useEffect(()=>{
    if (list.phase !== 'ready') return;
    const installed = new Set(list.rows.map(row=>row.packId+'@'+row.digest));
    for (const [id, record] of records.current) {
      if (!record.request && !installed.has(id)) records.current.delete(id);
    }
  },[list.phase,list.rows]);
  async function change(action) {
    if (!adapter || records.current.get(key)?.request) return;
    const starting = action === 'enable';
    const ready = moduleControls(adapter.state,list.writeReady,adapter.enableReady,null);
    if (!(starting ? ready.canStart : ready.canStop)) return;
    const label = starting ? '启动模块' : '停用模块';
    const unknown = label+'的回执未能确认，请核对当前模块状态。';
    const expected = starting ? ['running'] : ['stopped','installed-disabled'];
    const request = new AbortController();
    const record = {action,request,notice:''};
    records.current.set(key,record);
    redraw(n=>n+1);
    try {
      const out = await memRequest('/'+action,{base:'/surfcore-api/packs',domain:'packs',label,method:'POST',
        signal:request.signal,keepErrorPayload:true,body:{packId:adapter.id,digest:adapter.digest,ack:true}});
      if (request.signal.aborted) return;
      const body = out.raw??out.data;
      const confirmed = out.ok && out.status<400 && body?.ok===true && body.packId===adapter.id && expected.includes(body.state);
      if (!confirmed) {
        const failure = body?.ok===false && typeof body.error?.code==='string';
        record.notice = (failure && [out.error?.message,...moduleStartReasons(body)].filter(Boolean).join(' ')) || unknown;
      }
    } catch {
      record.notice = unknown;
    } finally {
      if (!request.signal.aborted) {
        notifyModuleChange({local:false});
        await list.refresh();
        if (!request.signal.aborted) {
          record.request = null;
          if (!record.notice) records.current.delete(key);
          redraw(n=>n+1);
        }
      }
    }
  }
  return {pending:entry?.request ? entry.action : null,notice:entry?.notice,change};
}
function InstalledModulePanel({adapter,list,detail,controls,runtime,settings}) {
  const {id,digest,state}=adapter;
  const {current,refresh}=detail;
  const {pending,stopped,canStop,canStart,canSave,canEdit}=controls;
  const blocked = settings.busy || toolInventoryPending(detail.tool.attempt,current);
  const writable = current?.data?.canConfigure === true;
  const reasons=stopped && list.writeReady && !canStart && !pending ? moduleStartReasons(adapter) : moduleStartReasons({...adapter,blockers:[]});
  return h(React.Fragment,null,h('h2',null,adapter.name),
    h('div',{className:'sc-chips'},[adapter.publisher,'v'+adapter.version,moduleStateLabel(state)].map((text,i)=>h('span',{key:i,className:'sc-chip'},text)),
      (canStart || pending==='enable') && h('button',{className:'sc-backlink',disabled:!!pending,onClick:()=>runtime.change('enable')},pending==='enable'?'正在核对启动状态…':'启动模块'),
      (canStop || pending==='disable') && h('button',{className:'sc-backlink',disabled:!!pending,onClick:()=>runtime.change('disable')},pending==='disable'?'正在核对停用状态…':'停用模块')),
    stopped && list.writeReady && !canStart && !pending && h('p',{role:'status'},reasons.length ? reasons.join(' ') : '启动条件暂时无法确认，请刷新模块状态。'),
    !canEdit && h('p',{role:'status'},!list.writeReady?'正在等待安装管理就绪。':pending==='disable' || state==='stopping'?'等待模块停止后即可编辑。':pending || state==='starting'?'等待后台确认模块状态后即可编辑。':canStop?'停用模块后可修改能力、应用预设或安装工具。':'等待后台确认模块状态后即可编辑。'),
    adapter.nativeControlConflicts?.length>0 && h('p',{role:'status'},'需要适配的原生能力：'+adapter.nativeControlConflicts.join('、')),
    runtime.notice && h('p',{role:'status'},runtime.notice),
    current?.data?.description && h('p',null,current.data.description),
    h('h3',null,'能力清单'),
    current?.data ? h(React.Fragment,null,
      h(CapabilityToolImport,{id,digest,canEdit,blocked,tool:detail.tool,inventory:current}),
      !writable && h('p',{role:'status'},'当前 SurfCore 后台仅支持查看这份清单。加载新版后台后，即可修改能力和应用预设。'),
      validModulePresets(current.data)
        ? h(CapabilityPresets,{data:current.data,canEdit:canEdit&&writable,canSave:canSave&&writable,blocked,settings})
        : h('p',{role:'status'},'能力预设信息不完整。',h('button',{className:'sc-backlink',onClick:refresh},'重读预设')),
      h(CapabilityLanes,{data:current.data,canEdit:canEdit&&writable,blocked,settings})) :
      h('p',{role:'status'},current?current.error:'正在读取能力清单…',current && h('button',{className:'sc-backlink',onClick:()=>{list.refresh();refresh();}},'重试')));
}
