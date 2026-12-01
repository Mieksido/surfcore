import {ownerMemoryViewer} from '../kernel/memory/identity.js';
import {isDeepStrictEqual} from 'node:util';
import {createGateFlowConsent} from '../kernel/information-flows/level-two.js';
import {catalogue} from '../kernel/nexus/ring/network.js';

const text = (value,max=256) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const list = (items,valid) => Array.isArray(items) && items.length <= 512 && items.every(valid);
const keys = value => list(value,key => text(key) && !['__proto__','constructor','prototype'].includes(key));
const target = value => record(value) && text(value.packId) && digest(value.digest);

// This document belongs to the desktop owner. Nothing in a module or prompt can issue it.
export function desktopGrant(input,{current,signal,onError,readRoleSelection,readCard,readDefaultSelection,hasGateFlow}) {
  const g = structuredClone(input);
  if (g?.schema === 'surfcore.nexus-owner/2') {
    if (g.run !== true || Object.keys(g).some(k=>!['schema','run'].includes(k))) throw Error('invalid runtime permission');
    const live = () => !signal.aborted && current();
    const viewer = ownerMemoryViewer();
    return Object.freeze({
      isRuntimeCurrent:live,
      readCloudSelection(role) {
        if (!live()) return null;
        const route = (role && readRoleSelection?.(role)) || readDefaultSelection?.();
        return text(route?.provider,1024) && text(route?.model,1024) ? {...route,execution:'cloud',verified:true} : null;
      },
      resolve(kernel) {
        const card = live() && readCard?.();
        if (!card?.text) throw Object.assign(Error('缺少已注入人格卡'),{code:'nexus.card.missing'});
        // The single local persona keeps its history when the card file is renamed.
        const identity = 'local-persona', scope = viewer.channelId;
        const allowModel = row => live() && row?.scope === scope && !row.to?.sensitive;
        return {onError,readPracticeStatus:()=>live() ? {state:'unavailable',execution:'host',authorized:false,dispatchReady:false,identity,scope,capabilityIds:[]} : null,
          sessionOptions:{identity,scope,viewer,profile:{card:card.text,values:{},growth:false},capabilities:[],
            ...(hasGateFlow && Object.fromEntries([[1,'levelOneConsent'],[2,'levelTwoConsent']].map(([level,key]) =>
              [key,createGateFlowConsent({level,signal,live,hasGateFlow,memory:kernel?.memory,viewer,allowModel})]))),
            allowModel,
            allowIngressReceipt:({source,key,fingerprint,silent})=>live() && !silent && source?.kind==='module' && target(source) && text(source.accountId) && digest(key) && digest(fingerprint),
            deliver:()=>({status:'not-executed'})}};
      },
    });
  }
  if (g?.schema !== 'surfcore.nexus-owner/1' || !text(g.identity) || !text(g.scope) || !['private','group'].includes(g.kind) ||
      !list(g.allowedModels ?? [],p=>text(p?.provider) && text(p?.model)) ||
      !text(g.card,48000) || !text(g.model?.provider) || !text(g.model?.model) || !Number.isSafeInteger(g.expiresAt) ||
      (g.worldviewModelSpace !== undefined && !text(g.worldviewModelSpace)) ||
      !list(g.records ?? [],v=>text(v,1024)) || !list(g.embeddingSpaces ?? [],v=>text(v)) ||
      !list(g.inventoryRoles ?? [],v=>['behavior','purpose','practice'].includes(v))) throw Error('invalid persona grant');
  const policy = g.audience ?? {};
  if (!record(policy) || (policy.adapter !== undefined && !text(policy.adapter)) ||
      !['isOwner','ownerReadsCircles','allowAllWhenEmpty'].every(k => policy[k] === undefined || typeof policy[k] === 'boolean') ||
      ![policy.allowOnly ?? [],policy.deny ?? []].every(v=>list(v,k=>text(k,1024)))) throw Error('invalid audience');
  const tools = g.practice ?? [], media = g.media ?? [], ability = g.kernelConsent ?? [], levelOne = g.levelOneConsent ?? [];
  const levelTwo = g.levelTwoConsent ?? [];
  const validAction = r => text(r.packId) && text(r.id) && keys(r.fields) && record(r.scope) && r.scope.channel === g.scope;
  if (!list(tools,t => (t?.kind==='kernel' || target(t)) && record(t.ability) && record(t.parameters) && (t.workspaceField === undefined || keys([t.workspaceField]))) ||
      !list(media,m => text(m.basis,1024) && text(m.mediaId) && ['vision','hearing'].includes(m.kind) && record(m.selection)) ||
      !list(ability,r => text(r.id) && keys(r.fields) && (r.returnRecords === undefined || list(r.returnRecords,v=>text(v,1024))) && (r.source?.kind === 'local-ui' || r.source?.kind === 'nexus' && r.source.identity===g.identity && r.source.scope===g.scope || r.source?.kind === 'module' && target(r.source) && text(r.source.accountId))) ||
      !list(levelOne,validAction) || !list(levelTwo,validAction)) throw Error('invalid action grant');
  const ingress = g.ingressReceipts ?? [];
  if (!list(ingress, rule => rule?.source?.kind === 'module' && target(rule.source) && text(rule.source.accountId)
      && (rule.silent === undefined || typeof rule.silent === 'boolean') && digest(rule.key) && digest(rule.fingerprint))) throw Error('invalid ingress receipt grant');
  const capabilities = catalogue(tools.map(t=>t.ability));
  const live = () => !signal.aborted && Date.now() < g.expiresAt && current();
  const records = new Set(g.records ?? []);
  const profile = {card:g.card,values:g.values ?? {},growth:g.growth === true,...(g.coreValues && {coreValues:g.coreValues})};
  if (!record(profile.values) || !Object.values(profile.values).every(n=> Number.isFinite(n) && n >= 0 && n <= 1) ||
      (g.coreValues !== undefined && !(Array.isArray(g.coreValues) && g.coreValues.length<=16 && g.coreValues.every(v=>text(v,80)) && new Set(g.coreValues).size===g.coreValues.length))) throw Error('invalid persona values');
  const bindings = new Set(ingress.map(r=>r.source.packId.replace('/','@')));
  const viewer = {adapter:policy.adapter ?? (bindings.size === 1 ? [...bindings][0] : undefined),kind:g.kind,channelId:g.scope,
    isAdmin:false,isOwner:policy.isOwner === true,ownerReadsCircles:policy.ownerReadsCircles === true,
    allowAllWhenEmpty:policy.allowAllWhenEmpty === true,allowOnly:policy.allowOnly ?? [],deny:policy.deny ?? []};
  function describe(request,rule) {
    if (!live() || !rule || !record(request.parameters) || !rule.fields.every(k=>Object.hasOwn(request.parameters,k))) return null;
    const facts = Object.fromEntries(rule.fields.map(k=>[k,request.parameters[k]]));
    return JSON.stringify({能力:rule.id,本次获准参数:facts});
  }
  return Object.freeze({
    readCloudSelection(role) {
      if (!live()) return null;
      const wanted = (role && readRoleSelection?.(role)) || g.model;
      const authorized = [g.model,...(g.allowedModels ?? [])].some(p=>p.provider===wanted.provider && p.model===wanted.model);
      return authorized && live() ? {execution:'cloud',verified:true,provider:wanted.provider,model:wanted.model} : null;
    },
    resolve(_kernel,ports) {
      function handle(tool) {
        if (!live() || !tool) return null;
        if(tool.kind==='kernel') {
          const source={kind:'nexus',identity:g.identity,scope:g.scope};
          if(!ability.some(r=>r.id===tool.ability.id && isDeepStrictEqual(r.source,source))) return null;
          return ports?.bindKernelCapability?.({id:tool.ability.id,level:tool.ability.level,scope:g.scope,source,parameters:tool.parameters,effect:tool.ability.effect},live);
        }
        return ports?.bindPracticeCapability?.({packId:tool.packId,digest:tool.digest,scope:g.scope,capabilityId:tool.ability.id,level:tool.ability.level},
          (_step,{workspace}={}) => {
            if (!live() || (tool.workspaceField && !workspace?.root)) return null;
            return {...structuredClone(tool.parameters),...(tool.workspaceField && {[tool.workspaceField]:workspace.root})};
          });
      }
      return {onError,readPracticeStatus() {
        if (!live()) return null;
        return {state:'verified',execution:'host',authorized:true,dispatchReady:true,identity:g.identity,scope:g.scope,
          capabilityIds:tools.filter(t=>handle(t)).map(t=>t.ability.id)};
      },sessionOptions:{identity:g.identity,scope:g.scope,viewer,profile:structuredClone(profile),capabilities,
        allowIngressReceipt({source,key,fingerprint,channel,kind,silent=false}) {
          return live() && channel === g.scope && kind === g.kind && ingress.some(rule =>
            rule.key === key && rule.fingerprint === fingerprint && (rule.silent === true) === silent && isDeepStrictEqual(rule.source,source));
        },
        allowSilentMedia({source,basis}) {
          return live() && ingress.some(rule => rule.silent === true && 'ext_'+rule.key === basis && isDeepStrictEqual(rule.source,source));
        },
        readAbilityRecords({id,source}) {
          if (!live()) return null;
          const rule = ability.find(row=>row.id===id && isDeepStrictEqual(row.source,source));
          return rule?.returnRecords?.slice() ?? null;
        },
        allowModel:r => live() && r?.scope === g.scope && records.has(r.id),
        allowInventoryModel:r => live() && r.identity === g.identity && r.scope === g.scope && (g.inventoryRoles ?? []).includes(r.role),
        worldviewModelSpace:g.worldviewModelSpace,
        allowWorldviewEmbedding:space => live() && (g.embeddingSpaces ?? []).includes(space),
        allowSenseRecognition:r => live() && r.identity === g.identity && r.scope === g.scope && records.has(r.basis) && media.some(m=>m.basis===r.basis && m.mediaId===r.mediaId && m.kind===r.kind && isDeepStrictEqual(m.selection,r.selection)),
        ...(ability.length && {kernelAbilityConsent:{signal,describeAction:r=>describe(r,ability.find(row=>row.id===r.id && isDeepStrictEqual(row.source,r.source)))}}),
        ...(levelTwo.length && {levelTwoConsent:{signal,describeAction:r=>describe(r,levelTwo.find(row=>row.id===r.capabilityId && row.packId===r.packId && isDeepStrictEqual(row.scope,r.scope)))}}),
        ...(levelOne.length && {levelOneConsent:{signal,describeAction:r=>describe(r,levelOne.find(row=>row.id===r.capabilityId && row.packId===r.packId && isDeepStrictEqual(row.scope,r.scope)))}}),
        deliver(step,context) {
          const tool=tools.find(t=>t.ability.id===step.ability && t.ability.level===step.level);
          return handle(tool)?.deliver(step,context) ?? {status:'not-executed'};
        },
      }};
    },
  });
}
