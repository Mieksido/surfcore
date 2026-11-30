function ReflexModCard({mod,enabled,color,busy,onToggle,onMove,onShift,index,count}) {
  return h('article',{className:'sc-reflex-mod-row '+(color||''),'data-digest':mod.digest,tabIndex:-1,draggable:enabled&&!busy,
    onDragStart:e=>{e.dataTransfer.setData('text/plain',mod.digest);e.dataTransfer.effectAllowed='move';},
    onDragOver:e=>{if(enabled&&!busy)e.preventDefault();},
    onDrop:e=>{e.preventDefault();const from=e.dataTransfer.getData('text/plain');if(from)onMove(from,mod.digest);}},
    h('strong',null,mod.title),h('div',{className:'sc-reflex-mod-note'},mod.version+' · '+mod.id),
    h('span',{className:'sc-reflex-mod-note'},({green:'当前检查通过',yellow:'注意顺序',red:'存在冲突'})[color]||'尚未检查当前组合'),
    h('div',{className:'sc-reflex-mod-note'},'修改：'+(mod.files||[]).join('、')),
    h('div',{className:'sc-reflex-mod-note'},'接管能力：'+(mod.capabilities||[]).map(c=>c.title||c.id).join('、')),
    enabled?h('div',{className:'sc-reflex-mod-foot'},
      h('button',{className:'sc-btn ghost',type:'button',disabled:busy||index===0,onClick:()=>onShift(index,-1),'aria-label':'上移 '+mod.title},'上移'),
      h('button',{className:'sc-btn ghost',type:'button',disabled:busy||index===count-1,onClick:()=>onShift(index,1),'aria-label':'下移 '+mod.title},'下移'),
      h('button',{className:'sc-btn ghost',type:'button',disabled:busy,onClick:()=>onToggle(mod.digest)},'移回未启用')):
      h('button',{className:'sc-btn ghost',type:'button',disabled:busy,onClick:()=>onToggle(mod.digest)},'加入本次方案'));
}

