function ReflexCustomPanel({api,snapshot,arc,parameters,active,onDraft,onClose,onUseForm}){
  const sessionRef=useRef(null),container=useRef(null),live=useRef(null),[state,setState]=useState({phase:'loading',message:''}),[attempt,setAttempt]=useState(0);
  live.current={active,packId:snapshot.packId,digest:snapshot.installedDigest,bundleDigest:snapshot.bundleDigest,arcId:arc.id,parameters,onDraft,onClose};
  useEffect(()=>{
    if(!active)return;
    const session=createReflexPanelSession({container:container.current,api,identity:{packId:snapshot.packId,digest:snapshot.installedDigest,bundleDigest:snapshot.bundleDigest},arc,
      getContext:()=>live.current,onDraft:values=>live.current.onDraft(values),onState:setState,onClose:()=>live.current.onClose(),
      validate:values=>{if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).length!==arc.parameters.length||Object.keys(values).some(k=>!arc.parameters.some(p=>p.key===k)))return '参数字段与当前反射弧不一致';return arc.parameters.map(p=>reflexParameterError(p,values[p.key])).filter(Boolean).join('；');}});
    sessionRef.current=session;
    return()=>{session.destroy();sessionRef.current=null;};
  },[api,snapshot.installedDigest,snapshot.bundleDigest,arc.id,active,attempt]);
  return h('section',{className:'sc-rx-custom','aria-label':arc.title+' 配置面板'},
    h('div',{className:'sc-rx-actions'},h('span',null,'作者配置面板 · 仅编辑本条草稿'),h('button',{className:'sc-btn ghost',onClick:onClose},'关闭配置面板')),
    h('p',{className:['failed','invalid'].includes(state.phase)?'sc-rx-error':'sc-rx-muted',role:['failed','invalid'].includes(state.phase)?'alert':'status'},state.message||'面板已连接'),
    state.phase==='failed'?h('button',{className:'sc-btn ghost',disabled:!active,onClick:()=>setAttempt(n=>n+1)},'重试配置面板'):null,
    h('div',{ref:container}),
    h('button',{className:'sc-btn ghost',type:'button',onClick:()=>{sessionRef.current?.destroy();onUseForm();}},'使用通用表单'));
}
