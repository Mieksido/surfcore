/** Same-origin host adapter. No synthetic mutation receipts or invented endpoints. */
const reflexClone=x=>structuredClone(x);
const reflexEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const reflexGroupFailure=(message,unknown=false)=>({code:unknown?'reflex.groups.unknown':'reflex.groups.invalid',message,hint:unknown?'刷新核对当前配置与模块状态，不要重复提交':'检查参数、引用与模块版本后重试',unknown});
export function reflexSelection(configuration){return configuration.order.map(id=>({id,enabled:configuration.enabled.includes(id),parameters:reflexClone(configuration.parameters[id]||{})}));}
const reflexConfiguration=selection=>({order:selection.map(a=>a.id),enabled:selection.filter(a=>a.enabled).map(a=>a.id),parameters:Object.fromEntries(selection.map(a=>[a.id,reflexClone(a.parameters)]))});
export function reflexSameSelection(a,b){return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v.id===b[i].id&&v.enabled===b[i].enabled&&Object.keys(v.parameters||{}).length===Object.keys(b[i].parameters||{}).length&&Object.keys(v.parameters||{}).every(k=>reflexEqual(v.parameters[k],b[i].parameters[k])));}
export const reflexPresetCompatible=(snapshot,preset)=>!!preset&&(preset.baseDigest!==undefined?preset.baseDigest===snapshot.baseDigest:preset.bundleDigest===snapshot.bundleDigest);
const reflexIssueLabels={
  'authors.conflict':['作者声明这些反射弧不能同时启用','停用其中一项，或使用作者提供的兼容版本'],
  'file.precondition':['当前排列无法接上反射弧要求的文件版本','按建议调整顺序；没有建议时请作者提供兼容版本'],
  'file.ordered':['多个反射弧覆盖同一个文件','上方反射弧最后覆盖，请核对当前顺序'],
  'path.alias':['文件名存在大小写或字符冲突','请作者统一文件名后重新导入'],
  'path.file-directory':['同一路径被当作文件和文件夹','请作者修正冲突路径'],
  'entry.removed':['模块启动入口被移除','请作者保留有效入口'],
  'manifest.invalid':['应用后的能力声明不符合约定','调整组合，或请作者修正能力声明'],
};
export function reflexReport(issues=[],ok=true,arcs=[]){return {canApply:ok&&!issues.some(i=>i.blocksBuild||i.severity==='red'),issues:issues.map(i=>({...i,
  files:i.files||[i.path].filter(Boolean),participants:i.participants||(i.mods||[]).map(id=>({id,title:arcs.find(a=>a.id===id)?.title||id})),
  message:i.message||reflexIssueLabels[i.code]?.[0]||'检测到需要核对的问题：'+i.code,hint:i.hint||reflexIssueLabels[i.code]?.[1]||(i.blocksBuild?'此组合阻止应用，请调整后重查':'核对参与项及覆盖顺序')}))};}