function ReflexModsPanel({kernelState,fixedPackage}) {
  const [packages,setPackages]=useState([]),[packId,setPackId]=useState(''),[loadPhase,setLoadPhase]=useState('loading');
  const [packageRevision,setPackageRevision]=useState(0);
  const [view,setView]=useState({phase:'idle',snapshot:null,draft:[],dirty:false,plan:null,error:null,result:null,recovery:null,step:'',fresh:false});
  const [confirmOpen,setConfirmOpen]=useState(false),[startAfter,setStartAfter]=useState(false),[fileError,setFileError]=useState('');
  const controller=useRef(null),generation=useRef(0),mounted=useRef(true),picker=useRef(null);
  const section=useRef(null);
  useEffect(()=>{if(!confirmOpen)return;const close=e=>{if(e.type==='keydown'&&e.key!=='Escape')return;e.preventDefault();e.stopPropagation();setConfirmOpen(false);};
    document.addEventListener('contextmenu',close,true);document.addEventListener('keydown',close,true);
    return()=>{document.removeEventListener('contextmenu',close,true);document.removeEventListener('keydown',close,true);};
  },[confirmOpen]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;controller.current?.dispose();};},[]);
  useEffect(()=>{let alive=true;const ctrl=new AbortController();setLoadPhase('loading');
    if(fixedPackage){setPackages([fixedPackage]);setPackId(fixedPackage.packId);setLoadPhase('ready');return()=>{alive=false;ctrl.abort();};}
    reflexModsApi.packages(ctrl.signal).then(r=>{if(!alive)return;if(!r.ok){setLoadPhase(r.error?.unknown?'unknown':'failed');setFileError((r.error?.message||'模块列表读取失败')+' · '+(r.error?.hint||''));return;}
      const rows=r.data.packages.filter(p=>typeof p.packId==='string'&&typeof p.digest==='string');setPackages(rows);setPackId(v=>rows.some(p=>p.packId===v)?v:rows[0]?.packId||'');setLoadPhase('ready');
    }).catch(()=>{if(alive)setLoadPhase('unknown');});
    return()=>{alive=false;ctrl.abort();};
  },[packageRevision,fixedPackage?.packId,fixedPackage?.digest]);
  useEffect(()=>{controller.current?.dispose();controller.current=null;setView({phase:packId?'loading':'idle',snapshot:null,draft:[],dirty:false,plan:null,error:null,result:null,recovery:null,step:'',fresh:false});
    setConfirmOpen(false);setFileError('');if(!packId)return;
    const id=++generation.current,instance=createReflexModsController(reflexModsApi,packId,s=>{if(mounted.current&&generation.current===id)setView({...s});});controller.current=instance;instance.refresh();
    return()=>{instance.dispose();if(controller.current===instance)controller.current=null;};
  },[packId]);
  const s=view,snapshot=s.snapshot,imported=snapshot?.workspace?.imported||[],ordered=s.draft||[];
  const unused=imported.filter(m=>!ordered.includes(m.digest));
  const selectedPackage=packages.find(p=>p.packId===packId);
  const busy=s.phase==='submitting'||s.phase==='loading';
  const blocked=busy||!s.fresh||s.phase==='unknown';
  const colors=new Map((s.plan?.rows||[]).map(row=>[row.digest,row.color]));
  const mutate=fn=>{const c=controller.current;if(c)fn(c);};
  const toggle=d=>mutate(c=>c.edit(ordered.includes(d)?ordered.filter(x=>x!==d):[...ordered,d]));
  const move=(from,to)=>{if(from===to)return;const next=[...ordered],a=next.indexOf(from),b=next.indexOf(to);if(a<0||b<0)return;next.splice(a,1);next.splice(b,0,from);mutate(c=>c.edit(next));};
  const shift=(index,delta)=>{const next=[...ordered],to=index+delta;if(to<0||to>=next.length)return;[next[index],next[to]]=[next[to],next[index]];mutate(c=>c.edit(next));};
  const chooseFile=async event=>{const file=event.target.files?.[0],owner=controller.current;event.target.value='';setFileError('');if(!file)return;
    if(file.size>128*1024){setFileError('文件超过128KiB，请选择契约范围内的补丁文件。');return;}
    try{const text=await file.text();if(!mounted.current||controller.current!==owner)return;if(new TextEncoder().encode(text).length>128*1024){setFileError('文件内容超过128KiB。');return;}owner?.importText(text);}
    catch{if(mounted.current&&controller.current===owner)setFileError('无法读取所选文件，请重新选择JSON补丁。');}
  };
  const confirmApply=()=>{setConfirmOpen(false);mutate(c=>c.apply(startAfter));};
  const status=snapshot?.installedSelection;
  const summary=!s.fresh||status?.state!=='verified'?'已安装补丁待核对':status?.kind==='original'?'当前安装原版':status?.orderKnown?'已核对 '+status.enabled.length+' 个补丁':'已核对补丁内容，原顺序未知';
  const issues=s.plan?.issues||[];
  const runtimeLabel={running:'运行中','installed-disabled':'已停用',disabled:'已停用',starting:'启动中',stopping:'停止中',failed:'失败',unknown:'待核对'};
  const appliedNames=(status?.members||status?.enabled||[]).map(d=>imported.find(m=>m.digest===d)?.title||d);
  const refresh=()=>{setFileError('');setConfirmOpen(false);setPackageRevision(v=>v+1);mutate(c=>c.refresh());};
  const locateParticipant=participant=>{const mod=imported.find(m=>m.digest===participant.digest||m.id===participant.id);if(!mod)return;const row=Array.from(section.current?.querySelectorAll('[data-digest]')||[]).find(el=>el.dataset.digest===mod.digest);row?.scrollIntoView({block:'nearest'});row?.focus();};
  return h('section',{ref:section,className:'sc-mem-card sc-reflex-mods','aria-label':'模块反射弧补丁'},
    h('div',{className:'sc-reflex-mod-head'},h('h3',null,'模块反射弧'),
      !fixedPackage&&loadPhase==='ready'&&packages.length?h('select',{'aria-label':'选择已安装模块',disabled:busy||confirmOpen,value:packId,onChange:e=>setPackId(e.target.value)},packages.map(p=>h('option',{key:p.packId,value:p.packId},(p.name||p.packId)+' · '+(p.identity?.version||p.version||'版本待核对')))):null,
      h('button',{className:'sc-btn ghost',type:'button',disabled:blocked||!snapshot?.workspace||loadPhase!=='ready'||confirmOpen,onClick:()=>{setFileError('');picker.current?.click();}},'导入补丁'),
      h('input',{ref:picker,className:'sc-reflex-mod-file',type:'file',accept:'application/json,.json',hidden:true,onChange:chooseFile,'aria-label':'选择反射弧补丁JSON'}),
      h('button',{className:'sc-btn ghost',type:'button',disabled:busy||loadPhase==='loading',onClick:refresh},'刷新核对')),
    h('p',{className:'sc-reflex-mod-note'},'补丁会直接覆盖模块代码；原版和每个候选会保留。拖动只改本次方案，需检查并确认应用后才替换安装代码。'),
    loadPhase==='loading'?h('p',{role:'status'},'正在读取已安装模块…'):null,
    loadPhase==='failed'||loadPhase==='unknown'?h('div',{className:'sc-mem-state unknown',role:'alert'},fileError||'模块列表状态待核对；刷新后重试。'):null,
    packId&&s.phase==='loading'?h('p',{role:'status'},'正在核对补丁和运行状态…'):null,
    !packId&&loadPhase==='ready'?h('p',{className:'sc-reflex-mod-note'},'还没有可管理的已安装模块。'):null,
    s.phase==='submitting'?h('p',{role:'status'},s.step||'正在处理，请等待后台确认…'):null,
    s.error?h(MemErrorBlock,{error:s.error,phase:s.phase,onRetry:refresh,retryLabel:'刷新核对'}):null,
    fileError&&loadPhase==='ready'?h('p',{role:'alert'},fileError):null,
    s.result?.codeApplied!==undefined?h('p',{role:'status'},s.result.hint||('代码'+(s.result.codeApplied===true?'已替换':s.result.codeApplied===false?'未替换':'状态待核对')+'；'+(s.result.liveApplied===true?'模块运行中':'模块运行情况请看最新状态'))):null,
    s.result?.state==='disabled'?h('p',{role:'status'},'补丁已导入，尚未应用。'):null,
    s.plan?h('p',{role:'status'},s.plan.canBuild?'当前排列可构建；语法和声明检查不保证作者业务代码正确。':'当前排列存在阻止应用的问题。'):null,
    packId&&snapshot?.state!=='not-initialized'?h('details',null,h('summary',null,'中断检查与恢复'),
      h('p',{className:'sc-reflex-mod-note'},'只恢复工作台选择，不会覆盖安装代码或自动启动模块。'),
      h('button',{className:'sc-btn ghost',disabled:busy||confirmOpen,onClick:()=>mutate(c=>c.recoveryCheck())},'检查中断记录'),
      s.recovery?h('div',null,h('p',null,s.recovery.state==='checked'?'记录检查通过，无需恢复。':'中断记录已保留，请选择恢复方案。'),
        s.recovery.state==='recovery-required'?s.recovery.choices.map(c=>h('button',{key:c.id,className:'sc-btn ghost',disabled:busy||!c.valid,onClick:()=>{if(window.confirm('仅恢复工作台选择：'+c.meaning+'。安装代码不会改变。'))mutate(ctrl=>ctrl.recover(c.id));}},c.valid?'恢复：'+c.meaning:'不可恢复：'+(c.reason||c.id))):null):null):null,
    snapshot?.state==='not-initialized'?h('div',{className:'sc-reflex-mod-confirm'},
      h('p',null,'首次使用会在反射弧工作区保存当前模块原版，不会改动或启动模块。'),
      h('button',{className:'sc-btn',disabled:busy||!selectedPackage?.digest,onClick:()=>mutate(c=>c.initialize(selectedPackage.digest))},'保存原版并开始管理')):null,
    snapshot?.workspace?h('div',null,
      h('div',{className:'sc-reflex-mod-note'},'状态：'+summary+'；模块运行：'+(s.fresh?(runtimeLabel[snapshot.runtime?.state]||'待核对'):'待核对')),
      s.fresh&&appliedNames.length?h('p',{className:'sc-reflex-mod-note'},'已安装的补丁：'+appliedNames.join('、')):null,
      h('p',{role:'status',className:'sc-reflex-mod-note'},s.dirty?'本次排列尚未应用；实际安装的补丁不会随拖动改变。':'右栏显示本次方案；下方确认应用才会替换代码。'),
      !status?.orderKnown&&status?.kind==='patched'?h('p',{className:'sc-mem-state unknown'},'不同补丁顺序生成了相同代码。已核对补丁成员，历史顺序无法确认；应用前按你希望的顺序重新检查。'):null,
      h('div',{className:'sc-reflex-mod-columns'},
        h('div',{className:'sc-reflex-mod-column','aria-label':'未启用补丁'},h('h4',null,'未启用 · '+unused.length),
          unused.length?unused.map(m=>h(ReflexModCard,{key:m.digest,mod:m,enabled:false,color:colors.get(m.digest),busy:blocked||confirmOpen,onToggle:toggle,onMove:move})):'暂无未启用补丁'),
        h('div',{className:'sc-reflex-mod-column','aria-label':'本次方案'},h('h4',null,'本次拟启用 · '+ordered.length),
          ordered.length?ordered.map((d,index)=>{const mod=imported.find(x=>x.digest===d);return mod?h(ReflexModCard,{key:d,mod,enabled:true,index,count:ordered.length,color:colors.get(d),busy:blocked||confirmOpen,onToggle:toggle,onMove:move,onShift:shift}):null;}):'空方案：应用后恢复原版')),
      h('div',{className:'sc-reflex-mod-foot'},
        h('button',{className:'sc-btn ghost',disabled:busy||!s.fresh||!packId,onClick:()=>mutate(c=>c.check())},'检查冲突'),
        h('button',{className:'sc-btn',disabled:blocked||!s.plan?.canBuild||confirmOpen,onClick:()=>{setStartAfter(false);setConfirmOpen(true);}},'确认应用')),
      kernelState!=='running'?h('p',{className:'sc-reflex-mod-note'},'内核未运行：可以安装补丁并保持模块停用；需要内核判断的动作仍会被阻止。'):null,
      issues.length?h('div',{'aria-label':'冲突检查结果'},issues.map((issue,i)=>h('div',{key:issue.code+'-'+i,className:'sc-reflex-mod-issue '+(issue.severity==='red'?'red':'')},
        h('strong',null,issue.severity==='red'?'阻止应用':issue.severity==='yellow'?'注意顺序':'检查结果'),
        ' · '+(issue.message||issue.code),
        issue.files?.length?h('div',{className:'sc-reflex-mod-note'},'文件：'+issue.files.join('、')):issue.path?h('div',{className:'sc-reflex-mod-note'},'文件：'+issue.path):null,
        issue.capabilityId?h('div',{className:'sc-reflex-mod-note'},'能力：'+issue.capabilityId):null,
        issue.participants?.length?h('div',{className:'sc-reflex-mod-note'},'涉及：',issue.participants.map(p=>h('button',{key:p.digest||p.id,className:'sc-btn ghost',type:'button',disabled:!imported.some(m=>m.digest===p.digest||m.id===p.id),onClick:()=>locateParticipant(p)},'定位 '+(p.title||p.id)))):null,
        h('div',{className:'sc-reflex-mod-note'},issue.hint||'刷新检查后再处理')))):null,
      confirmOpen?h('div',{className:'sc-reflex-mod-confirm',role:'dialog','aria-label':'确认应用补丁'},
        h('strong',null,'确认按当前顺序覆盖模块代码？'),
        h('p',{className:'sc-reflex-mod-note'},'后端会先停止旧模块并撤销授权，再替换代码。若结果超时，需刷新核对；不会自动重试。'),
        h('label',null,h('input',{type:'checkbox',checked:startAfter,onChange:e=>setStartAfter(e.target.checked)}),' 应用后尝试启动模块'),
        h('div',{className:'sc-reflex-mod-foot'},h('button',{className:'sc-btn ghost',onClick:()=>setConfirmOpen(false)},'取消'),
          h('button',{className:'sc-btn',onClick:confirmApply},'确认覆盖并应用'))):null
    ):null);
}

