const codingStates={renewal:'目录设置已变化，等待主人重新批准',pending:'等待主人决定',permission:'等待核对完全权限和实践目录',denied:'主人已拒绝',dispatching:'已受理，请核对会话回执',created:'已创建会话',submitted:'编码会话已接收，等待结束回执','turn-ended':'编码会话已结束','turn-stopped':'编码会话已中止，请核对记录',blocked:'编码会话受阻，请查看会话里的原因',quota:'目录已达上限，请在编码会话核对是否已停止', 'system-quota':'系统容量上限无法确认，编码会话已请求停止，请核对后再续接','permission-changed':'会话权限或工作目录已变化，请核对会话',unknown:'执行结果未知，请在对应会话核对'};
const practiceApiOptions = {base:'/surfcore-api/butler',domain:'practice',label:'实践设置'};
function useCodingSnapshot(watch) {
  const [data,setData]=useState(null), [busy,setBusy]=useState(false), [notice,setNotice]=useState('');
  const active=useRef(null);
  async function request(body) {
    if (active.current) return;
    const controller=active.current=new AbortController();
    setBusy(true);
    const result=await memRequest('/coding',{...practiceApiOptions,signal:controller.signal,timeoutMs:40000,...(body && {method:'POST',body})});
    if (active.current!==controller) return;
    active.current=null;setBusy(false);
    if (!result.ok || !Number.isSafeInteger(result.data?.settings?.revision) || !Array.isArray(result.data.items)) {
      if (!body || !result.error?.code?.startsWith('practice.')) setData(null);
      else setData(previous=>previous && {...previous,systemQuota:null});
      setNotice(result.error?.code==='practice.api-not-mounted' ? '当前后台还没有加载实践设置。重新加载 SurfCore 后台后，就可以选择文件夹。' : [result.error?.message || '无法读取实践设置',result.error?.hint].filter(Boolean).join(' · '));return;
    }
    setData(result.data);setNotice('');
    if (body) window.dispatchEvent(new CustomEvent('surfcore:coding-changed'));
  }
  useEffect(()=>{
    function cancel(){const current=active.current;active.current=null;current?.abort();}
    function refresh(){if(document.hidden){cancel();setData(null);setBusy(false);}else void request();}
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('surfcore:coding-changed',refresh);
    if(watch) window.addEventListener('surfcore:butler-snapshot',refresh);
    refresh();
    return ()=>{cancel();document.removeEventListener('visibilitychange',refresh);window.removeEventListener('surfcore:coding-changed',refresh);window.removeEventListener('surfcore:butler-snapshot',refresh);};
  },[watch]);
  return {data,busy,notice,request};
}
function PracticeSettings() {
  const {data,busy,notice,request}=useCodingSnapshot(false);
  const [root,setRoot]=useState(''),[gb,setGb]=useState('10'),[system,setSystem]=useState(false);
  const [picking,setPicking]=useState(false), [folderNotice,setFolderNotice]=useState('');
  const picker=useRef(null), loadedRevision=useRef(null);
  useEffect(()=>()=>{picker.current?.abort();picker.current=null;},[]);
  async function chooseFolder() {
    if (picker.current) return;
    const controller=picker.current=new AbortController();
    setPicking(true); setFolderNotice('');
    try {
      const result=await requestNativeWindow('/coding/folder',practiceApiOptions,controller);
      if (controller.signal.aborted || result.data?.cancelled) return;
      if (result.ok && result.data?.path) setRoot(result.data.path);
      else setFolderNotice([result.error?.message || '无法读取所选文件夹',result.error?.hint].filter(Boolean).join(' · '));
    } finally { if (picker.current===controller) {picker.current=null;setPicking(false);} }
  }
  useEffect(()=>{if(data && loadedRevision.current!==data.settings.revision){loadedRevision.current=data.settings.revision;setRoot(data.settings.root);setGb(String(data.settings.limitBytes/1e9));setSystem(data.settings.requireSystemQuota);}},[data?.settings.revision,data?.settings.requireSystemQuota]);
  const btn=(text,onClick,disabled)=>h('button',{type:'button',className:'sc-btn ghost',onClick,disabled:busy||picking||disabled},text);
  return h('section',{className:'sc-box sc-planet-cap-panel'},h('h3',null,'自主实践目录'),
    h('div',{className:'sc-planet-cap-actions'},btn(picking?'正在选择…':root?'更换文件夹':'选择文件夹',chooseFolder,!data),
      picking && h('button',{type:'button',className:'sc-btn ghost',onClick:()=>picker.current?.cancelWindow?.()},'取消选择'),
      h('output',{'aria-label':'本机目录',style:{overflowWrap:'anywhere'}},root || (data?'尚未选择文件夹':'实践目录尚未载入'))),
    folderNotice && h('p',{role:'alert'},folderNotice),
    h('label',null,'容量上限（GB）',h('input',{type:'number',min:0.001,step:'any',value:gb,onChange:e=>setGb(e.target.value)})),
    h('label',null,h('input',{type:'checkbox',checked:system,onChange:e=>setSystem(e.target.checked)}),'要求系统容量上限'),
    h('div',null,btn('保存',()=>request({action:'configure',root,requireSystemQuota:system,limitBytes:Math.round(Number(gb)*1e9),revision:data.settings.revision}),!data||!root.trim()||!(Number(gb)>0)),btn('刷新',()=>request())),
    h('p',{role:'status'},notice||(busy?'处理中…':root && data && root!==data.settings.root?'文件夹已选好，点击保存后生效。':data?.settings.root?'当前目录 · '+data.settings.root:'尚未设置实践目录')),
    data?.settings.root && h('div',null,
      btn('核对系统容量限制',()=>request({action:'inspect-quota',revision:data.settings.revision})),
      (data.systemQuota?.state==='available' || data.systemQuota?.adjustable || (!data.settings.requireSystemQuota && ['volume','directory'].includes(data.systemQuota?.state))) && btn(data.systemQuota.state==='available'||data.systemQuota.adjustable?'应用系统目录硬配额':'使用已核实的系统上限',()=>request({action:'apply-quota',revision:data.settings.revision})),
      data.settings.requireSystemQuota && h('p',null,'开工、编码期间及结束前均会核对系统上限。'),
      data.systemQuota?.state==='writer' && h('p',null,'需要系统级上限时，可选择已设置硬配额的目录，或容量符合上限的独立卷中的目录。'),
      data.systemQuota && h('p',null,({directory:'系统目录硬配额',volume:'所在卷容量上限',writer:'编码写入配额',existing:'编码写入配额，系统另有管理员配额',available:'编码写入配额，可应用系统目录硬配额'})[data.systemQuota.state]+' · '+data.systemQuota.bytes/1e9+' GB')),
    data?.items.map(item=>h('div',{key:item.id},h('p',null,item.spec.工具用途+' · '+(codingStates[item.state]||'状态未知')+(item.generation?' · 第 '+item.generation+' 轮':'')+(item.sessionId?' · '+item.sessionId:'')),
      item.savedSources?.length>0 && h('details',null,h('summary',null,'查看源码写入回执'),h('p',null,data.settings.root),
        h('ul',null,item.savedSources.map(row=>h('li',{key:row.generation+'/'+row.file},'第 '+row.generation+' 轮 · ',h('code',null,row.file))))),
      item.state==='turn-ended' && item.revision===data.settings.revision && item.savedSources?.length===0 && h('p',null,'此目录尚无已记录的源码写入。'),
      item.canContinue && h('details',null,h('summary',null,'授权下一轮编码'),h('p',null,item.prompt),h('p',null,item.spec.验收方法),h('p',null,data.settings.root),
        ['dsh','codex'].map(engine=>h('button',{type:'button',key:engine,disabled:busy,onClick:()=>request({action:'continue',id:item.id,attemptId:item.attemptId,engine,revision:data.settings.revision})},'同意续接 · '+(engine==='dsh'?'DSH':'Codex')))))));
}
function CodingQuestion() {
  const {data,busy,notice,request}=useCodingSnapshot(true);
  const [folded,setFolded]=useState('');const card=useRef(null);
  const [seen,setSeen]=useState([]);
  const item=data?.items.find(row=>row.state==='permission') ?? data?.items.find(row=>['pending','renewal'].includes(row.state)) ?? data?.items.find(row=>['blocked','permission-changed','system-quota'].includes(row.state) && !seen.includes(row.attemptId ?? row.id));
  if(!item) return null;
  const blocked=['blocked','permission-changed','system-quota'].includes(item.state);
  const key=(item.attemptId ?? item.id)+'/'+item.state;
  if(folded===key) return h('button',{className:'sc-maid-alert-chip',type:'button',onClick:()=>setFolded('')},blocked?'管家 · 编码会话受阻':'管家 · 待确认编码计划');
  if(item.state==='permission') {
    const dsh=item.engine==='dsh';
    return h(ButlerInterceptionPopup,{label:'核对编码权限',card,back:()=>setFolded(key)},
      h('header',null,h('strong',null,'这份计划还在等权限')),
      h('p',null,item.spec.工具用途),h('p',null,dsh?'请在这个 DSH 会话选择完全权限，并核对工作目录。':'请在 Codex 为这个实践目录配置完全权限，再点核对。'),
      h('p',null,data.settings.root),dsh && h('code',null,item.sessionId),
      h('footer',null,h('button',{type:'button',disabled:busy,onClick:()=>decidePermission('deny')},'取消本笔'),
        h('button',{type:'button',disabled:busy,onClick:()=>decidePermission('recheck')},'核对权限并继续')),
      h('p',{role:'status'},notice||(busy?'正在核对…':'')));
    function decidePermission(action){return request({action,engine:item.engine,id:item.id,attemptId:item.attemptId,revision:data.settings.revision});}
  }
  if(blocked) {
    const engine=item.engine==='dsh'?'DSH':'Codex';
    return h(ButlerInterceptionPopup,{label:'编码会话受阻',card,back:()=>setFolded(key)},
      h('header',null,h('strong',null,(item.state==='permission-changed'?engine+' 会话权限或目录变化':engine+' 编码会话受阻'))),
      h('p',null,item.spec.工具用途),h('p',null,item.state==='system-quota'?'系统容量限制当前无法确认，请在实践设置中核对系统上限和会话回执。':item.state==='permission-changed'?'已请求中止。请核对会话记录和实践目录后再处理。':'请在 '+engine+' 核对会话记录。若会话要求完全权限，可在该会话确认。'),
      item.sessionId && h('p',null,'会话编号 ',h('code',null,item.sessionId)),
      h('footer',null,h('button',{type:'button',onClick:()=>setSeen(ids=>[...ids,item.attemptId ?? item.id])},'知道了')));
  }
  const decide=(action,engine)=>request({id:item.id,attemptId:item.attemptId,action,engine,revision:data.settings.revision});
  const button=(text,act,disabled=false)=>h('button',{type:'button',disabled:busy||disabled,onClick:act},text);
  return h(ButlerInterceptionPopup,{label:'管家询问编码授权',card,back:()=>setFolded(key)},
    h('header',null,h('strong',null,item.state==='renewal'?'实践目录设置已更改，允许在新会话执行这份计划吗？':'允许为这项计划编写工具吗？')),
    h('p',null,item.spec.工具用途),h('p',null,item.spec.实现要求),h('p',null,'验收 · '+item.spec.验收方法),
    h('details',null,h('summary',null,'交给编码会话的计划'),h('p',null,item.goal),h('p',null,item.prompt),h('ol',null,item.stages.map((stage,i)=>h('li',{key:i},stage.method+' · '+stage.evidence)))),
    h('p',null,data.settings.root?data.settings.root+' · '+data.settings.limitBytes/1e9+' GB':'请先到内核能力页设置自主实践目录。'),
    h('p',null,'两种会话都通过专用工具在实践目录新建源码，写入前核对剩余容量。管家在接单的会话核对完全权限。Codex 读取该目录已有授权，DSH 每次新建会话都需授权。'),
    h('footer',null,button('稍后',()=>setFolded(key)),button('拒绝',()=>decide('deny')),button('同意 · DSH',()=>decide('approve','dsh'),!data.settings.root),button('同意 · Codex',()=>decide('approve','codex'),!data.settings.root)),
    h('p',{role:'status'},notice||(busy?'处理中…':'')));
}