export function createReflexGroupsApi(legacy){
  async function readModule(pack,signal){
    const out=await legacy.status(pack.packId,signal);if(!out.ok)return out;
    const raw=out.data,g=raw.group;
    if(raw.state==='bundle'||g){
      const c=g?.configuration,b=g?.developerBundle;
      const selectionValid=a=>Array.isArray(a)&&a.every(x=>x&&typeof x.id==='string'&&typeof x.enabled==='boolean'&&x.parameters&&typeof x.parameters==='object'&&!Array.isArray(x.parameters))&&new Set(a.map(x=>x.id)).size===a.length;
      if(!g||g.packId!==pack.packId||typeof g.installedDigest!=='string'||!c||!selectionValid(c.selection)||b!==null&&(!b||typeof b.digest!=='string'||!Array.isArray(b.arcs))||!Array.isArray(c.presets??[]))return {ok:false,error:reflexGroupFailure('模块分组快照不完整',true)};
      if((c.presets||[]).some(p=>!p||typeof p.name!=='string'||typeof p.bundleDigest!=='string'||(p.revision!==undefined&&!/^[0-9a-f]{64}$/.test(p.revision))||!selectionValid(p.selection)))return {ok:false,error:reflexGroupFailure('预设快照不完整',true)};
      const arcs=(b?.arcs||[]).map(a=>({...a,origin:(g.userArcs||[]).some(u=>u.id===a.id)?'user':'developer',definitions:reflexClone(a.parameters||[]),parameters:(a.parameters||[]).map(p=>({...p,key:p.id,label:p.title,type:p.type==='choice'?'enum':p.type,options:p.choices}))}));
      if(arcs.some(a=>typeof a.id!=='string'||typeof a.title!=='string')||new Set(arcs.map(a=>a.id)).size!==arcs.length)return {ok:false,error:reflexGroupFailure('作者卡片无法核对',true)};
      const defaults=(c.presets||[]).find(p=>p.source==='developer')?.selection??(b?arcs.map(a=>({id:a.id,enabled:a.enabled,parameters:Object.fromEntries(a.parameters.map(p=>[p.key,p.default]))})):null);
      const runtime=await legacy.packages(signal);if(!runtime.ok)return runtime;
      const row=runtime.data.packages.find(p=>p.packId===pack.packId);
      if(!row||row.digest!==g.installedDigest)return {ok:false,error:reflexGroupFailure('模块安装版本正在变化',true)};
      return {ok:true,data:{packId:g.packId,installedDigest:g.installedDigest,bundle:true,writable:!!b&&!runtime.data.replacementActive,
        groupState:g.state,bundleDigest:b?.digest||null,configurationBundleDigest:c.bundleDigest,baseDigest:g.baseDigest,userArcs:g.userArcs||[],removedDeveloperArcs:g.removedDeveloperArcs||[],userBundleStale:g.userBundleStale===true,
        configurationSource:g.state!=='needs-review'&&c.bundleDigest===b?.digest&&reflexSameSelection(c.selection,defaults)?'developer-default':'user',
        source:c.source,configuration:reflexConfiguration(c.selection),defaults:defaults?reflexConfiguration(defaults):null,arcs,
        presets:(c.presets||[]).map(p=>({...p,id:p.name})),report:reflexReport(c.issues||[],g.state==='applied'||g.state==='ready',arcs),
        installedLabel:({'applied':'配置代码已登记',ready:'配置就绪，尚需应用核对','pending-application':'作者默认待应用','needs-review':'模块升级，配置需复核'})[g.state]||'配置状态待核对',runtime:row.state||'unknown'}};
    }
    const items=raw.workspace?.imported||[],selection=raw.installedSelection;
    return {ok:true,data:{packId:pack.packId,installedDigest:raw.installedDigest||pack.digest,bundle:false,writable:false,configurationSource:'unknown',
      arcs:items.map(m=>({id:m.digest,title:m.title,origin:'unknown',parameters:[],files:m.files})),configuration:selection?.orderKnown?{order:[...selection.enabled,...items.map(m=>m.digest).filter(d=>!selection.enabled.includes(d))],enabled:selection.enabled,parameters:{}}:null,
      presets:[],report:raw.workspace?.report||null,legacy:raw,installedLabel:raw.state==='not-initialized'?'尚未准备原版':'旧版补丁工作台',runtime:raw.runtime?.state||'unknown'}};
  }
  return {capabilities:{configuration:true,presets:true},packages:signal=>legacy.packages(signal),readModule,
    exportArcs:(body,signal)=>legacy.command('export-arcs',body,signal),
    exportPreset:(body,signal)=>legacy.command('export-preset',body,signal),
    importPreset:(body,signal)=>legacy.command('import-preset',body,signal),
    previewConfiguration:(body,signal)=>legacy.command('preview-selection',body,signal),
    applyConfiguration:(body,signal)=>legacy.command('apply-selection',body,signal),
    savePreset:(body,signal)=>legacy.command('save-preset',body,signal),
    applyPreset:(body,signal)=>legacy.command('apply-preset',body,signal),
    importArcs:(body,signal)=>legacy.command('import-arcs',body,signal),
    removeArcs:(body,signal)=>legacy.command('remove-arcs',body,signal),panel:(body,signal)=>legacy.panel(body,signal)};
}

