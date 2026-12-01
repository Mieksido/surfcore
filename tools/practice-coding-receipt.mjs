// Follow only the turn containing our exact RPC input in the dedicated session.
// Never retain host messages, tool output or assistant text as a receipt.
export async function dshTurnReceipt(controller,sessionId,id,signal) {
  let turn=null,matched=false,other=false;
  // DSH cancels a session, so only interrupt a live turn traced to this request alone.
  const interrupt = () => {
    if (turn === null || !matched || other || signal.reason?.code === 'practice.detach') return;
    void Promise.resolve().then(() => controller.cancel?.({sessionId}, AbortSignal.timeout(5000))).catch(() => {});
  };
  signal.throwIfAborted();
  signal.addEventListener('abort',interrupt,{once:true});
  try {
    const stream=controller.follow({address:{kind:'session',sessionId},maxMessages:32},signal);
    for await (const frame of stream) {
      signal.throwIfAborted();
      const records=frame.type==='snapshot'?frame.records:[frame];
      for (const row of records ?? []) {
        if (row.type!=='event') continue;
        const {type,data,surfaceOp}=row.event;
        if(type==='turn/start') {turn=data.turn;matched=false;other=false;}
        if(type==='user/message' && surfaceOp==='append' && data.source?.kind==='user') {
          if(data.source.rpcId===id) matched=true;else other=true;
        }
        if(type!=='turn/end' || data.turn!==turn) continue;
        turn=null;
        if(!matched) continue;
        if(other)return 'unknown';
        switch(data.reason?.kind) {
          case 'completed': return 'turn-ended';
          case 'blocked': return 'blocked';
          case 'aborted': case 'interrupted': case 'error': case 'max-tokens': return 'turn-stopped';
          default: return 'unknown';
        }
      }
    }
    return 'unknown';
  } finally { signal.removeEventListener('abort',interrupt); }
}
