const reflexGroupsApi=createReflexGroupsApi(reflexModsApi);
function ReflexConflictList({report,onLocate}) {
  if(!report)return h('p',{className:'sc-rx-muted'},'尚未检查当前草稿');
  return h('div',{className:'sc-rx-conflicts','aria-label':'冲突报告'},
    !report.issues?.length?h('p',{className:'sc-rx-status green'},'✓ 当前检查未检测到冲突'):null,
    (report.issues||[]).map((issue,i)=>h('article',{key:i,className:'sc-rx-issue '+issue.severity},
      h('strong',null,issue.blocksBuild||issue.severity==='red'?'● 无法应用':issue.severity==='yellow'?'▲ 注意优先顺序':'✓ 当前检查通过'),
      h('p',null,issue.message||issue.code),
      issue.files?.length?h('p',{className:'sc-rx-muted'},'涉及文件：'+issue.files.join('、')):null,
      issue.suggestedAbove&&issue.suggestedBelow?h('p',{className:'sc-rx-muted'},'建议将 '+issue.suggestedAbove+' 放在 '+issue.suggestedBelow+' 上方，再检查'):null,
      issue.winner?h('p',{className:'sc-rx-muted'},'当前覆盖优先项：'+issue.winner):null,
      h('div',{className:'sc-rx-participants'},(issue.participants||[]).map(p=>h('button',{key:p.id||p.digest,type:'button',className:'sc-btn ghost',onClick:()=>onLocate(p.digest||p.id)},'定位 '+(p.title||p.id)))),
      h('p',{className:'sc-rx-muted'},issue.hint||'核对参与项与适用版本'))));
}
function ReflexParameter({arc,field,value,onChange,disabled}) {
  const error=reflexParameterError(field,value),base={disabled,'aria-label':arc.title+' · '+field.label,'aria-invalid':!!error};
  let input;
  if(field.type==='boolean')input=h('input',{...base,type:'checkbox',checked:value===true,onChange:e=>onChange(e.target.checked)});
  else if(field.type==='enum')input=h('select',{...base,value:value??'',onChange:e=>onChange(field.options.find(v=>String(v)===e.target.value))},h('option',{value:'',disabled:true},'请选择'),(field.options||[]).map(v=>h('option',{key:String(v),value:v},String(v))));
  else if(field.type==='text')input=h('textarea',{...base,value:value??'',rows:3,onChange:e=>onChange(e.target.value)});
  else if(field.type==='string-list')input=h('div',{className:'sc-rx-string-list'},(Array.isArray(value)?value:[]).map((v,i)=>h('div',{key:i},h('textarea',{...base,'aria-label':base['aria-label']+' 第'+(i+1)+'项',rows:1,value:v,onChange:e=>onChange(value.map((x,j)=>j===i?e.target.value:x))}),h('button',{type:'button',className:'sc-btn ghost',disabled,'aria-label':'移除 '+field.label+' 第'+(i+1)+'项',onClick:()=>onChange(value.filter((_,j)=>j!==i))},'−'))),h('button',{type:'button',className:'sc-btn ghost',disabled:disabled||!Array.isArray(value)||value.length>=field.maxItems,onClick:()=>onChange([...value,''])},'添加 '+field.label),h('small',null,'每项独立填写；原样保存，不转数字、不去重'));
  else input=h('input',{...base,type:field.type==='string'?'text':'number',value:value??'',min:field.min,max:field.max,step:field.type==='integer'?1:'any',maxLength:field.maxLength??256,
    onChange:e=>onChange(field.type==='string'?e.target.value:e.target.value===''?'':Number(e.target.value))});
  return h('div',{className:'sc-rx-parameter'+(['text','string-list'].includes(field.type)?' wide':'')},h('span',null,field.label,field.unit?' · '+field.unit:''),input,
    h('small',null,(field.description||'')+' · 默认 '+(field.default===undefined?'未提供':String(field.default))+(field.min!=null||field.max!=null?' · '+(field.min??'不限')+'～'+(field.max??'不限'):'')),
    error?h('small',{className:'sc-rx-field-error',role:'alert'},error):null);
}
function ReflexImport({snapshot,blocked,dirty,onImport}){
  const [state,setState]=useState({phase:'idle',text:'',error:'',titles:[]}),generation=useRef(0);
  useEffect(()=>{generation.current++;setState({phase:'idle',text:'',error:'',titles:[]});return()=>{generation.current++;};},[snapshot.installedDigest,blocked]);
  const choose=async file=>{const gen=++generation.current;if(!file)return;setState({phase:'reading',text:'',error:'',titles:[]});try{if(file.size>128*1024)throw Error('文件不能超过128 KiB');const text=await file.text();const data=reflexInspectImport(text,snapshot);if(gen===generation.current)setState({phase:'checked',text,error:'',titles:data.arcs.map(a=>a.title)});}catch(e){if(gen===generation.current)setState({phase:'failed',text:'',error:e.message,titles:[]});}};
  return h('div',{className:'sc-rx-import'},h('label',null,'导入本模块反射弧 JSON ',h('input',{type:'file',accept:'.json,application/json',disabled:blocked||dirty||snapshot.userBundleStale,'aria-label':'导入反射弧 JSON',onChange:e=>{choose(e.target.files[0]);e.target.value='';}})),
    h('p',{className:'sc-rx-muted'},dirty?'请先处理当前草稿，再增删条目。':'导入后新增条目先停用；移除只改变当前组合，原材料和预设保留。'),
    state.phase==='reading'?h('p',{role:'status'},'正在读取并检查文件…'):null,
    state.error?h('p',{className:'sc-rx-error',role:'alert'},state.error):null,
    state.phase==='checked'?h('div',null,h('p',null,'待导入：'+state.titles.join('、')),h('button',{className:'sc-btn',disabled:blocked||dirty,onClick:()=>onImport(state.text)},'导入并更新组合')):null);
}
function ReflexModuleGroup({pack,api,expanded,onExpand,hidden,refreshKey,panelEpoch,kernelState,available}) {
  const [state,setState]=useState({phase:'loading',snapshot:null,draft:null,fresh:false}),[name,setName]=useState(''),[preset,setPreset]=useState(''),[located,setLocated]=useState('');
  const nodes=useRef({});
  const [presetsOpen,setPresetsOpen]=useState(false);
  const [seenPreset,setSeenPreset]=useState(null),[seenName,setSeenName]=useState(null);
  const [panel,setPanel]=useState('');
  const controller=useMemo(()=>createReflexGroupController(api,pack,setState),[api,pack.packId]);
  useEffect(()=>()=>controller.dispose(),[controller]);
  useEffect(()=>{if(expanded&&!document.hidden)controller.refresh();},[controller,expanded,refreshKey,pack.digest]);
  const s=state,snapshot=s.snapshot,busy=['loading','checking','submitting'].includes(s.phase),wired=!!snapshot?.bundle;
  const blocked=s.staleDraft||busy||!s.fresh||s.phase==='unknown'||!wired||!snapshot?.writable||!available;
  useEffect(()=>{setPanel('');},[panelEpoch,expanded,hidden,blocked,snapshot?.installedDigest]);
  const errors=snapshot&&s.draft?reflexConfigurationErrors(snapshot,s.draft):[];
  const edit=patch=>controller.edit({...s.draft,...patch});
  const locate=id=>{const arc=snapshot?.arcs.find(a=>a.id===id);if(!arc)return;setLocated(id);nodes.current[id]?.scrollIntoView({block:'nearest',behavior:'auto'});nodes.current[id]?.focus();};
  const selected=snapshot?.presets.find(p=>p.id===preset);
  const saveTarget=snapshot?.presets.find(p=>p.name===name);
  // An absent name and an existing legacy preset without a revision are distinct.
  const marker=p=>p?(p.revision??'legacy'):null;
  const nameChanged=!!name&&seenName!==marker(saveTarget);
  const selectionChanged=!!preset&&(!selected||seenPreset!==marker(selected));
  const sourceLabel={ 'developer-default':'开发者默认',user:'用户配置',preset:'已应用预设',unknown:'待核对' }[snapshot?.configurationSource]||'待核对';
  const title=reflexModuleName(pack);
  const bodyId='sc-rx-body-'+pack.packId;
  return h('section',{className:'sc-rx-group','data-group':pack.packId,hidden},
    h('header',{className:'sc-rx-module-bar'},
      h(ModuleFoldButton,{className:'sc-rx-group-toggle',expanded,onToggle:onExpand,bodyId,title},
        h('span',{className:'sc-rx-group-title'},h('strong',null,title),h('small',null,pack.packId+' · '+(pack.identity?.version||pack.version||'版本待核对')))),
      api.capabilities.presets&&(!snapshot||wired)?h('button',{type:'button',className:'sc-btn ghost','aria-label':title+' 的预设','aria-expanded':expanded&&presetsOpen,onClick:()=>{if(!expanded)onExpand();setPresetsOpen(!expanded||!presetsOpen);}},'预设'):null),
    expanded&&!hidden?h('div',{id:bodyId,className:'sc-rx-group-body'},
      presetsOpen&&wired&&s.draft?h('div',{className:'sc-rx-presets'},h('div',null,h('h4',null,'模块预设'),h('p',{className:'sc-rx-muted'},'完整保存组成、顺序、开关、参数及源码引用。加载并应用会恢复该组合。开发者默认受保护，另可保存12个用户预设。')),
          h('div',{className:'sc-rx-preset-row'},h('input',{'aria-label':'预设名称',placeholder:'给这套配置起个名字',maxLength:60,value:name,disabled:blocked||!api.capabilities.presets,onChange:e=>{setName(e.target.value);setSeenName(marker(snapshot.presets.find(p=>p.name===e.target.value)));}}),h('button',{className:'sc-btn ghost',disabled:blocked||nameChanged||!api.capabilities.presets||!!reflexPresetNameError(name)||errors.length>0,onClick:()=>controller.submit('savePreset',{name})},'保存预设')),
          nameChanged?h('button',{className:'sc-btn ghost',disabled:blocked,onClick:()=>setSeenName(marker(saveTarget))},'同名预设已变化，按当前版本重新核对'):null,
          selectionChanged?h('p',{role:'status'},'所选预设已变化，请重新选择。'):null,
          h('div',{className:'sc-rx-preset-row'},h('select',{'aria-label':'已保存预设',value:selectionChanged?'':preset,disabled:blocked||!api.capabilities.presets,onChange:e=>{setPreset(e.target.value);setSeenPreset(marker(snapshot.presets.find(p=>p.id===e.target.value)));}},h('option',{value:''},'选择本模块预设'),snapshot.presets.map(p=>h('option',{key:p.id,value:p.id},p.name+(p.source==='developer'?'（受保护）':'')+(!reflexPresetCompatible(snapshot,p)?'（旧版，需适配）':'')))),
            h('button',{className:'sc-btn',disabled:blocked||s.dirty||selectionChanged||!reflexPresetCompatible(snapshot,selected),onClick:()=>controller.submit('applyPreset',{presetId:selected.id})},'加载并应用')),
          !blocked&&wired&&snapshot.presets.some(p=>p.revision)?h('div',null,
            selected&&!selectionChanged&&reflexPresetCompatible(snapshot,selected)?h(ReflexExport,{key:JSON.stringify([snapshot.installedDigest,selected.name,selected.revision]),api,snapshot,kind:'preset',entry:selected.name}):null,
            h(ReflexPresetFile,{key:snapshot.installedDigest,snapshot,submit:controller.submit})):null):null,
      h('div',{className:'sc-rx-group-summary'},h('span',null,'配置来源：',h('strong',null,sourceLabel)),
        h('span',{className:'sc-rx-muted'},snapshot?.installedLabel||'安装信息待核对'),
        h('span',{className:'sc-rx-muted'},({running:'模块运行中','installed-disabled':'模块未启动',disabled:'模块已停用',failed:'模块启动失败'})[snapshot?.runtime]||'模块运行状态待核对'),
        h('button',{className:'sc-btn ghost',disabled:busy,onClick:()=>controller.refresh()},'刷新核对')),
      snapshot&&!wired?h('p',{className:'sc-rx-pending'},'此模块使用旧版补丁工作台；新版参数和预设不适用于该包。'):null,
      wired?h('p',{className:'sc-rx-muted'},'首次安装采用开发者默认；可增删当前组合并保存完整预设。'):null,
      wired&&(!snapshot.writable||snapshot.groupState==='needs-review')?h('p',{className:'sc-rx-pending',role:'status'},'当前材料或版本需要复核。保留原选择；请核对新版参数、缺失项与预设版本。'):null,
      s.phase==='loading'?h('p',{role:'status'},'正在读取模块配置…'):null,
      s.error?h('div',{className:'sc-rx-error',role:'alert'},h('strong',null,s.phase==='unknown'?'结果待核对':s.error.message),h('p',null,s.error.message+' · '+s.error.hint),h('small',null,s.error.code)):null,
      s.notice?h('p',{className:'sc-rx-status',role:'status'},s.notice):null,
      s.staleDraft?h('div',{className:'sc-rx-pending',role:'status'},h('p',null,'模块配置已更新。旧草稿已保留，可以展开复制，核对后再重新编辑。'),h('details',null,h('summary',null,'查看旧草稿'),h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},JSON.stringify(s.draft,null,2))),h('button',{className:'sc-btn ghost',disabled:busy||!s.fresh||!available,onClick:()=>controller.discard()},'舍弃旧草稿并载入当前配置')):s.dirty?h('p',{className:'sc-rx-draft',role:'status'},'本地草稿 · 先应用或撤销草稿，再加载其他预设。'):null,
      snapshot?h('div',null,
        wired?h(ReflexImport,{snapshot,blocked,dirty:s.dirty,onImport:text=>controller.submit('importArcs',{text})}):null,
        snapshot.removedDeveloperArcs?.length?h('p',{className:'sc-rx-muted'},'已移除开发者条目：'+snapshot.removedDeveloperArcs.join('、')+'；加载“开发者默认”可恢复。'):null,
        snapshot.userBundleStale?h('div',{className:'sc-rx-pending'},h('p',null,'用户补丁属于旧模块版本；可加载新版开发者默认，或移除旧材料后重新导入。'),h('button',{className:'sc-btn ghost',disabled:blocked||s.dirty,onClick:()=>controller.submit('removeArcs',{arcIds:[...new Set([...snapshot.userArcs.map(a=>a.id),...snapshot.removedDeveloperArcs])]})},'移除全部旧版用户材料')):null,
        wired?h(ReflexArcBoard,{snapshot,draft:s.draft,blocked,dirty:s.dirty,report:s.report,panel,setPanel,located,nodes,api,edit,
          check:controller.check,remove:id=>controller.submit('removeArcs',{arcIds:[id]})}):null,
        errors.length?h('div',{className:'sc-rx-error',role:'alert'},errors.join('；')):null,
        h(ReflexConflictList,{report:s.report,onLocate:locate}),
        h('div',{className:'sc-rx-actions'},h('button',{className:'sc-btn ghost',disabled:blocked||errors.length>0,onClick:()=>controller.check()},s.phase==='checking'?'正在检查…':'检查冲突'),
          h('button',{className:'sc-btn',disabled:blocked||(!s.dirty&&!['pending-application','needs-review','ready'].includes(snapshot.groupState))||errors.length>0||!s.report?.canApply||s.report?.issues.some(i=>i.severity==='red'||i.blocksBuild),onClick:()=>controller.submit('applyConfiguration')},'应用当前配置'),
          h('button',{className:'sc-btn ghost',disabled:blocked||!s.dirty,onClick:()=>controller.discard()},'撤销草稿'),
          wired&&!snapshot.presets.some(p=>p.source==='developer')?h('button',{className:'sc-btn ghost',disabled:blocked||!snapshot.defaults,onClick:()=>controller.useDefaults()},'使用新版默认作为草稿'):null),
        !wired&&available?h('details',{className:'sc-rx-legacy'},h('summary',null,'旧版补丁操作 · 导入、应用与恢复'),h(ReflexModsPanel,{kernelState,fixedPackage:pack})):!wired?h('p',{className:'sc-rx-muted'},'安装身份待核对，旧版操作暂不可用。'):null):null):h('div',{id:bodyId,hidden:true}));
}