export function reflexParameterError(field,value) {
  if(field.type==='boolean')return typeof value==='boolean'?'':'请选择开关状态';
  if(field.type==='enum')return Array.isArray(field.options)&&field.options.includes(value)?'':'请选择允许值';
  const controls=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
  if(field.type==='text')return typeof value==='string'&&value.length>=field.minLength&&value.length<=field.maxLength&&!controls.test(value)?'':'文本长度须为 '+field.minLength+'～'+field.maxLength+' 字符，不能含非法控制字符';
  if(field.type==='string-list')return Array.isArray(value)&&value.length<=field.maxItems&&new Set(value).size===value.length&&value.every(v=>typeof v==='string'&&v.length>0&&v.length<=field.maxLength&&v.trim()===v&&!controls.test(v))?'':'最多 '+field.maxItems+' 项，每项1～'+field.maxLength+'字符；不能重复、含首尾空白或非法控制字符';
  if(field.type==='string')return typeof value==='string'&&(!field.required||value.trim())&&value.length<=(field.maxLength??256)?'':'请填写有效文本';
  if(field.type==='number'||field.type==='integer'){
    if(typeof value!=='number'||!Number.isFinite(value)||field.type==='integer'&&!Number.isSafeInteger(value))return '请填写有效'+(field.type==='integer'?'整数':'数字');
    if(field.min!=null&&value<field.min||field.max!=null&&value>field.max)return '允许范围：'+(field.min??'不限')+'～'+(field.max??'不限');
    return '';
  }
  return '参数类型待接入';
}

export function reflexConfigurationErrors(snapshot,configuration) {
  const errors=[];if(!configuration)return ['配置尚未确认'];
  const ids=snapshot.arcs.map(a=>a.id),order=configuration.order,enabled=configuration.enabled;
  if(!Array.isArray(order)||order.length!==ids.length||new Set(order).size!==ids.length||order.some(id=>!ids.includes(id)))return ['反射弧顺序或引用不完整'];
  if(!Array.isArray(enabled)||new Set(enabled).size!==enabled.length||enabled.some(id=>!ids.includes(id)))return ['启用项引用无效'];
  for(const arc of snapshot.arcs){const keys=Object.keys(configuration.parameters?.[arc.id]||{});if(keys.length!==arc.parameters.length||keys.some(k=>!arc.parameters.some(p=>p.key===k)))errors.push(arc.title+'：参数引用与当前版本不匹配');}
  for(const arc of snapshot.arcs)for(const field of arc.parameters||[]){const error=reflexParameterError(field,configuration.parameters?.[arc.id]?.[field.key]);if(error)errors.push(arc.title+' / '+field.label+'：'+error);}
  return errors;
}


