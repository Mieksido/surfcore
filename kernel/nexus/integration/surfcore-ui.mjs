import {bindingIssue} from './binding-issue.mjs';
import {randomUUID} from 'node:crypto';
import {ringPages, ringState, mutationPaths, mutateRing} from '../app/ring-view.mjs';
import {appendExchanges} from '../app/session-archive.mjs';

export const nexusBase = '/surfcore-api/nexus';

function send(res, status, value, type='application/json') {
  res.statusCode=status;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type', type+'; charset=utf-8');
  res.end(type==='application/json' ? JSON.stringify(value) : value);
}
function issue(res,status,code,message,hint,retryable) {
  send(res,status,{ok:false,error:{code,message,hint,retryable}});
}

// api and readMutationBody are supplied by the running SurfCore host. A session
// is bound by the owner to one scope and one lifecycle generation, never by URL.
export function registerNexusUi({api,readMutationBody,getSession,getUnavailableCode,ensureBinding,getKernelIssue}) {
  if (![api,readMutationBody,getSession].every(f=>typeof f==='function')) throw Error('missing Nexus UI host binding');
  function unavailable() {
    return bindingIssue(getKernelIssue?.() || getUnavailableCode?.());
  }
  async function refreshHostBinding() {
    try { await ensureBinding?.(); } catch {}
  }
  api(nexusBase+'/status','GET',async(_req,res)=>{
    await refreshHostBinding();
    const session = getSession();
    const available = Boolean(session);
    let readiness;
    try { readiness = session?.readiness?.(); } catch {}
    const route = readiness?.modelRoute;
    const modelRoute = route?.state === 'verified' && route.execution === 'cloud'
      && typeof route.provider === 'string' && typeof route.model === 'string'
      ? {state:'verified',execution:'cloud',provider:route.provider,model:route.model} : {state:'unknown'};
    const practiceStatus = readiness?.practice;
    const declared = practiceStatus?.capabilities;
    const capabilities = Array.isArray(declared) ? declared
      .filter(capability => typeof capability?.id === 'string' && typeof capability?.label === 'string')
      .map(({id,label,level}) => ({id,label,...([1,2,3].includes(level) && {level})})) : [];
    const practice = practiceStatus?.state === 'verified' && Array.isArray(declared) && (declared.length === 0 || capabilities.length > 0)
      ? {state:'verified',capabilities} : {state:'unknown'};
    const reason = available ? null : unavailable();
    send(res,200,{ok:true,data:{available,
      binding:available ? 'bound' : (reason?.code === 'nexus.session.unbound' || reason?.code?.startsWith('nexus.grant.')) ? 'unbound' : 'unknown',
      modelRoute,practice,...(readiness?.worldview && {worldview:{state:readiness.worldview.state,
        modelSpace:readiness.worldview.modelSpace,source:readiness.worldview.source}}),reason}});
  });
  const generations = new WeakMap();
  const libraryPath='/worldview/library';
  const paths = new Set([libraryPath,...ringPages.keys(),'/state','/inventory','/indexed-rules','/settings.json',...mutationPaths]);
  for(const path of paths) {
    const readable = path===libraryPath || ringPages.has(path) || path==='/state' || path==='/inventory' || path==='/indexed-rules' || path==='/settings.json';
    const writable = path===libraryPath || mutationPaths.includes(path);
    api(nexusBase+path,readable && writable ? ['GET','POST'] : writable ? 'POST' : 'GET',async(req,res)=>{
      const page=ringPages.get(path);
      if(req.method==='GET' && page) return send(res,200,page.content,page.type);
      await refreshHostBinding();
      const expectedGeneration=req.headers['x-nexus-generation'];
      const stale=()=>issue(res,409,'nexus.session.changed','内核会话已切换','请刷新当前行为环并核对上次操作。',true);
      const session=getSession();
      if (!session) {
        if(expectedGeneration !== undefined) return stale();
        const reason = unavailable();
        if (reason) return send(res,503,{ok:false,snapshotState:'unavailable',error:reason});
        return issue(res,503,'nexus.unavailable','行为环尚未连接','返回内核页核对状态后刷新。',true);
      }
      if(!generations.has(session)) generations.set(session,randomUUID());
      const generation=generations.get(session);
      if(expectedGeneration !== undefined && expectedGeneration!==generation) return stale();
      const changed=()=>getSession()!==session;
      if (path===libraryPath) {
        if (!session.worldviewLibrary) return issue(res,503,'nexus.worldview.unavailable','世界观索引尚未接入','请刷新后重试。',true);
        const params=new URL(req.url,'http://localhost').searchParams;
        const op=req.method==='POST' ? 'build' : (params.get('view') ?? 'rules');
        if (req.method==='POST' && expectedGeneration!==generation) return stale();
        const modelSpace=params.get('modelSpace') || undefined;
        const query=params.get('q') || '', page=Number(params.get('page') || 0);
        if (!['rules','space','build'].includes(op) || (op==='build' && req.method!=='POST') ||
          (op!=='rules' && !modelSpace) || modelSpace?.length>256 || query.length>256 || !Number.isSafeInteger(page) || page<0)
          return issue(res,400,'nexus.worldview.input','索引查询参数有误','请重新选择模型。',false);
        const controller=new AbortController();
        const abort=()=>controller.abort(); res.once?.('close',abort);
        try {
          const data=await session.worldviewLibrary({op,modelSpace,query,page,signal:controller.signal});
          if(changed()) return stale();
          res.setHeader('X-Nexus-Generation',generation);
          return send(res,200,{ok:true,data});
        } catch (error) {
          if(changed()) return stale();
          return issue(res,409,'nexus.worldview.read',error.message,'刷新模型与索引状态后重试。',true);
        } finally {res.off?.('close',abort);}
      }
      if(req.method==='POST') {
        let body;
        try { body=await readMutationBody(req,4096); }
        catch(error) {
          if(error.message==='bad-json'||error.message==='body-too-large') return issue(res,error.message==='bad-json'?400:413,'nexus.body','请求内容格式或长度不符','请核对输入。',false);
          throw error;
        }
        await refreshHostBinding();
        if(changed() || expectedGeneration!==generation) return stale();
        try {await mutateRing(path,body,session);}
        catch(error) {
          if(error.code?.startsWith('memory.admission.')) return issue(res,error.code.endsWith('.conflict')?409:503,error.code,error.message,error.hint,error.retryable);
          if(!error.code && /^(invalid |configure |unknown action)/.test(error.message)) return issue(res,400,'nexus.input','输入或条目状态不符','请刷新并核对输入。',false);
          throw error;
        }
        await refreshHostBinding();
        if(changed()) return stale();
      }
      res.setHeader('X-Nexus-Generation',generation);
      if (path === '/inventory') return send(res,200,session.inventory?.() ?? {personal:{state:'unknown'},environment:{state:'unknown'}});
      const driver=session.driver;
      if (path === '/indexed-rules') return send(res,200,driver.indexedRules?.() ?? {state:'unavailable',items:[]});
      if(req.method==='GET' && path==='/settings.json') {
        const {valuePolicy,review}=driver.nexus.snapshot();
        return send(res,200,{...driver.settings(),valuePolicy:valuePolicy.settings,memoryReview:review.settings});
      }
      const state=ringState(driver);
      const params=new URL(req.url,'http://localhost').searchParams;
      if(req.method==='GET'){
        state.affect=driver.personalAffect?.();
        if(params.get('detail')==='worldview')state.indexedRules=driver.indexedRules?.() ?? {state:'unavailable',items:[]};
      }
      if(req.method==='GET' && params.get('history')==='1') {
        if(!session.readExchanges) return issue(res,503,'nexus.history.unavailable','当前会话原文尚未接入','收起高级视图查看节点记录。',false);
        const history=await session.readExchanges();
        await refreshHostBinding();
        if(changed()) return stale();
        appendExchanges(state.nodes,history);
      }
      send(res,200,state);
    });
  }
}
