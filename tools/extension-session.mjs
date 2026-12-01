/** 既有宿主装配的单实例启停；不加载文件、不新增运输层或公共业务调度器。 */
import { createAdapter } from '../runtime/index.js';
import { extensionFailure as fail } from './extension-inspect.mjs';
import { composeExtensionOwner } from './extension-owner.mjs';

export function createExtensionSession({installer,installation,createPack,preparePack,onEvent,timeoutMs=30000}) {
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)throw Error('invalid session timeout');
  if((typeof createPack!=='function'&&typeof preparePack!=='function')||typeof onEvent!=='function'
    ||(createPack!==undefined&&preparePack!==undefined))throw Error('trusted assembly callbacks required');
  const row=structuredClone(installation);
  const deliveryGrants = new WeakMap();
  let state='idle',issue=null,adapter=null,ownedPack=null,binding=null,opening=null,starting=null,stopping=null,closeRequested=false;
  const fault=(code,message)=>issue??(issue=fail('session.'+code,message,
    '核对模块启停和原操作结果；停止未确认时保留该扩展的安装材料和运行记录，不自动重启或重发动作'));
  const status=()=>({...(issue??{ok:true}),state,packId:row.packId,productionReady:false});
  async function bounded(work){
    let timer;try{return await Promise.race([work,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('timeout')),timeoutMs))]);}
    finally{clearTimeout(timer);}
  }
  async function finishModule(){
    closeRequested=true;state='stopping';
    try{
      // open失败也须close清理；open未结束时不并发启动新的实例。
      if(opening)await bounded(opening.then(()=>{},()=>{}));
      if(adapter){const result=await bounded(Promise.resolve().then(()=>adapter.lifecycle.stop()));
        if(result?.ok===false)throw Error('stop rejected');}
      else if(ownedPack){const result=await bounded(Promise.resolve().then(()=>ownedPack.close?.()));
        if(result?.ok===false)throw Error('constructed resource cleanup rejected');}
      state=issue?'fault':'stopped';return {ok:true};
    }catch{state='fault';return fault('stop','模块停止未得到确认');}
  }
  function stop(){
    closeRequested=true;
    if(!stopping)stopping=(async()=>{
      state='stopping';
      const result=binding?await binding.close():{ok:true};
      if(!result.ok){state='fault';return fault('stop','模块撤权或停止未得到确认');}
      state=issue?'fault':'stopped';return result;
    })();
    return stopping;
  }
  function start({ack}={}){
    if(ack!==true)return Promise.resolve(fail('session.ack','启动模块需要明确确认'));
    if(closeRequested||state==='fault')return Promise.resolve(fail('session.closed','此模块实例已停止或故障，不能原地重启'));
    if(starting)return starting;
    if(state!=='idle')return Promise.resolve(fail('session.closed','此模块实例已停止或故障，不能原地重启'));
    state='starting';
    starting=Promise.resolve().then(async()=>{
      if(closeRequested)return fail('session.closed','启动已取消');
      const linked=installer.bind({...row,stop:finishModule,deliver:(intent,context)=>{
        if(closeRequested||!adapter||!['starting','running'].includes(state)||context?.signal.aborted)
          return {status:'unconfirmed'};
        return adapter.pipes.deliver(intent);
      }});
      if(!linked.ok){state='fault';issue=linked;return linked;}binding=linked.binding;
      try{
        // 已校验安装身份后才构造包；工厂来自可信装配，不接受HTTP提交函数/身份。
        opening=Promise.resolve().then(async()=>{
        if(closeRequested)throw Error('cancelled');
        const factory=preparePack?await preparePack():createPack;
        if(closeRequested)throw Error('cancelled');
        const built=factory({deliveryGrant:intent=>deliveryGrants.get(intent),authority:binding.authority(),manifestDigest:row.manifestDigest,isActive:()=>!closeRequested && !['stopping','stopped','fault'].includes(state)});
        if(built&&typeof built.then==='function'){void Promise.resolve(built).catch(()=>{});throw Error('async factory');}
        const pack=built?.companions ? composeExtensionOwner(built) : built;
        // 工厂已交付的资源先归本实例；身份/运输校验失败也必须清理。
        ownedPack=pack;
        if(['publisher','name','version'].some(k=>pack?.identity?.[k]!==row.identity?.[k]))throw Error('identity');
        adapter=createAdapter(pack);
        if(closeRequested)throw Error('cancelled');return adapter.lifecycle.start({emit:async event=>{
          if(closeRequested)return fail('session.closed','模块已在停止，不再接收事件');
          if(event.type==='surfcore.gate.request')return binding.receive(event);
          if(state!=='running')return fail('session.starting','模块启动未完成，普通事件尚未接入');
          try{
            const result=await onEvent(event);
            if(closeRequested)return fail('session.event','事件等待期间模块已停止，处理结果待核对','先核对原事件处理结果；不要自动重发副作用');
            return result;
          }catch{return fail('session.event','事件处理未得到确认','先核对原事件处理结果；不要自动重发副作用');}
        }});});
        const result=await bounded(opening);
        if(result?.ok===false)throw Error('start rejected');
        if(closeRequested){await stop();return fail('session.closed','模块启动已取消并进入停止流程');}
        state='running';return status();
      }catch{
        fault('start','模块启动未完成；检查本扩展账号和连接配置，明确停用并确认清理后再启用');await stop();return status();
      }
    });
    return starting;
  }
  async function deliver(intent,{isAuthorized}={}){
    const unknown=()=>({status:'unconfirmed',...fail('session.delivery','模块动作结果待核对',
      '查询原操作记录；停止、超时或重复运输均不能当作未执行，不自动重发')});
    if(closeRequested||state!=='running')return {status:'failed',...fail('session.closed','模块未处于运行状态，未投递此动作')};
    let request;
    try{
      const result=await bounded(Promise.resolve().then(()=>{
        if(closeRequested||state!=='running')return null;
        request=structuredClone(intent);
        if(isAuthorized && isAuthorized()!==true)return {status:'not-executed'};
        if (isAuthorized) deliveryGrants.set(request,isAuthorized);
        return adapter.pipes.deliver(request);
      }));
      if(closeRequested||state!=='running'||result?.duplicate||!result)return unknown();
      return result;
    }catch{return unknown();}
    finally { if (request) deliveryGrants.delete(request); }
  }
  return {start,stop,status,deliver};
}
