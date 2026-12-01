/** 宿主管理API。没有模块代码执行，也不从UI推断闸门决定。 */
export function createReflexModsApi(request) {
  const bundleGroups=new Set();
  const invalid = () => ({ok:false,error:{code:'reflex.ui.response',message:'后台结果未能确认',hint:'刷新核对，不要重复应用',unknown:true,retryable:true}});
  async function call(action, body, signal, base='/surfcore-api/reflex-mods') {
    const out=await request(action,{base,domain:'reflex-mods',label:'反射弧',signal,keepErrorPayload:true,
      ...(body===undefined?{}:{method:'POST',body,timeoutMs:120000})});
    if(out?.aborted)return out;
    if(!out?.ok){
      if(!out?.error)return invalid();
      const unknown=out.error.unknown||out.status>=500||/api-not-json|operation-unknown/.test(out.error.code);
      return {...out,error:{...out.error,unknown:!!unknown,...(unknown?{hint:'结果尚未确认，请刷新核对；不会自动再次应用'}:{})}};
    }
    const d=out.raw??out.data;
    if(!d||d.ok!==true||out.status>=400)return invalid();
    return {ok:true,data:d};
  }
  return {
    async packages(signal){const r=await call('/status',undefined,signal,'/surfcore-api/packs');
      return r.ok&&!Array.isArray(r.data.packages)?invalid():r;},
    async status(packId,signal){const r=await call('/status?packId='+encodeURIComponent(packId),undefined,signal);
      if(!r.ok)return r;
      if(r.data.state==='bundle'||r.data.group){bundleGroups.add(packId);return r;}
      bundleGroups.delete(packId);
      if(r.data.state==='not-initialized')return r;
      const d=r.data,items=d.workspace?.imported,selection=d.installedSelection;
      if(!Array.isArray(items)||items.some(m=>!m||typeof m.digest!=='string'||typeof m.title!=='string'
        ||!Array.isArray(m.files)||!Array.isArray(m.capabilities))||typeof d.installedDigest!=='string'
        ||selection?.orderKnown===true&&!Array.isArray(selection.enabled)
        ||selection?.members!=null&&!Array.isArray(selection.members)
        ||d.candidate?.enabled!=null&&!Array.isArray(d.candidate.enabled))return invalid();
      return r;},
    panel({packId,digest,arcId},signal){return call('/panel?'+new URLSearchParams({packId,digest,arcId}),undefined,signal);},
    command(action,body,signal){
      if(bundleGroups.has(body?.packId)&&!['preview-selection','save-preset','apply-selection','apply-preset','import-arcs','remove-arcs','export-arcs','export-preset','import-preset'].includes(action))return Promise.resolve({ok:false,error:{code:'reflex.mod.host.bundle-group',message:'此模块使用新版反射弧分组',hint:'刷新模块列表后从固定分组管理配置'}});
      return call('/'+action,body,signal);
    },
  };
}