function reflexModuleName(pack) {
  return pack.identity?.name || pack.packId.split('/').pop();
}

function ReflexGroups({api=reflexGroupsApi,kernelState}) {
  const [state,setState]=useState({phase:'loading',packages:[],error:null}),[expanded,setExpanded]=useState({}),[refreshKey,setRefreshKey]=useState(0);
  const [panelEpoch,setPanelEpoch]=useState(0),[query,setQuery]=useState('');
  const needle=query.trim().toLowerCase();
  const matches=pack=>[reflexModuleName(pack),pack.packId].some(value=>value.toLowerCase().includes(needle));
  useEffect(()=>{const visibility=()=>{if(!document.hidden)setRefreshKey(n=>n+1);};document.addEventListener('visibilitychange',visibility);return()=>document.removeEventListener('visibilitychange',visibility);},[]);
  useEffect(()=>{
    if(document.hidden)return;let alive=true;const ctrl=new AbortController();setState(s=>({...s,phase:'loading',error:null}));
    Promise.resolve(api.packages(ctrl.signal)).then(out=>{
      if(!alive)return;const rows=out?.data?.packages;
      if(!out?.ok||!Array.isArray(rows)||rows.some(p=>typeof p.packId!=='string'||typeof p.digest!=='string')||new Set(rows.map(p=>p.packId)).size!==rows.length){setState(s=>({...s,phase:'failed',error:out?.error||{message:'模块列表无法确认',hint:'刷新后重试'}}));return;}
      setState({phase:'ready',packages:rows,error:null});
    }).catch(()=>{if(alive)setState(s=>({...s,phase:'failed',error:{message:'模块列表读取失败',hint:'刷新核对，不会生成虚拟模块'}}));});return()=>{alive=false;ctrl.abort();};
  },[api,refreshKey]);
  return h('section',{className:'sc-rx-workspace','aria-label':'按模块管理反射弧'},
    h('style',null,REFLEX_GROUP_CSS),
    h('div',{className:'sc-rx-heading'},h('div',null,h('span',{className:'sc-rx-eyebrow'},'MODULE REFLEXES'),h('h3',null,'模块反射弧')),
      h('button',{className:'sc-btn ghost',disabled:state.phase==='loading',onClick:()=>setRefreshKey(n=>n+1)},'刷新模块')),
    h('label',{className:'sc-rx-search'},'搜索模块名',h('input',{type:'search',value:query,placeholder:'输入模块包名',onChange:e=>setQuery(e.target.value)})),
    state.phase==='ready'&&state.packages.length>0&&!state.packages.some(matches)?h('p',{role:'status'},'没有匹配的模块'):null,
    api.fixture?h('p',{className:'sc-rx-fixture',role:'status'},'隔离交互演示 · 全部数据与应用回执来自夹具，不连接正式模块'):null,
    state.error?h('div',{className:'sc-rx-error',role:'alert'},state.error.message+' · '+state.error.hint):null,
    state.phase==='loading'?h('p',{role:'status'},'正在读取已安装模块…'):null,
    state.phase==='ready'&&!state.packages.length?h('div',{className:'sc-rx-empty'},h('strong',null,'还没有已安装模块'),h('p',null,'安装模块后，这里会出现它的固定分组。')):null,
    state.packages.map(pack=>h(ReflexModuleGroup,{key:pack.packId,pack,api,kernelState,refreshKey,panelEpoch,available:state.phase==='ready',hidden:!matches(pack),expanded:expanded[pack.packId]===true,onExpand:()=>{setPanelEpoch(n=>n+1);setExpanded(s=>({...s,[pack.packId]:s[pack.packId]!==true}));}})));
}
