// Host lifecycle companion. Package identity and enabled arcs come from the installer.
// The caller supplies the exact visible orbit, never a path, executable, or permission.
export function validOrbit(targets) {
  if (targets === null || targets === undefined) return true;
  return Array.isArray(targets) && targets.length <= 1024 && new Set(targets.map(t => t?.packId)).size === targets.length && targets.every(t =>
    typeof t?.packId === 'string' && t.packId.length > 0 && t.packId.length <= 256 && typeof t.digest === 'string' && Object.keys(t).every(k=>k==='packId'||k==='digest') && /^[a-f0-9]{64}$/.test(t.digest));
}
const issue = (code,message,hint) => ({code,message,hint,retryable:true});
const missing = () => issue('kernel.orbit.changed','模块版本已变化或已卸载','刷新轨道清单后重试启动');
const unavailable = () => issue('kernel.orbit.unknown','在轨清单暂时无法确认','查看扩展列表，恢复后重试启动');
export function createPowerOrbit(management) {
  let plan = [], planError = null;
  const owned = new Map();
  function begin(targets) {
    if (targets === undefined) return;
    planError = targets === null ? unavailable() : null;
    plan = (targets ?? []).map(({packId,digest}) => ({packId,digest,phase:'queued'}));
  }
  function inventory() {
    try { const out=management.status(); if(out.ok && Array.isArray(out.packages)) return out; return {error:out.error ?? unavailable()}; }
    catch { return {error:unavailable()}; }
  }
  async function start() {
    if (!plan.length) return;
    await Promise.all(plan.map(async target => {
      const base=inventory();
      const row=base.packages?.find(p=>p.packId===target.packId && p.digest===target.digest);
      target.error=null;
      if (!row) { target.phase='blocked'; target.error=base.error || missing(); return; }
      if (row.state==='running') { target.phase='done'; return; }
      target.phase='starting';
      try {
        const out=await management.enable({packId:target.packId,digest:target.digest,ack:true});
        if (!out.ok) target.error=out.error;
        else if (out.state==='running' && !out.alreadyRunning && row.state!=='starting') {
          const stopSession=management.captureStop(target.packId,target.digest);
          if (stopSession) owned.set(target.packId,stopSession);
        }
      } catch { target.error=issue('kernel.orbit.start-unknown','模块启动回执未知','先刷新模块状态'); }
      target.phase='done';
    }));
  }
  function snapshot() {
    const base=plan.length ? inventory() : {packages:[]};
    return {error:planError ?? base.error ?? null, modules:plan.map(target=>{
      const row=base.packages?.find(p=>p.packId===target.packId && p.digest===target.digest);
      const state=row?.state==='running'?'running':base.error?'unknown':!row?'blocked':['queued','starting'].includes(target.phase)?target.phase:
        row.state==='unknown'?'unknown':row.state==='fault'?'failed':target.error?'blocked':row.state;
      const error=state==='running'?null:base.error || (!row?missing():row.runtimeError || target.error);
      const arcs=(row?.reflexGroup?.selection ?? []).filter(a=>a.enabled).map(a=>({id:a.id,
        state:row.reflexGroup.state==='applied' && state==='running'?'loaded':state==='unknown'?'unknown':'waiting'}));
      return {packId:target.packId,name:row?.identity?.name ?? target.packId,state,error,warnings:row?.warnings ?? [],blockers:row?.blockers ?? [],missingKernelJudgeLevels:row?.missingKernelJudgeLevels ?? [],arcs};
    })};
  }
  async function stop() {
    let error;
    for (const [packId,stopSession] of owned) {
      const out=await stopSession();
      if (!out.ok) { error ??= out.error; continue; }
      owned.delete(packId);
    }
    if(error) return {ok:false,error};
    begin([]); return {ok:true};
  }
  return {begin,start,snapshot,stop};
}