/** 一个页面工作台的单写者；离页终止请求，已送达的后台操作由下次快照核对。 */
export function createReflexModsController(api,packId,onChange=()=>{}) {
  let state={phase:'loading',snapshot:null,draft:[],dirty:false,plan:null,error:null,result:null,recovery:null,step:'',fresh:false};
  let disposed=false,active=false,readGeneration=0,readCtrl=null,writeCtrl=null;
  const emit=patch=>{state={...state,...patch};if(!disposed)onChange(state);};
  const failed=message=>({ok:false,error:{code:'reflex.ui.check',message,hint:'刷新状态并重新检查补丁排列',retryable:true}});
  const good=r=>r?.ok===true;
  const finishError=r=>emit({phase:r?.error?.unknown||r?.aborted?'unknown':'failed',error:r?.error??failed('结果未确认').error,step:'',fresh:false,result:r?.raw??null});
  async function refresh(internal=false) {
    if(disposed||active&&!internal)return;
    const gen=++readGeneration;readCtrl?.abort();readCtrl=new AbortController();
    emit({phase:'loading',fresh:false});
    let r;try{r=await api.status(packId,readCtrl.signal);}catch{r={...failed('无法读取后台状态'),error:{...failed('无法读取后台状态').error,unknown:true}};}
    if(disposed||gen!==readGeneration)return r;
    if(!good(r)){finishError(r);return r;}
    const s=r.data,seed=s.installedSelection?.orderKnown?s.installedSelection.enabled:s.candidate?.enabled;
    emit({phase:'idle',snapshot:s,fresh:true,error:null,plan:null,...(!state.dirty?{draft:Array.isArray(seed)?[...seed]:[]}: {})});return r;
  }
  async function run(step,fn,{reload=true,inspect=false}={}) {
    if(disposed||active||state.phase==='unknown'&&!inspect)return;
    active=true;readGeneration++;readCtrl?.abort();writeCtrl=new AbortController();
    emit({phase:'submitting',step,error:null,result:null});
    try{
      const r=await fn(writeCtrl.signal);if(disposed)return r;
      if(!good(r)){finishError(r);return r;}
      emit({phase:'success',result:r.data,step:''});
      if(reload){const checked=await refresh(true);if(good(checked))emit({phase:'success'});}
      return r;
    }catch{const r={...failed('请求中断，结果需要核对'),error:{...failed('请求中断，结果需要核对').error,unknown:true}};if(!disposed)finishError(r);return r;}
    finally{active=false;}
  }
  function edit(next) {
    if(disposed||active||!state.fresh||state.phase==='unknown')return;
    const ids=new Set(state.snapshot?.workspace?.imported?.map(m=>m.digest));
    if(next.length>32||new Set(next).size!==next.length||next.some(d=>!ids.has(d)))return;
    emit({draft:[...next],dirty:true,plan:null,recovery:null,result:null,error:null,phase:'idle'});
  }
  return {
    state:()=>state,refresh,edit,
    initialize(installedDigest){return run('保存原版',s=>api.command('initialize',{packId,installedDigest,ack:true},s));},
    importText(text){return run('导入补丁',s=>api.command('import-text',{packId,text},s));},
    check(){return run('检查补丁排列',async s=>{
      const r=await api.command('preview',{packId,enabled:state.draft},s);
      if(good(r)&&!disposed)emit({plan:r.data});return r;
    },{reload:false});},
    apply(start){
      if(!state.fresh||!state.plan?.canBuild)return Promise.resolve(failed('先检查并解决红色冲突'));
      const enabled=[...state.draft],expectedPlanDigest=state.plan.digest,installedDigest=state.snapshot.installedDigest;
      return run('生成补丁方案',async signal=>{
        const built=await api.command('build',{packId,enabled,expectedPlanDigest,ack:true},signal);
        if(!good(built)||disposed||signal.aborted)return built;
        if(typeof built.data.generation!=='string'||typeof built.data.digest!=='string')return {ok:false,error:{...failed('候选回执不完整').error,unknown:true}};
        emit({step:'停止旧模块并应用代码'});
        const result=await api.command('apply',{packId,installedDigest,generation:built.data.generation,digest:built.data.digest,start,ack:true},signal);
        if(good(result)&&!disposed)emit({dirty:false,plan:null});return result;
      });
    },
    recoveryCheck(){return run('核对中断材料',async signal=>{
      const r=await api.command('recovery-check',{packId},signal);if(good(r)&&!disposed)emit({recovery:r.data});return r;
    },{reload:false,inspect:true});},
    recover(choice){if(!state.recovery?.choices?.some(c=>c.id===choice&&c.valid))return Promise.resolve(failed('请选择可核验的恢复项'));
      const expectedDigest=state.recovery.digest;return run('恢复工作台选择',async signal=>{
        const r=await api.command('recover',{packId,choice,expectedDigest,ack:true},signal);
        if(good(r)&&!disposed)emit({dirty:false,recovery:null,plan:null});return r;
      });},
    dispose(){disposed=true;readGeneration++;readCtrl?.abort();writeCtrl?.abort();},
  };
}