export function reflexPresetNameError(name){return name==='开发者默认'?'开发者默认不可覆盖':typeof name==='string'&&name.length>0&&name.length<=60&&name.trim()===name&&!/[\x00-\x1f\x7f]/.test(name)?'':'名称须为1—60字符，不能有首尾空白或控制字符';}
export function reflexInspectImport(text,snapshot){
  if(typeof text!=='string'||new TextEncoder().encode(text).length>128*1024)throw Error('JSON 文件不能超过128 KiB');
  let data;try{data=JSON.parse(text);}catch{throw Error('文件不是有效 JSON');}
  if(!data||Object.keys(data).sort().join()!=='arcs,schema,target'||data.schema!=='surfcore.reflex-import/1'||!data.target||Object.keys(data.target).sort().join()!=='baseDigest,packId'||data.target.packId!==snapshot.packId||data.target.baseDigest!==snapshot.baseDigest)throw Error('文件目标不是当前模块原始版本，请作者按当前模块重新导出');
  if(!Array.isArray(data.arcs)||!data.arcs.length||data.arcs.length+snapshot.arcs.length>32||data.arcs.some(a=>!a||typeof a.id!=='string'||typeof a.title!=='string'||!Array.isArray(a.parameters)||Object.hasOwn(a,'excluded'))||new Set([...snapshot.arcs,...data.arcs].map(a=>a.id)).size!==snapshot.arcs.length+data.arcs.length)throw Error('条目为空、重复或超过32条；不能覆盖已有条目');
  return data;
}
const reflexPendingOperations=new WeakMap();
/** Pending target survives component disposal; status reads never replay a write. */
export function createReflexGroupController(api,pack,onChange=()=>{}){
  if(!reflexPendingOperations.has(api))reflexPendingOperations.set(api,new Map());const pending=reflexPendingOperations.get(api);
  let state={phase:'loading',snapshot:null,draft:null,dirty:false,staleDraft:false,report:null,error:null,notice:'',fresh:false};
  let disposed=false,busy=false,generation=0,read,write;
  const emit=patch=>{state={...state,...patch};if(!disposed)onChange(state);};
  const valid=s=>s?.packId===pack.packId&&typeof s.installedDigest==='string'&&Array.isArray(s.arcs)&&Array.isArray(s.presets);
  const fail=(out,notice='')=>emit({phase:out?.error?.unknown||out?.aborted?'unknown':'failed',fresh:false,error:out?.error||reflexGroupFailure('结果未确认',true),notice});
  const runtimeLabel=s=>s.runtime==='running'?'模块运行中':s.runtime==='installed-disabled'||s.runtime==='stopped'?'模块未运行':'模块运行状态待核对';
  const matches=(s,t)=>{
    if(t.baseDigest!==undefined&&s.baseDigest!==t.baseDigest)return false;
    if(t.kind==='savePreset')return s.presets.some(p=>p.name===t.name&&p.bundleDigest===t.bundleDigest&&reflexSameSelection(p.selection,t.selection));
    if(s.groupState!=='applied'||s.configurationBundleDigest!==s.bundleDigest)return false;
    if(t.bundleDigest&&s.bundleDigest!==t.bundleDigest)return false;
    return reflexSameSelection(reflexSelection(s.configuration),t.selection)&&(!t.imported||t.imported.every(id=>s.userArcs.some(a=>a.id===id)));
  };
  async function verified(s,t,signal){
    if(t.kind!=='importPreset')return matches(s,t);
    const entry=s.presets.find(p=>p.name===t.name);
    if(!entry?.revision||s.baseDigest!==t.baseDigest||!reflexSameSelection(entry.selection,t.selection))return false;
    const text=await reflexExportFile(api,s,'preset',t.name,signal);
    const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
    const comparable=doc=>canonical({...doc,name:t.name,arcs:[...doc.arcs].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0),excluded:[...doc.excluded].sort()});
    return reflexEqual(comparable(JSON.parse(text)),comparable(t.document));
  }
  async function refresh(){
    if(disposed||busy)return;const gen=++generation;read?.abort();read=new AbortController();emit({phase:'loading',fresh:false,error:null});
    try{
      const out=await api.readModule(pack,read.signal);if(disposed||gen!==generation)return;
      if(!out?.ok||!valid(out.data)){fail(out?.ok?{error:reflexGroupFailure('模块快照不完整',true)}:out);return;}
      const s=out.data,t=pending.get(pack.packId);let notice='';
      if(t){
        const matched=await verified(s,t,read.signal);if(disposed||gen!==generation)return;
        if(!matched){emit({snapshot:s,phase:'unknown',fresh:false,error:reflexGroupFailure('当前快照尚未确认目标配置；保留草稿，继续只读核对',true),notice:runtimeLabel(s)});return;}
        pending.delete(pack.packId);notice=['importPreset','savePreset'].includes(t.kind)?'已核对：预设已保存，当前配置未因保存而改变':'已核对：当前配置代码已登记；'+runtimeLabel(s);
        if(!['importPreset','savePreset'].includes(t.kind))state={...state,dirty:false};
      }
      const before=state.snapshot;
      const staleDraft=state.dirty&&(state.staleDraft||before?.installedDigest!==s.installedDigest||before?.bundleDigest!==s.bundleDigest||before?.baseDigest!==s.baseDigest||!reflexEqual(before?.configuration,s.configuration));
      emit({snapshot:s,phase:'ready',fresh:true,error:null,notice,staleDraft,...(!state.dirty?{draft:reflexClone(s.configuration),report:s.report}:{report:null})});
    }catch{if(!disposed&&gen===generation)fail({error:reflexGroupFailure('模块读取失败，状态待核对',true)});}
  }
  const writable=()=>!disposed&&!busy&&state.fresh&&state.phase!=='unknown'&&state.snapshot?.writable&&api.capabilities.configuration&&!pending.has(pack.packId);
  function edit(configuration){if(writable()&&!state.staleDraft)emit({draft:reflexClone(configuration),dirty:true,report:null,notice:'',error:null,phase:'ready'});}
  async function check(){
    if(!writable()||state.staleDraft||reflexConfigurationErrors(state.snapshot,state.draft).length)return;
    busy=true;const gen=++generation;read?.abort();write=new AbortController();emit({phase:'checking',error:null});
    try{const out=await api.previewConfiguration({packId:pack.packId,digest:state.snapshot.installedDigest,selection:reflexSelection(state.draft)},write.signal);if(disposed||gen!==generation)return;
      const d=out?.data||out?.raw;
      if(Array.isArray(d?.issues)){emit({phase:'ready',report:reflexReport(d.issues,out.ok,state.snapshot.arcs),error:out.ok?null:out.error});}
      else fail(out?.ok?{error:reflexGroupFailure('冲突报告不完整',true)}:out);
    }catch{if(!disposed)fail({error:reflexGroupFailure('冲突检查失败，请刷新后重试',true)});}finally{busy=false;}
  }
  async function submit(kind,extra={}){
    if(!writable()||state.staleDraft||!['savePreset','applyPreset','applyConfiguration','importArcs','removeArcs','importPreset'].includes(kind))return;
    const s=state.snapshot,preset=s.presets.find(p=>p.id===extra.presetId);
    if(kind==='savePreset'&&(reflexPresetNameError(extra.name)||s.presets.some(p=>p.name===extra.name&&p.source==='developer')||s.presets.filter(p=>p.source!=='developer').length>=12&&!s.presets.some(p=>p.name===extra.name)))return;
    if(kind==='applyPreset'&&!reflexPresetCompatible(s,preset))return;
    const importing=kind==='importPreset',saving=kind==='savePreset'||importing;
    if(importing&&(reflexPresetNameError(extra.name)||s.presets.some(p=>p.name===extra.name)||s.presets.filter(p=>p.source!=='developer').length>=12||!s.presets.some(p=>p.revision)))return;
    const editing=['importArcs','removeArcs'].includes(kind);
    if((editing||kind==='applyPreset')&&state.dirty){emit({error:reflexGroupFailure('请先应用、保存并撤销或撤销当前草稿，再替换当前组合')});return;}
    if(['applyConfiguration','savePreset'].includes(kind)&&reflexConfigurationErrors(s,state.draft).length)return;
    if(s.userBundleStale&&['savePreset','applyConfiguration','importArcs'].includes(kind))return;
    if(kind==='applyConfiguration'&&(!state.report?.canApply||state.report.issues.some(i=>i.blocksBuild||i.severity==='red')))return;
    let selection=kind==='applyPreset'?reflexClone(preset.selection):reflexSelection(state.draft),imported;
    let document;
    if(importing){try{document=reflexPortable(extra.text,s,'preset');selection=document.selection;}catch(e){emit({error:reflexGroupFailure(e.message)});return;}}
    if(kind==='importArcs'){
      let file;try{file=reflexInspectImport(extra.text,s);}catch(e){emit({error:reflexGroupFailure(e.message)});return;}
      imported=file.arcs.map(a=>a.id);selection=[...reflexSelection(s.configuration),...file.arcs.map(a=>({id:a.id,enabled:false,parameters:Object.fromEntries(a.parameters.map(p=>[p.id,p.default]))}))];
    }
    if(kind==='removeArcs'){
      const ids=extra.arcIds,known=new Set([...s.arcs,...s.userArcs].map(a=>a.id).concat(s.removedDeveloperArcs));
      if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!known.has(id)))return;
      selection=reflexSelection(s.configuration).filter(a=>!ids.includes(a.id));
      if(s.userBundleStale)selection=s.arcs.filter(a=>!ids.includes(a.id)).map(a=>({id:a.id,enabled:a.enabled,parameters:Object.fromEntries(a.parameters.map(p=>[p.key,p.default]))}));
    }
    const ticket={kind,selection,document,baseDigest:s.baseDigest,bundleDigest:editing?null:kind==='applyPreset'?preset.bundleDigest:s.bundleDigest,imported,name:kind==='applyPreset'?preset.name:extra.name};pending.set(pack.packId,ticket);
    busy=true;generation++;read?.abort();write=new AbortController();emit({phase:'submitting',error:null,notice:saving?'正在保存预设…':'正在提交应用…'});
    const body={packId:pack.packId,digest:s.installedDigest,...(importing?{name:extra.name,text:extra.text,expectedPresetRevision:null}:kind==='importArcs'?{text:extra.text}:kind==='removeArcs'?{arcIds:extra.arcIds}:kind==='applyPreset'?{name:preset.name}:{selection,...(kind==='savePreset'?{name:extra.name}:{})})};
    if(kind==='savePreset'||kind==='applyPreset'){
      const target=kind==='savePreset'?s.presets.find(p=>p.name===extra.name):preset;
      // Hosts predating revision support accept only the original request fields.
      if(target?.revision!==undefined)body.expectedPresetRevision=target.revision;
      else if(!target&&s.presets.some(p=>p.revision!==undefined))body.expectedPresetRevision=null;
    }
    if(new TextEncoder().encode(JSON.stringify(body)).length>(importing?5120:kind==='importArcs'?256:128)*1024){pending.delete(pack.packId);busy=false;emit({phase:'ready',error:reflexGroupFailure('请求超过容量限制，请精简后重试')});return;}
    try{
      const out=await api[kind](body,write.signal);if(disposed)return;const d=out?.data||out?.raw;
      const uncertain=!out||out.aborted||out.error?.unknown||d?.phase==='unknown'||d?.codeApplied===null||out.error?.code==='extension.transaction';
      if(uncertain){fail({error:{...(out?.error||reflexGroupFailure('连接中断，结果未知',true)),unknown:true}});return;}
      if(!out.ok){
        pending.delete(pack.packId);
        const notice=d?.codeApplied===true?'配置代码已登记，但模块启动失败；请核对模块状态':d?.phase==='validate'?'校验未通过，尚未切换代码':'操作失败；当前代码与模块状态需刷新核对';
        fail(out,notice);
        if(Array.isArray(d?.issues))emit({report:reflexReport(d.issues,false,s.arcs)});
        return;
      }
      const confirmed=saving?d?.packId===pack.packId&&d.preset?.name===extra.name&&(importing||d.preset?.bundleDigest===s.bundleDigest)&&reflexSameSelection(d.preset?.selection,selection):d?.codeApplied===true&&typeof d.digest==='string'&&typeof d.liveApplied==='boolean';
      if(!confirmed){fail({error:reflexGroupFailure('回包不完整，结果待核对',true)});return;}
      const current=await api.readModule(pack,write.signal);if(disposed)return;
      if(!current?.ok||!valid(current.data)){fail({error:reflexGroupFailure('提交已返回，最新状态读取失败，请刷新核对',true)});return;}
      const next=current.data;
      const matched=await verified(next,ticket,write.signal)&&(saving||next.installedDigest===d.digest);if(disposed)return;
      if(!matched){fail({error:reflexGroupFailure('提交后的快照不一致，请刷新核对',true)});return;}
      pending.delete(pack.packId);
      emit({phase:'ready',fresh:true,snapshot:next,error:null,...(!saving?{draft:reflexClone(next.configuration),dirty:false,report:next.report}:{}),
        notice:importing?'预设已导入，可选择后加载并应用':kind==='savePreset'?'预设已保存，当前生效配置未改变':kind==='importArcs'?'导入已登记；新增条目全部停用；'+runtimeLabel(next):kind==='removeArcs'?'已从当前组合移除；原材料和预设保留；'+runtimeLabel(next):d.unchanged?'配置未变化；'+runtimeLabel(next):d.liveApplied&&next.runtime==='running'?'配置代码已登记，模块已重新启动':'配置代码已登记；'+runtimeLabel(next)});
    }catch{if(!disposed)fail({error:reflexGroupFailure('连接中断，结果未知，请刷新核对',true)});}finally{busy=false;}
  }
  return {state:()=>state,refresh,edit,check,submit,discard(){if(!disposed&&!busy&&state.fresh&&state.snapshot&&!pending.has(pack.packId))emit({staleDraft:false,draft:reflexClone(state.snapshot.configuration),dirty:false,report:state.snapshot.report,error:null,notice:''});},useDefaults(){if(writable()&&state.snapshot.defaults)edit(state.snapshot.defaults);},dispose(){disposed=true;generation++;read?.abort();write?.abort();}};
}


