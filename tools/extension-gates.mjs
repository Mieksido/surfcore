/** 宿主把已验证的小适配器事件接给内核；运输字段只存在于双方内容契约。 */
import { randomUUID } from 'node:crypto';
import { butlerCanonical } from '../kernel/butler/manifest.js';
import { extensionFailure as fail } from './extension-inspect.mjs';

export function createExtensionGateBinding({ butler, identity, deliver, validateInstalled, disabled=new Set(), timeoutMs=60000 }) {
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>300000)throw Error('invalid gate transport timeout');
  const packId=identity.publisher+'/'+identity.name, stamp=identity.publisher+'@'+identity.name;
  let closed=false,stopReason='closed',stopError=null;
  const flight=new Set(),pending=new Set();
  const unknown=(code,message)=>({handled:true,...fail('gate.'+code,message,
    '判断或消费结果可能已产生；先核对原请求与模块执行记录，不自动重发动作；恢复接线后旧许可不可沿用'),delivery:'unconfirmed'});
  function revoke(reason){
    let keepDuties = false;
    if (reason === 'closed') {
      // 正常停用时保留仍可核实的安装清单。核验失败也必须继续撤销旧许可。
      try { keepDuties = validateInstalled() === true; } catch { /* installation unconfirmed */ }
    }
    try{
      const result=butler.deactivate(packId, { keepDuties });
      // 既有端口是同步确认；意外异步必须闭闸，迟到结果不能重新打开接线。
      if(result&&typeof result.then==='function'){
        void Promise.resolve(result).catch(()=>{});throw Error('asynchronous deactivation');
      }
      if(result?.ok!==true)throw Error('deactivation unconfirmed');return true;
    }
    catch{stopError=unknown('revoke','接线已停用，但内核撤权未得到确认');return false;}
  }
  function stop(reason='closed'){
    if(closed)return;
    closed=true;stopReason=reason;
    // 先撤权，再结束等待；被忽略的异步回调不能重新打开接线。
    revoke(reason);
    for(const c of pending)c.abort();
  }
  function check(){
    if(closed)return fail('gate.closed','小适配器已停用','先核对原请求结果；由可信装配重新核对安装身份后接线，不能重复业务动作');
    try{if(validateInstalled()!==true){stop('binding');return stopError??fail('gate.binding','安装身份或文件已变化');}}
    catch{stop('binding');return stopError??fail('gate.binding','无法核对安装身份');}
    return {ok:true};
  }
  async function receive(event) {
    if(event?.type!=='surfcore.gate.request')return {handled:false};
    const health=check();if(!health.ok)return {handled:true,...health};
    let envelope;
    try{
      envelope=JSON.parse(butlerCanonical(event.gate));
      const expected=envelope.operation==='consume'?'ballots,correlationId,operation,request,schema':'correlationId,operation,request,schema';
      if(Object.keys(envelope).sort().join(',')!==expected || envelope.schema!=='surfcore.gate/1'
        ||!['judge','consume'].includes(envelope.operation)||typeof envelope.correlationId!=='string'
        ||!/^[a-zA-Z0-9._-]{1,96}$/.test(envelope.correlationId)||event.from?.adapter!==stamp
        ||envelope.request?.packId!==packId)throw Error('envelope');
    }catch{return {handled:true,...fail('gate.envelope','闸门消息的版本、身份或内容不符合约定')};}
    if(flight.size>=64)return {handled:true,...fail('gate.busy','本模块在途判断过多，请等待已有结果')};
    const controller=new AbortController();pending.add(controller);
    let timer,onAbort;
    const interrupted=new Promise(resolve=>{
      onAbort=()=>resolve(stopError??unknown(stopReason==='timeout'?'timeout':'closed',
        stopReason==='timeout'?'判断回包等待超时，接线已停用，送达情况未知':'接线已关闭，原回包送达情况未知'));
      controller.signal.addEventListener('abort',onAbort,{once:true});
      timer=setTimeout(()=>stop('timeout'),timeoutMs);
    });
    const work=Promise.race([interrupted,(async()=>{
      let result;
      if(disabled.has(envelope.request.capabilityId)) {
        result=fail('gate.capability-disabled','这项能力已在模块行星页禁用。','需要时可在行星页重新启用该能力。');
      } else if(envelope.operation==='judge') {
        result=await butler.submit(envelope.request);
      } else {
        result=butler.consume(envelope.request,envelope.ballots);
      }
      if(controller.signal.aborted)return unknown('closed','原判断等待已结束，不再投递迟到结果');
      const health=check();if(!health.ok)return {handled:true,...health};
      // 每次投递用新运输编号；冻结大适配器的duplicate不作为首次成功证据。
      const receipt=await deliver({id:randomUUID(),kind:'act',action:{type:'surfcore.gate.result',
        gate:{schema:'surfcore.gate/1',operation:envelope.operation,correlationId:envelope.correlationId,result}}},{signal:controller.signal});
      if(controller.signal.aborted)return unknown('closed','接线关闭后的迟到回执不作为送达成功');
      const stillInstalled=check();if(!stillInstalled.ok)return {handled:true,...stillInstalled,delivery:'unconfirmed'};
      return receipt?.status==='delivered' && !receipt.duplicate ?{handled:true,ok:true,delivery:'delivered'}
        :{...unknown('delivery','判断结果没有得到可靠送达确认'),delivery:receipt?.status==='failed'?'failed':'unconfirmed'};
    })()]).catch(()=>unknown('delivery','判断结果送达情况未知；先查询原操作，不要重做动作'));
    flight.add(work);try{return await work;}finally{
      clearTimeout(timer);controller.signal.removeEventListener('abort',onAbort);pending.delete(controller);flight.delete(work);
    }
  }
  async function close(){stop();await Promise.allSettled([...flight]);return stopError??{ok:true};}
  return { receive, close, authority:()=>butler.authority() };
}
