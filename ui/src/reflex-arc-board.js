function ReflexArcBoard({snapshot, draft, blocked, dirty, report, panel, setPanel, located, nodes, api, edit, check, remove}) {
  const detail = useRef(null);
  const [removal, setRemoval] = useState(null);
  const removeBlocked = blocked || dirty || snapshot.userBundleStale;
  useEffect(() => {
    if (removeBlocked) setRemoval(null);
  }, [removeBlocked]);
  useEffect(() => {
    const dialog = detail.current;
    if (!dialog) return;
    const trigger = nodes.current[panel]?.querySelector('.sc-rx-settings');
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, [panel, blocked]);
  if (!Array.isArray(draft?.enabled)) return h('p',{className:'sc-rx-pending',role:'status'},'反射弧启用状态待核对');
  const arcs = new Map(snapshot.arcs.map(arc => [arc.id, arc]));
  const selected = arcs.get(panel);
  const format = 'application/x-surfcore-reflex';
  function transfer(id, active, target, preview) {
    if (blocked) return;
    const patch = reflexLaneMove(draft, id, active, target);
    if (patch) { edit(patch); if (preview) check(); }
  }
  function drop(event, active, target) {
    event.preventDefault(); event.stopPropagation();
    try {
      const payload = JSON.parse(event.dataTransfer.getData(format));
      if (payload.packId === snapshot.packId) transfer(payload.id, active, target, true);
    } catch { /* Ignore unrelated drags. */ }
  }
  function dragOver(event) {
    if (!blocked && Array.from(event.dataTransfer.types).includes(format)) event.preventDefault();
  }
  function card(id, index, ids, active) {
    const arc = arcs.get(id);
    if (!arc) return h('li',{key:id,role:'alert'},'当前版本缺少 '+id+'，请核对模块版本。');
    const open = () => setPanel(id);
    const issues = report?.issues?.filter(issue => issue.participants?.some(p => p.id === id || p.digest === id)) || [];
    const severity = ['red','yellow','green'].find(color => issues.some(issue => issue.severity === color));
    return h('li',{key:id,'data-arc':id,tabIndex:-1,ref:node=>{if(node)nodes.current[id]=node;else delete nodes.current[id];},
      className:'sc-rx-arc'+(located===id?' located':'')+(panel===id?' selected':''),draggable:!blocked,
      onDragStart:e=>{e.dataTransfer.setData(format,JSON.stringify({packId:snapshot.packId,id}));e.dataTransfer.effectAllowed='move';},
      onDragOver:dragOver,onDrop:e=>drop(e,active,id)},
      h('div',{className:'sc-rx-arc-head'},active?h('span',{className:'sc-rx-rank','aria-label':'优先级 '+(index+1)},index+1):null,
        h('div',{className:'sc-rx-arc-title'},h('strong',null,arc.title),
          h('small',null,arc.origin==='developer'?'开发者附带':arc.origin==='user'?'用户添加':'来源待核对')),
        severity?h('span',{className:'sc-rx-mark '+severity},{red:'阻止应用',yellow:'顺序提醒',green:'检查通过'}[severity]):null,
        h('button',{type:'button',className:'sc-btn ghost sc-rx-settings',disabled:blocked,onClick:open,'aria-haspopup':'dialog','aria-label':'设置 '+arc.title},'设置')),
      h('div',{className:'sc-rx-card-actions'},
        h('button',{type:'button',className:'sc-btn ghost',disabled:blocked,onClick:()=>transfer(id,!active,null,false),'aria-label':(active?'停用 ':'启用 ')+arc.title},active?'停用':'启用'),
        active?['上移','下移'].map((label,i)=>{const target=ids[index+(i?1:-1)];return h('button',{key:label,type:'button',className:'sc-btn ghost',disabled:blocked||!target,'aria-label':label+' '+arc.title,onClick:()=>transfer(id,active,target,false)},i?'↓':'↑');}):null,
        h('button',{type:'button',className:'sc-btn ghost',disabled:removeBlocked,'aria-haspopup':'dialog',onClick:e=>setRemoval({id,trigger:e.currentTarget,digest:snapshot.installedDigest,bundle:snapshot.bundleDigest}),'aria-label':'从当前组合移除 '+arc.title},'移除')));
  }
  function lane(active) {
    const ids = draft.order.filter(id => draft.enabled.includes(id) === active);
    const title = active ? '已启用' : '反射弧仓库 · 未启用';
    return h('section',{key:title,'aria-label':title+'反射弧','data-lane':active?'enabled':'disabled',className:'sc-rx-lane',onDragOver:dragOver,onDrop:e=>drop(e,active,null)},
      h('h4',null,title,h('span',null,ids.length)),
      h('p',{className:'sc-rx-muted'},active?'从上到下，优先级递减':'拖到右栏或点击启用'),
      ids.length?h('ol',{className:'sc-rx-arcs'},ids.map((id,i)=>card(id,i,ids,active))):h('p',{className:'sc-rx-empty'},active?'还没有启用的反射弧':'没有待启用的反射弧'));
  }
  const close = () => setPanel('');
  return h('div',null,h('div',{className:'sc-rx-board'},[lane(false),lane(true)]),
    removal && !removeBlocked && arcs.has(removal.id) && removal.digest === snapshot.installedDigest && removal.bundle === snapshot.bundleDigest && h(ReflexRemoveDialog, {
      arc: arcs.get(removal.id), active: draft.enabled.includes(removal.id), trigger: removal.trigger,
      close: () => setRemoval(null), disable: () => transfer(removal.id, false, null, false), remove: () => remove(removal.id)
    }),
    selected && !blocked ? h('dialog',{className:'sc-rx-detail',ref:detail,'aria-label':selected.title+' 设置',onContextMenu:e=>{
      e.stopPropagation();
      if (!isEditableContextTarget(e.target)) { e.preventDefault(); close(); }
    },onKeyDown:e=>{
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close();}
    },onCancel:e=>{e.preventDefault();close();}},
      h('h4',null,selected.title),snapshot.presets.some(p=>p.revision)?h(ReflexExport,{key:JSON.stringify([panel,snapshot.installedDigest,snapshot.bundleDigest]),api,snapshot,kind:'arc',entry:panel}):null,
      h(ReflexSettingsEditor,{key:selected.id,api,snapshot,arc:selected,parameters:draft.parameters[panel],onClose:close,
        onDraft:values=>edit({parameters:{...draft.parameters,[panel]:values}})})):null);
}

