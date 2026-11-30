import {addAbortListener} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const singleRequestRoles = new Set(['recognition', 'analysis', 'worldview-training', 'value-training', 'ideal-training', 'behavior', 'purpose']);

export function sessionModelRole(trace) {
  if (trace?.role === 'purpose' && trace.node === '制定计划' && trace.modelRole === 'coding') return 'coding';
  return trace?.role;
}

// An active conversation reads a request and returns its judgment as JSON text.
// Only the host chooses request IDs. Data here is scoped to this host's workspace.
export function conversationJudge(folder, activeSession, {onRequested, sessions} = {}) {
  if (activeSession !== undefined && typeof activeSession?.respond !== 'function') throw Error('configure active conversation responder');
  async function exchange({messages,schema,tools,signal,trace,assertModelAccess}, roleSessions) {
    signal?.throwIfAborted();
    const id = randomUUID();
    assertModelAccess?.();
    const lane = roleSessions?.begin({role:trace?.role, node:trace?.node ?? schema?.required?.[0] ?? '判断', requestId:id, messages, schema});
    const dir = join(folder,id);
    await mkdir(folder,{recursive:true});
    await mkdir(dir);
    const at = () => new Date().toISOString();
    const save = async (name,record) => {
      const target = join(dir,name);
      await writeFile(target+'.tmp',JSON.stringify(record,null,2),{flag:'wx'});
      await rename(target+'.tmp',target);
    };
    const accept = async (text, modelSelection) => {
      signal?.throwIfAborted();
      assertModelAccess?.();
      lane?.accept(text);
      await save('received.json',{at:at(),id,text,...(modelSelection && {modelSelection})});
      return {text};
    };
    const conversation = lane?.trace ?? (singleRequestRoles.has(trace?.role) ? {role:trace.role,session:id,node:trace.node} : null);
    const request = {id,at:at(),messages:lane?.messages ?? messages,schema,tools,trace,...(conversation && {conversation})};
    await save('request.json',request);
    try {
      assertModelAccess?.();
      if (onRequested) await onRequested(id);
      signal?.throwIfAborted();
      assertModelAccess?.();
      if (activeSession) {
        const cancelled = Promise.withResolvers();
        const listener = signal && addAbortListener(signal, () => cancelled.reject(signal.reason));
        let reply;
        try {
          reply = await Promise.race([activeSession.respond(structuredClone(request), {signal,assertModelAccess}), cancelled.promise]);
        } finally { listener?.[Symbol.dispose](); }
        signal?.throwIfAborted();
        assertModelAccess?.();
        if (reply?.id !== id || typeof reply.text !== 'string') throw Error('reply does not match the current conversation request');
        await save('reply.json',{id,text:reply.text});
        signal?.throwIfAborted();
        assertModelAccess?.();
        const selection = reply.modelSelection;
        const attribution = typeof selection?.provider === 'string' && typeof selection.model === 'string'
          ? {provider:selection.provider, model:selection.model} : undefined;
        return await accept(reply.text, attribution);
      }
      for (;;) {
        signal?.throwIfAborted();
        let data;
        try { data = await readFile(join(dir,'reply.json'),'utf8'); }
        catch (error) {
          if (error.code !== 'ENOENT') throw error;
          await delay(250,undefined,{signal});
          continue;
        }
        signal?.throwIfAborted();
        assertModelAccess?.();
        const reply = JSON.parse(data.replace(/^\uFEFF/,''));
        if (reply.id !== id || typeof reply.text !== 'string') throw Error('reply does not match the current conversation request');
        return await accept(reply.text);
      }
    } catch (error) {
      await save('stopped.json',{id,at:at(),error:String(error.message)});
      throw error;
    }
  }
  return {complete(request) {
    const role = request.trace?.role;
    if (!sessions || singleRequestRoles.has(role)) return exchange(request);
    return sessions.run(role,request.signal,() => exchange(request,sessions));
  }};
}
