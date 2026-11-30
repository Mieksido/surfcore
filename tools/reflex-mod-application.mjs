/** 既有宿主的补丁运行应用：候选真正覆盖安装代码，执行仍走原四层。 */
import { reflexModFailure as fail } from './reflex-mod-contract.mjs';

export function createReflexModApplication({workspace,installer,management}) {
  let active=null;
  const rowFor=(packId,digest)=>{
    const state=installer.status();if(!state.ok)return state;
    const row=state.packages.find(p=>p.packId===packId&&p.digest===digest);
    return row?{ok:true,row}:fail('application.identity','当前模块安装摘要已变化；刷新后重新确认');
  };
  function status(){
    const state=workspace.status(),installed=management.status();
    const row=installed.ok?installed.packages?.find(p=>p.packId===state.target?.packId):null;
    const candidate=state.selection?{...state.selection}:null;
    const runtime=row?{state:row.state,enableReady:row.enableReady===true,blockers:row.blockers??[],
      ...(row.runtimeError?{error:row.runtimeError}:{})}:{state:'unknown',enableReady:false};
    let applied={ok:false,state:'unknown',enabled:null,members:null,orderKnown:false};
    if(row&&installed.ok){const verified=installer.resolveInstalled(row);
      if(!verified.ok)return {...verified,busy:!!active,workspace:state,candidate,installedSelection:applied,runtime:{state:'unknown'},codeApplied:null,liveApplied:false};
      const evidence=workspace.installedSelection(row);
      applied=evidence.ok?{...evidence,state:'verified'}:{...applied,digest:row.digest,error:evidence.error};}
    const matches=!!row&&!!candidate&&row.digest===candidate.digest;
    return {ok:state.ok&&installed.ok,busy:!!active,workspace:state,
      candidate,installedSelection:applied,runtime,
      candidateMatchesInstalled:row&&candidate?matches:null,
      hasUnappliedCandidate:row&&candidate?!matches:null,
      codeApplied:row?matches:null,liveApplied:matches&&row.state==='running',
      ...(!state.ok?{error:state.error??state.report?.error}:{}),...(installed.ok?{}:{error:installed.error})};
  }
  function apply(input){
    if(active)return Promise.resolve(fail('application.busy','补丁切换正在进行，请等待当前结果'));
    if(!input||typeof input!=='object'||Array.isArray(input)
      ||Object.keys(input).sort().join(',')!=='ack,digest,generation,installedDigest,packId,start'
      ||input.ack!==true||typeof input.start!=='boolean')
      return Promise.resolve(fail('application.confirmation','需要当前候选、已安装摘要以及明确的启动选择'));
    const candidate=workspace.resolveCandidate(input);if(!candidate.ok)return Promise.resolve(candidate);
    if(input.packId!==candidate.packId)return Promise.resolve(fail('application.identity','候选不属于所选模块'));
    const picked=rowFor(input.packId,input.installedDigest);if(!picked.ok)return Promise.resolve(picked);
    const physical=installer.resolveInstalled(picked.row);if(!physical.ok)return Promise.resolve(physical);
    const origin=workspace.checkInstallation(picked.row);if(!origin.ok)return Promise.resolve(origin);
    active=Promise.resolve().then(async()=>{
      const confirm={packId:input.packId,digest:input.installedDigest,ack:true};
      if(input.installedDigest===candidate.digest){
        if(!input.start){const result=await management.disable(confirm);
          return {...result,phase:'stop',codeApplied:true,liveApplied:false,alreadyApplied:true};}
        const result=await management.enable(confirm);
        return {...result,codeApplied:true,liveApplied:result.ok===true&&result.state==='running',alreadyApplied:true};
      }
      // 先完成候选拷贝和体检，再停止原模块；准备失败不打断正常实例。
      const prepared=await installer.prepare({source:candidate.directory});if(!prepared.ok)return prepared;
      if(prepared.digest!==candidate.digest||prepared.packId!==candidate.packId)
        return fail('application.candidate-changed','候选在准备期间发生变化；未停止原模块');
      const latest=workspace.resolveCandidate(input);if(!latest.ok)return latest;
      const current=rowFor(input.packId,input.installedDigest);if(!current.ok)return current;
      const compatible=workspace.checkInstallation(current.row);if(!compatible.ok)return compatible;
      return await management.replace({...confirm,token:prepared.token,nextDigest:prepared.digest,start:input.start});
    }).catch(()=>({...fail('application.unknown','补丁切换结果待核对；请查看安装和运行状态，不自动重发动作'),
      codeApplied:null,liveApplied:false})).finally(()=>{active=null;});
    return active;
  }
  return {status,apply};
}