function ReflexRemoveDialog({arc, active, trigger, close, disable, remove}) {
  const dialog = useRef(null), cancel = useRef(null), decided = useRef(false);
  React.useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    cancel.current.focus();
    return () => {
      el.close();
      if (trigger.isConnected && !trigger.disabled) trigger.focus({preventScroll:true});
    };
  }, [trigger]);
  function finish(action) {
    if (decided.current) return;
    decided.current = true;
    close();
    action?.();
  }
  return h('dialog', {className:'sc-rx-detail', ref:dialog, 'aria-label':'移除反射弧', 'aria-describedby':'sc-rx-remove-warning',
    onCancel:e=>{e.preventDefault();finish();}, onContextMenu:e=>{e.preventDefault();e.stopPropagation();finish();},
    onKeyDown:e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finish();}}},
    h('h4', null, '移除「'+arc.title+'」？'),
    h('p', {id:'sc-rx-remove-warning'}, '从当前组合移除后无法撤销。原材料和已保存的预设会保留。'),
    h('p', null, active ? '如果只是暂时不用，建议移到停用区，以后可以再启用。' : '这条反射弧已经停用。建议先留在停用区，以后可以再启用。'),
    h('div', {className:'sc-rx-actions'},
      h('button', {type:'button',ref:cancel,className:'sc-btn ghost',onClick:()=>finish()}, active ? '取消' : '留在停用区'),
      active && h('button', {type:'button',className:'sc-btn',onClick:()=>finish(disable)}, '移到停用区'),
      h('button', {type:'button',className:'sc-btn danger',onClick:()=>finish(remove)}, '确认移除')));
}

function ReflexSettingsEditor({api,snapshot,arc,parameters,onClose,onDraft}) {
  const [generic,setGeneric]=useState(false);
  const modeHeading=useRef(null);
  useEffect(()=>modeHeading.current?.focus(),[generic]);
  if (arc.ui && !generic) {
    return h('section',{'aria-label':'作者配置面板'},
      h('h5',{ref:modeHeading,tabIndex:-1},'作者配置面板'),
      h(ReflexCustomPanel,{api,snapshot,arc,parameters,onClose,onDraft,active:true,onUseForm:()=>setGeneric(true)}));
  }
  return h('section',{'aria-label':'通用配置'},
    h('h5',{ref:modeHeading,tabIndex:-1},'通用配置'),
    h('div',{className:'sc-rx-actions'},
      arc.ui?h('button',{className:'sc-btn ghost',type:'button',onClick:()=>setGeneric(false)},'返回作者面板'):null,
      h('button',{className:'sc-btn ghost',type:'button',onClick:onClose},'关闭配置面板')),
    arc.parameters.length?h('div',{className:'sc-rx-parameters'},arc.parameters.map(field=>h(ReflexParameter,{
      key:field.key,arc,field,value:parameters?.[field.key],onChange:value=>onDraft({...parameters,[field.key]:value})
    }))):h('p',{className:'sc-rx-muted'},'此反射弧没有可调参数'));
}