// Project the two visible lanes back onto the complete order expected by the host.
export function reflexLaneMove(draft, id, active, target = null) {
  if (!draft || !Array.isArray(draft.enabled) || !draft.order.includes(id) || id === target) return null;
  const members = new Set(draft.enabled);
  const sameLane = members.has(id) === active;
  if (target !== null && (!draft.order.includes(target) || members.has(target) !== active)) return null;
  if (active) members.add(id); else members.delete(id);
  const lane = draft.order.filter(key => members.has(key) === active);
  const index = target === null ? lane.length - 1 : lane.indexOf(target);
  const next = lane.filter(key => key !== id);
  // A cross-lane drop on a card inserts before it. A drop on the lane appends.
  next.splice(!sameLane && target !== null ? next.indexOf(target) : index, 0, id);
  let cursor = 0;
  const order = draft.order.map(key => members.has(key) === active ? next[cursor++] : key);
  if (sameLane && order.every((key, i) => key === draft.order[i])) return null;
  return {order, enabled: order.filter(key => members.has(key))};
}
export function reflexPortable(text,snapshot,kind){
  const preset=kind==='preset';
  if(typeof text!=='string'||new TextEncoder().encode(text).length>(preset?2*1024*1024:128*1024))throw Error('分享文件超过容量限制');
  let doc;try{doc=JSON.parse(text);}catch{throw Error('分享文件不是有效 JSON');}
  if(doc?.schema!==(preset?'surfcore.reflex-preset/1':'surfcore.reflex-import/1')||doc.target?.packId!==snapshot.packId||doc.target?.baseDigest!==snapshot.baseDigest)throw Error('文件格式或目标模块版本不匹配');
  if(!Array.isArray(doc.arcs)||doc.arcs.length>32||doc.arcs.some(a=>typeof a?.id!=='string')||new Set(doc.arcs.map(a=>a.id)).size!==doc.arcs.length)throw Error('反射弧清单无效');
  if(preset&&(!Array.isArray(doc.excluded)||typeof doc.name!=='string'||!Array.isArray(doc.selection)||doc.selection.length!==doc.arcs.length||new Set(doc.selection.map(r=>r?.id)).size!==doc.arcs.length||doc.selection.some(r=>!doc.arcs.some(a=>a.id===r?.id)||typeof r.enabled!=='boolean'||!r.parameters||typeof r.parameters!=='object'||Array.isArray(r.parameters))))throw Error('整组预设缺少完整的顺序、开关或参数');
  return doc;
}

export async function reflexExportFile(api,snapshot,kind,key,signal){
  const preset=kind==='preset',entry=preset?snapshot.presets.find(p=>p.name===key):snapshot.arcs.find(a=>a.id===key);
  if(!entry||preset&&!entry.revision)throw Error('请刷新并重新选择要导出的条目');
  const body={packId:snapshot.packId,digest:snapshot.installedDigest,...(preset?{name:key,expectedPresetRevision:entry.revision}:{arcIds:[key]})};
  const out=await api[preset?'exportPreset':'exportArcs'](body,signal);
  if(!out?.ok)throw Error([out?.error?.code,out?.error?.message,out?.error?.hint].filter(Boolean).join(' · ')||'导出未完成，请重试');
  const text=out.data?.text,doc=reflexPortable(text,snapshot,kind);
  if(preset?doc.name!==key||!reflexSameSelection(doc.selection,entry.selection):doc.arcs.length!==1||doc.arcs[0].id!==key)throw Error('导出的条目与当前选择不一致');
  return text;
}
