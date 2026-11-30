/** 既有宿主装配的管理控制；可信工厂由宿主提供，HTTP只能确认身份摘要。 */
import { createInstalledExtensionSession } from './extension-loader.mjs';
import { extensionFailure as fail } from './extension-inspect.mjs';

export function createExtensionManagement({installer,butler,resolveAssembly=()=>null}) {
  const sessions=new Map();let closed=false,closing,replacing=null;
  const err=(code,message)=>fail('management.'+code,message,
    '刷新扩展状态并核对当前安装摘要及接线条件；故障时保留包和记录，不自动重试业务动作');
  function assembly(row){
    try{
      const value=resolveAssembly(structuredClone(row));
      if(value&&typeof value.then==='function'){void Promise.resolve(value).catch(()=>{});return null;}
      return value&&typeof value.assemble==='function'&&typeof value.onEvent==='function'?value:null;
    }catch{return null;}
  }
  function prerequisites(row,counts,enabledCounts=counts){
    const blocked=[], warnings=[];let gates;
    try{gates=butler.status();}catch{}
    if(gates?.ok!==true)blocked.push('gate-control-unavailable');
    // Reflex decisions use their own kernel evaluator; only levels 1/2 need judgeKernel.
    const valid=counts&&[1,2,3].every(level=>Number.isInteger(counts[level])&&counts[level]>=0)
      &&(counts['2.5']===undefined||Number.isInteger(counts['2.5'])&&counts['2.5']>=0)
      &&counts[1]+counts[2]+counts[3]+(counts['2.5']??0)>0;
    const activeValid=valid && enabledCounts && [1,2,2.5,3].every(level=>{
      const enabled=level===2.5 && counts[level]===undefined ? enabledCounts[level] ?? 0 : enabledCounts[level];
      return Number.isInteger(enabled) && enabled>=0 && enabled<=(counts[level] ?? 0);
    });
    if(!activeValid)blocked.push('installation-unavailable');
    const required = [1, 2].filter(level => !activeValid || enabledCounts[level] > 0);
    const readyLevels = Array.isArray(gates?.kernelJudgeLevels) ? gates.kernelJudgeLevels
      : gates?.kernelJudgeReady === true ? [1, 2] : [];
    const missing = required.filter(level => !readyLevels.includes(level));
    if (missing.length) warnings.push('kernel-judge-unavailable');
    // Legacy status only described the pair. An unavailable pair need not mean both votes are missing.
    const knownLevels = gates?.ok === true && activeValid && Array.isArray(gates.kernelJudgeLevels)
      && readyLevels.every(level => level === 1 || level === 2) && new Set(readyLevels).size === readyLevels.length;
    const details = {warnings,...(knownLevels && missing.length ? {missingKernelJudgeLevels:missing} : {})};
    if(activeValid&&enabledCounts['2.5']>0&&gates?.reflexJudgeReady!==true)blocked.push('reflex-judge-unavailable');
    if(row.reflexGroup?.state==='pending-application')blocked.push('reflex-defaults-not-applied');
    if(row.reflexGroup?.state==='needs-review')blocked.push('reflex-configuration-needs-review');
    const ports=assembly(row);
    if(!ports)blocked.push('assembly-unavailable');
    if(row.nativeControlConflicts?.length)blocked.push('native-capability-boundary');
    return {blocked,ports,details};
  }
  function status(){
    const base=installer.status();
    return {...base,state:closed?'closed':base.state,productionReady:false,replacementActive:!!replacing,
      packages:base.packages.map(row=>{
        const entry=sessions.get(row.packId),current=entry?.digest===row.digest?entry.session.status():null;
        // Status uses the installation summary; do not rehash every package for a list view.
        const {blocked,details}=prerequisites(row,base.ok?row.counts:null,row.enabledCounts);
        if(closed)blocked.push('management-closed');
        if(row.state==='unknown')blocked.push('binding-other-host');
        if(row.state==='fault')blocked.push('stop-unconfirmed');
        // Reconcile an interrupted install response with the ZIP's checked contents.
        const baseDigest = row.baseDigest ?? row.toolOverlay?.parentDigest ?? row.digest;
        return {...row,baseDigest,state:current?.state??row.state,
          ...(current?.ok===false?{runtimeError:current.error}:{}),
          enableReady:!replacing&&!blocked.length&&(!current||['idle','stopped'].includes(current.state)),
          blockers:blocked,...details,health:'unknown',productionReady:false};
      })};
  }
  function selected(input,{stopping=false}={}){
    if(!input||typeof input!=='object'||Array.isArray(input)||
      Object.keys(input).some(k=>!['packId','digest','ack'].includes(k))||input.ack!==true||
      typeof input.packId!=='string'||!input.packId||typeof input.digest!=='string'||!/^[a-f0-9]{64}$/.test(input.digest))
      return err('confirmation','需要当前包编号、完整摘要及明确确认；请求不能指定代码、配置或授权');
    if(closed)return err('closed','扩展管理已经关闭');
    // 安装文件/登记出错时更需要停掉已知实例；只允许原持有者的精确摘要。
    const active=sessions.get(input.packId);
    if(stopping&&active?.digest===input.digest)return {ok:true,row:{packId:input.packId,digest:input.digest}};
    const base=installer.status();if(!base.ok)return base;
    const row=base.packages.find(p=>p.packId===input.packId&&p.digest===input.digest);
    return row?{ok:true,row}:err('identity','当前安装身份或摘要与确认不符');
  }
  async function enable(input){
    const picked=selected(input);if(!picked.ok)return picked;
    const row=picked.row,previous=sessions.get(row.packId);
    if(previous?.digest===row.digest){
      const current=previous.session.status();
      if(current.state==='running')return {...current,alreadyRunning:true};
      if(current.state==='starting')return previous.start;
      if(!['idle','stopped'].includes(current.state))return err('instance-busy','旧实例仍在停止或故障，不能重新启用');
    }
    const checked=installer.resolveInstalled(row);if(!checked.ok)return checked;
    // Enabling always uses counts freshly inspected from the confirmed package.
    const {blocked,ports,details}=prerequisites({...row,nativeControlConflicts:checked.nativeControlConflicts,reflexGroup:checked.reflexGroup},checked.counts,checked.enabledCounts);
    if(blocked.length)return {...err('not-ready','扩展的安装或装配条件未满足，本次未启动模块'),blockers:blocked,...details};
    try{
      const session=createInstalledExtensionSession({installer,installation:row,...ports});
      const entry={digest:row.digest,session,start:null};sessions.set(row.packId,entry);
      entry.start=session.start({ack:true});return await entry.start;
    }catch{return err('start','模块启动未完成，请核对实例状态');}
  }
  async function disable(input){
    const picked=selected(input,{stopping:true});if(!picked.ok)return picked;
    const entry=sessions.get(picked.row.packId);
    if(!entry||entry.digest!==picked.row.digest)return {ok:true,packId:picked.row.packId,state:'installed-disabled'};
    const result=await entry.session.stop();
    // Explicit disable is the recovery acknowledgement. Never revive the old failed instance.
    // Failed cleanup keeps the entry/lock; failed code imports remain blocked by the loader cache.
    if(result.ok && entry.session.status().state==='fault'){
      const previousError=entry.session.status().error;
      if(sessions.get(picked.row.packId)===entry)sessions.delete(picked.row.packId);
      return {ok:true,packId:picked.row.packId,state:'installed-disabled',productionReady:false,
        ...(previousError?{previousError}: {})};
    }
    return result.ok?entry.session.status():result;
  }
  /** 既有宿主安装事务：先停旧实例撤权，再覆盖代码；只有明确要求才启动。 */
  function replace(input){
    if(replacing)return Promise.resolve(err('replacement.busy','另一项模块代码切换尚未完成'));
    if(!input||Object.keys(input).some(k=>!['packId','digest','token','nextDigest','start','ack'].includes(k))
      ||typeof input.start!=='boolean'||typeof input.token!=='string'||!input.token
      ||typeof input.nextDigest!=='string'||!/^[a-f0-9]{64}$/.test(input.nextDigest))
      return Promise.resolve(err('replacement.input','代码切换需要当前摘要、候选凭据、目标摘要和明确的启动选项'));
    const original={packId:input.packId,digest:input.digest,ack:input.ack};
    const picked=selected(original);if(!picked.ok)return Promise.resolve(picked);
    const staged=installer.describePrepared({token:input.token,digest:input.nextDigest});
    if(!staged.ok)return Promise.resolve(staged);
    if(staged.packId!==picked.row.packId)return Promise.resolve(err('replacement.identity','不能用另一模块的候选覆盖当前模块'));
    replacing=Promise.resolve().then(async()=>{
      const stopped=await disable(original);
      if(!stopped.ok)return {...stopped,phase:'stop',codeApplied:false,liveApplied:false};
      if(closed)return {...err('closed','宿主已关闭，未切换模块代码'),phase:'stop',codeApplied:false,liveApplied:false};
      const still=selected(original);if(!still.ok)return {...still,phase:'recheck',codeApplied:false,liveApplied:false};
      const committed=installer.commit({token:input.token,digest:input.nextDigest,replaceDigest:input.digest,ack:true});
      if(!committed.ok)return {...committed,phase:'commit',codeApplied:installer.status().ok?false:null,liveApplied:false};
      sessions.delete(input.packId);
      if(!input.start)return {...committed,phase:'installed',codeApplied:true,liveApplied:false};
      const started=await enable({packId:input.packId,digest:committed.digest,ack:true});
      return {...started,digest:committed.digest,phase:started.ok?'running':'start',codeApplied:true,
        liveApplied:started.ok===true&&started.state==='running',retainedPrevious:true};
    }).catch(()=>({...err('replacement.unknown','模块切换结果待核对；保留安装事务，不自动重启或补做动作'),
      phase:'unknown',codeApplied:null,liveApplied:false})).finally(()=>{replacing=null;});
    return replacing;
  }
  function reflex(action,input){
    if(replacing)return Promise.resolve(err('replacement.busy','另一项模块代码切换尚未完成'));
    const fields={'preview-selection':['selection'],'save-preset':['name','selection'],'apply-preset':['name'],'apply-selection':['selection'],
      'import-arcs':['text'],'remove-arcs':['arcIds'],'export-arcs':['arcIds'],'export-preset':['name'],'import-preset':['name','text']};
    let acceptedFields=fields[action];
    if(typeof action==='string' && action.endsWith('preset') && input && Object.hasOwn(input,'expectedPresetRevision') && fields[action]){
      const rev=input.expectedPresetRevision;
      const creating=rev===null && ['save-preset','import-preset'].includes(action);
      if(!creating && !(typeof rev==='string' && /^[a-f0-9]{64}$/.test(rev)))
        return Promise.resolve(err('reflex.input','预设版本标记无效，请重新读取模块分组'));
      acceptedFields=[...fields[action],'expectedPresetRevision'];
    }
    if(!fields[action]||!input||typeof input!=='object'||Array.isArray(input)
      ||Object.keys(input).sort().join(',')!==['packId','digest',...acceptedFields].sort().join(',')
      ||typeof input.packId!=='string'||typeof input.digest!=='string'
      ||action.endsWith('preset')&&typeof input.name!=='string')
      return Promise.resolve(err('reflex.input','需提供该模块的当前版本及预设名称或反射弧配置'));
    if(closed)return Promise.resolve(err('closed','扩展管理已经关闭'));
    if(action==='preview-selection')return Promise.resolve(installer.previewReflex(input));
    if(['export-arcs','export-preset','import-preset'].includes(action))return Promise.resolve(installer.transferReflex(action,input));
    if(action==='save-preset')return Promise.resolve(installer.saveReflexPreset(input));
    const entry=sessions.get(input.packId), state=entry?.session.status().state;
    if(state&&!['idle','stopped','running'].includes(state))
      return Promise.resolve(err('instance-busy','模块正在启停或有故障，请先处理再应用配置'));
    replacing=Promise.resolve().then(async()=>{
      if(closed)return {...err('closed','宿主已关闭'),codeApplied:false,liveApplied:false};
      const staged=installer.stageReflex(input,action);
      if(!staged.ok)return {...staged,phase:'validate',codeApplied:false,liveApplied:false};
      if(staged.unchanged)return {...staged,phase:state==='running'?'running':'installed',codeApplied:true,liveApplied:state==='running'};
      if(state==='running'){
        const stopped=await disable({packId:input.packId,digest:input.digest,ack:true});
        if(!stopped.ok)return {...stopped,phase:'stop',codeApplied:false,liveApplied:false};
      }
      if(closed)return {...err('closed','宿主已关闭，未切换模块代码'),phase:'stop',codeApplied:false,liveApplied:false};
      const committed=installer.commitReflex(staged);
      if(!committed.ok)return {...committed,phase:'commit',codeApplied:installer.status().ok?false:null,liveApplied:false};
      sessions.delete(input.packId);
      if(state!=='running')return {...committed,phase:'installed',codeApplied:true,liveApplied:false};
      const started=await enable({packId:input.packId,digest:committed.digest,ack:true});
      return {...committed,...started,digest:committed.digest,phase:started.ok?'running':'start',codeApplied:true,
        liveApplied:started.ok===true&&started.state==='running'};
    }).catch(()=>({...err('reflex.unknown','切换结果待核对，请刷新读取实际状态'),
      phase:'unknown',codeApplied:null,liveApplied:false})).finally(()=>{replacing=null;});
    return replacing;
  }
  // One confirmed request owns the stop/recheck/write sequence for this host.
  async function installOrRemove(action,body) {
    const deadline=Date.now()+3000;
    while(replacing && !closed){await replacing;if(Date.now()>deadline && replacing)return err('replacement.busy','请等当前模块完成切换再试');}
    if(closed)return err('closed','宿主已关闭');
    async function write() {
      let stopRequested=false;
      // These two refusals occur before an intent is created; never replay an uncertain commit.
      for(let attempt=0;;attempt++){
        if(closed)return err('closed','宿主已关闭');
        const result=action==='remove' ? installer.remove(body) : installer.commit(body,
          id=>['idle','stopped'].includes(sessions.get(id)?.session.status().state??'idle'));
        if(result.error?.code==='extension.binding.other-host' && body?.ack===true && !stopRequested){
          const row=action==='remove' ? installer.status().packages.find(p=>p.identity.name===body.name && p.digest===body.digest)
            : installer.describePrepared(body);
          if(!row?.packId)return result;
          const stopped=await installer.stopOtherBinding(row.packId,action==='remove'?body.digest:body.replaceDigest);
          if(!stopped.ok)return stopped;
          stopRequested=true;continue;
        }
        if(!['extension.locked','butler.registry.locked'].includes(result.error?.code) || Date.now()>=deadline)return result;
        await new Promise(resolve=>setTimeout(resolve,Math.min(200,25*(attempt+1))));
      }
    }
    replacing=Promise.resolve().then(async()=>{
      let packId;
      if(action==='remove')packId=[...sessions.keys()].find(id=>id.split('/')[1]===body?.name);
      else if(body?.replaceDigest && sessions.size){
        const staged=installer.describePrepared(body);if(!staged.ok)return staged;packId=staged.packId;
      }
      const entry=sessions.get(packId);
      if(entry && entry.digest===(action==='remove'?body?.digest:body?.replaceDigest)){
        if(body.ack!==true)return err('confirmation','请确认停用并更新或卸载当前模块');
        if(!['idle','stopped'].includes(entry.session.status().state)){
          const stopped=await disable({packId,digest:entry.digest,ack:true});if(!stopped.ok)return stopped;
        }
      }
      const result=await write();if(result.ok)sessions.delete(result.packId);
      return result;
    }).finally(()=>{replacing=null;});
    return replacing;
  }
  function close(){
    if(!closing){closed=true;closing=(async()=>{
      await replacing;
      const results=await Promise.allSettled([...sessions.values()].map(x=>x.session.stop()));
      const out=await installer.close();
      if(!out.ok)return out;
      return results.every(r=>r.status==='fulfilled'&&r.value?.ok===true)?out:err('stop','部分模块停止未确认');
    })();}return closing;
  }
  // Only the in-process composition owner receives this method. A handle is
  // tied to one running instance, install digest, scope, and declared capability.
  function bindPracticeCapability({packId,digest,scope,capabilityId,level}={}, toParameters) {
    if (typeof packId !== 'string' || !packId || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)
      || typeof scope !== 'string' || !scope || typeof capabilityId !== 'string' || !capabilityId
      || ![1,2,3].includes(level) || typeof toParameters !== 'function') return null;
    const entry = sessions.get(packId);
    const current = () => !closed && !replacing && entry?.digest === digest
      && sessions.get(packId) === entry && entry.session.status().state === 'running';
    const enabled = () => {
      const catalog = installer.readCapabilities({packId,digest});
      return catalog.ok && catalog.capabilities.some(item =>
        item.id === capabilityId && item.level === level && item.enabled === true);
    };
    if (!current() || !enabled()) return null;
    return Object.freeze({async deliver(step, {isAuthorized,signal,workspace}={}) {
      const denied = {status:'not-executed'};
      const active = () => current() && !signal?.aborted
        && typeof isAuthorized === 'function' && isAuthorized() === true;
      const beforeDispatch = () => active() && enabled() && active();
      if (step?.scope !== scope || step?.ability !== capabilityId || step?.level !== level
        || typeof step?.id !== 'string' || !step.id || !active() || !enabled()) return denied;
      let parameters;
      try {
        const location = workspace && Object.freeze({root:workspace.root,limitBytes:workspace.limitBytes,
          usedBytes:workspace.usedBytes,revision:workspace.revision});
        parameters = await toParameters(step, {workspace:location,signal});
      }
      catch { return denied; }
      if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters) || !active()) return denied;
      const receipt = await entry.session.deliver({id:step.id,kind:'act',action:{type:'surfcore.practice.invoke',capabilityId,scope:{channel:scope},parameters}}, {isAuthorized:beforeDispatch});
      if (!active() || receipt.duplicate || (receipt.intentId && receipt.intentId !== step.id)) return {status:'unconfirmed'};
      if (receipt.status === 'delivered' && receipt.intentId !== step.id) return {status:'unconfirmed'};
      return receipt;
    }});
  }
  // Only close the exact session started by this host action. A manual restart owns its new session.
  function captureStop(packId,digest) {
    const entry = sessions.get(packId);
    if (!entry || entry.digest !== digest) return null;
    return () => sessions.get(packId) !== entry ? {ok:true} : replacing ? err('replacement.busy','模块正在切换，请稍后重试停止') : disable({packId,digest,ack:true});
  }
  return {status,replace,installOrRemove,reflex,bindPracticeCapability,captureStop,isSwitching:()=>!!replacing,
    toolInstallAvailable:packId=>!closed && !replacing && ['idle','stopped'].includes(sessions.get(packId)?.session.status().state??'idle'),
    enable:input=>replacing?Promise.resolve(err('replacement.busy','代码切换期间不能并发启动模块')):enable(input),
    disable:input=>replacing?Promise.resolve(err('replacement.busy','代码切换期间不能并发停用模块')):disable(input),close};
}
