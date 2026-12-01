import {surfCoreRecallPort} from '../nexus/integration/surfcore.mjs';
import {hostObservation} from '../nexus/ring/model-sources.js';
import {sourceStamp} from '../memory/persona-projections.js';
import {similarity} from '../memory/vector/store.js';
import {expiredTag} from '../memory/vector/node-tags.js';
import {redactText} from '../memory/redact.js';

// Keep the module's business fields and use the existing memory redaction policy
// for model-facing text. The signed request digest still covers all original values.
const credentialKey = /^(?:password|passwd|pwd|credential(?:s)?|(?:client|app)?secret|(?:access|refresh|id|auth|api|bot|session)?token|apikey|(?:proxy)?authorization|(?:set)?cookie|privatekey|密码|密钥|口令)$/i;
function modelView(value) {
  if (typeof value === 'string') {
    const text = value.replace(/(\b[a-z][\w+.-]*:\/\/)[^\s/]+@/gi,'$1[已隐藏]@')
      .replace(/([?&](?:access_token|api_key|signature|password|token)=)[^&\s]+/gi,'$1[已隐藏]');
    return redactText(text,{keepUrls:true}).text;
  }
  if (Array.isArray(value)) return value.map(modelView);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,
    credentialKey.test(key.replace(/[-_]/g,'')) ? '[已隐藏]' : modelView(item)]));
}

function findReferences({memory,viewer,allowModel},request) {
  const {scope,parameters,packId} = request;
  const channel = scope.channel || parameters.channel;
  const query = [parameters.text,parameters.content,parameters.message,parameters.context,parameters.summary]
    .filter(value => typeof value === 'string').join(' ');
  if (!query.trim() || !channel || (scope.channel && parameters.channel && scope.channel !== parameters.channel) || memory?.mode !== 'vector') return [];
  const adapter = packId.replace('/','@');
  const eligible = row => row.from?.adapter === adapter && row.from.channel === channel && !row.to?.sensitive &&
    !row.tags?.includes(expiredTag) && allowModel(hostObservation(row,row.admissionId ?? row.id,viewer.channelId)) === true;
  const reader = surfCoreRecallPort(memory,viewer.channelId,viewer);
  const ordinary = reader.recall({text:query,max:3,eligible,minSimilarity:0.01}).map(({record})=>({record,kind:'相关记忆'}));
  // Purpose rows are derived entries. Their normal reader rechecks the active persona and its source evidence.
  const visibleGoal = memory.nodeStore?.reader();
  const goals = visibleGoal ? memory.vector().filter(row => row.nodeMemory?.goalId && row.tags?.includes('目的') &&
    !row.nodeMemory.expired && eligible(row) && visibleGoal(row)).map(record=>({record,kind:'已有目的',score:similarity(query,record.text)}))
    .filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score).slice(0,2) : [];
  return [...ordinary,...goals].map(({record,kind})=>({kind,id:record.admissionId ?? record.id,stamp:sourceStamp(record),text:redactText(record.text).text.slice(0,600)}));
}

export function createGateFlowConsent({level,signal,live,hasGateFlow,memory,viewer,allowModel}) {
  const available = () => live() && hasGateFlow(level) === true;
  return {signal,available,existingContextOnly:true,
    describeAction(request,{capability}) {
      if (!available() || capability?.gate?.level !== level) return null;
      const references = () => findReferences({memory,viewer,allowModel},request);
      const refs = references();
      const audience = modelView(request.scope), content = modelView(request.parameters);
      const descriptionsChanged = JSON.stringify(audience) !== JSON.stringify(request.scope) || JSON.stringify(content) !== JSON.stringify(request.parameters);
      const text = JSON.stringify({等级:level,来源:request.packId,动作:capability.title,能力:request.capabilityId,
        场合与对象:audience,本次内容:content,
        ...(descriptionsChanged && {脱敏说明:'部分值已隐藏。如果隐藏的值影响你对本次动作、对象或内容的判断，请回答 unknown。'}),...(refs.length && {参考:refs.map(({kind,text})=>({类别:kind,正文:text}))})});
      return {text,current() {
        if (!available()) return false;
        if (!refs.length) return true;
        const latest = references();
        return refs.every(prior=>latest.some(now=>now.kind===prior.kind && now.id===prior.id && now.stamp===prior.stamp));
      }};
    },
  };
}
