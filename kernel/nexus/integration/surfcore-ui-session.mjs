import {surfCoreMemoryPort} from './surfcore.mjs';

export function createNexusUiSession({driver,kernel,scope,viewer,readExchanges,inventory,worldviewLibrary,readiness=()=>({modelRoute:{state:'unknown'},practice:{state:'unknown'}}),now=Date.now}) {
  const audience = {adapter:viewer.adapter, channel:scope, kind:viewer.kind};
  const port=surfCoreMemoryPort(kernel,scope,viewer);
  function codingReceipt({id,goalId,state,at,saved}) {
    const outcomes={'turn-ended':saved?'编码会话结束，产物待验收':'编码会话结束，尚无源码写入回执',blocked:'编码会话受阻','turn-stopped':'编码会话中止',quota:'目录达到容量上限','system-quota':'系统容量上限无法确认，编码结果待核对','permission-changed':'编码会话的权限或实践目录已变化，执行结果待核对',unknown:'执行结果未知'};
    if (!Object.hasOwn(outcomes,state) || !/^[a-f0-9]{64}$/.test(id) || typeof goalId!=='string' || !Number.isSafeInteger(at)) return false;
    const key='nexus_coding_'+id;
    const event={text:`目的 ${goalId} 的编码回执 · ${outcomes[state]}`,media:[],
      from:{adapter:'nexus',actor:'编码会话回执',kind:viewer.kind,channel:scope,at},to:{audiences:[audience]},tags:['nexus.coding.receipt']};
    if (!port.admit({key,event})?.ok) return false;
    const row=port.visible().find(item=>item.admissionId===key);
    if (!row) return false;
    driver.ingest(row);
    return driver.nexus.snapshot().inputs.some(input=>input.id===key);
  }
  return {driver,readExchanges,inventory,worldviewLibrary,readiness,now,codingReceipt};
}
