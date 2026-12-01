import {practiceIssue} from './practice-workspace.mjs';
import {writePracticeSource} from './practice-write-source.mjs';
import {prepareCodingThread,codexBoundary,serverArgs,sourceToolName} from './practice-codex-boundary.mjs';

export async function launchCodexTurn(start,executable,request,write=writePracticeSource) {
  const {cwd,prompt,assertCurrent,record,signal} = request;
  assertCurrent();signal.throwIfAborted();
  if (process.platform!=='win32') throw codexBoundary();
  const child=start(executable,serverArgs,{cwd,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
  const writes = new AbortController();
  const writeSignal = AbortSignal.any([signal,writes.signal]);
  const calls = new Set();
  let saved=false, writing=false, released=false;
  const pending=new Map(), ended=Promise.withResolvers();
  let seq=0,sessionId,turnId,earlyEnd,buffer='',stopped=false;
  const fault=()=>practiceIssue('receipt','编码会话的回执未能核对');
  let interruptTimer;
  function close(state='unknown') {
    if(stopped)return;
    stopped=true;
    writes.abort();
    clearTimeout(timer);
    clearTimeout(interruptTimer);
    signal.removeEventListener('abort',abort);
    for(const waiter of pending.values())waiter.reject(fault());
    pending.clear();
    ended.resolve(state);
    child.stdin.end();child.kill();
  }
  function abort() {
    if (stopped || interruptTimer) return;
    if (!turnId || !signal.aborted) { close(); return; }
    // An interrupt reply acknowledges the request. Only turn/completed reports the outcome.
    interruptTimer=setTimeout(()=>close(),2000);
    void rpc('turn/interrupt',{threadId:sessionId,turnId}).catch(()=>close());
  }
  const timer=setTimeout(abort,25000);
  function send(message){child.stdin.write(JSON.stringify(message)+'\n');}
  function rpc(method,params){
    if(stopped)throw fault();
    const id=++seq, waiter=Promise.withResolvers();pending.set(id,waiter);
    send({id,method,params});return waiter.promise;
  }
  function terminal(turn) {
    if(turn?.id!==turnId)return;
    close(turn.status==='completed'?(saved && !writing?'turn-ended':'blocked'):['interrupted','failed'].includes(turn.status)?'turn-stopped':'unknown');
  }
  async function handleWrite({id,params}) {
    if (!turnId || params?.turnId!==turnId || params.threadId!==sessionId || params.tool!==sourceToolName ||
        params.namespace!=null || typeof params.callId!=='string' || !params.callId || calls.has(params.callId)) {
      close('blocked'); return;
    }
    calls.add(params.callId);
    let success=false, text='另一项写入正在进行，请在其返回后重试。';
    if (!writing) {
      writing=true;
      try {
        assertCurrent(); writeSignal.throwIfAborted();
        text=await write({...request,signal:writeSignal},params.arguments);
        request.onSaved?.(text);
        success=true; saved=true;
      } catch (error) { text=error?.message || '写入未完成'; }
      finally { writing=false; }
    }
    if (!stopped) send({id,result:{success,contentItems:[{type:'inputText',text}]}});
  }
  function receive(line){
    let msg;
    try {msg=JSON.parse(line);}catch {close();return;}
    if(msg.method && msg.id!=null){
      if(msg.method==='item/tool/call') void handleWrite(msg).catch(()=>close('blocked'));
      else close('blocked');
      return;
    }
    if(msg.id!=null){
      const waiter=pending.get(msg.id);if(!waiter)return;
      pending.delete(msg.id);
      if(msg.error)waiter.reject(fault());else waiter.resolve(msg.result);
    }else if(sessionId && msg.method==='turn/completed' && msg.params?.threadId===sessionId){
      if(turnId)terminal(msg.params.turn);else earlyEnd=msg.params.turn;
    }
  }
  const lost=()=>close();
  child.once('error',lost);child.once('close',lost);child.stdin.on('error',lost);
  child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{
    for(const [idx,part] of chunk.split('\n').entries()){
      if(stopped)return;
      if(idx){receive(buffer);buffer='';}
      if(buffer.length+part.length>2*1024*1024){close();return;}
      buffer+=part;
    }
  });
  signal.addEventListener('abort',abort,{once:true});
  try {
    signal.throwIfAborted();
    await rpc('initialize',{clientInfo:{name:'surfcore',version:'1'},capabilities:{experimentalApi:true}});
    send({method:'initialized'});
    assertCurrent();
    sessionId=await prepareCodingThread(rpc,request);
    if (!sessionId) {close();return;}
    record('created',sessionId);
    assertCurrent();signal.throwIfAborted();released=true;
    const result=await rpc('turn/start',{threadId:sessionId,environments:[],approvalPolicy:'never',
      input:[{type:'text',text:prompt+'\n使用 '+sourceToolName+' 按相对路径保存源码。'}]});
    turnId=result?.turn?.id;
    if(typeof turnId!=='string' || !turnId)throw fault();
    record('submitted',sessionId);clearTimeout(timer);
    if(earlyEnd)terminal(earlyEnd);
    return {completion:ended.promise};
  } catch(error){close();throw !released && error?.code==='practice.receipt' ? codexBoundary() : error;}
}