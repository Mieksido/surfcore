import {isOwnerMemoryViewer} from '../../memory/identity.js';
import {createRecordAbilities} from './record-abilities.mjs';
import {inventoryContext} from './inventory.mjs';
import {bindingError} from './binding-issue.mjs';
import {createHash} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createNodeIndex} from './node-index.mjs';
import {openPersonaProjections} from '../../memory/persona-projections.js';
import {projectionsThroughNow, queueProjection} from '../../memory/projection-writer.mjs';
import {openAnalysisIndex} from '../../memory/analysis-index.js';
import {openRoleSessions} from '../app/role-sessions.mjs';
import {journal} from '../app/journal.js';
import {conversationJudge, sessionModelRole} from '../app/conversation-judge.mjs';
import {readExchanges} from '../app/session-archive.mjs';
import {createSurfCoreNexus} from './surfcore.mjs';
import {createNexusUiSession} from './surfcore-ui-session.mjs';
import {registerNexusUi} from './surfcore-ui.mjs';
import {verifiedPracticeCapabilities,createAuthorizedPracticeDelivery,hasCapability,withPracticeContext} from './practice-authorization.mjs';

const routeError = () => Object.assign(Error('宿主无法确认当前模型是已授权的云端模型。'), {code:'nexus.model.route.unknown'});

// The host owns the clock, viewer identity and the scope's approved delivery port.
export function createNexusOwner(dataDir, {experimentFileResponder = false, embedding, inventory, sense, practiceWorkspace, reconcileCoding} = {}) {
  let current = null;
  const getSession = () => current?.isHostCurrent() ? current.session : null;
  function stop() {
    const old = current;
    current = null;
    if (!old) return;
    try { old.driver.stop(); }
    finally { try { old.shared.close(); old.index.close(); old.analysis.close(); old.sessions.close(); } finally { old.store.close(); } }
  }
  function start(kernel, {scope, viewer, identity, profile, personaCardInjected = false, capabilities, deliver, allowModel, now, reviewEveryMs, recallPolicy, activeSession, verifyPhaseEvidence, judgmentPolicy, planningPolicy, sessionRotation, allowWorldviewEmbedding, allowSenseRecognition, allowSilentMedia, allowInventoryModel, readAbilityRecords, readPracticeStatus, onError, isHostCurrent = () => true}) {
    if (current) throw Error('stop the current Nexus session before switching');
    if (typeof identity !== 'string' || !identity.trim() || typeof profile?.card !== 'string' || !profile.card.trim()) {
      throw bindingError('nexus.persona.unavailable');
    }
    if (typeof scope !== 'string' || !scope.trim() || (!isOwnerMemoryViewer(viewer) && !['private','group'].includes(viewer?.kind))) {
      throw bindingError('nexus.memory.scope.unknown');
    }
    if (typeof allowModel !== 'function') throw bindingError('nexus.memory.permission.unknown');
    if (!experimentFileResponder && typeof activeSession?.respond !== 'function') {
      throw Object.assign(Error('尚未绑定当前人格获准使用的云端会话'), {code:'nexus.session.unbound'});
    }
    if (verifyPhaseEvidence !== undefined && typeof verifyPhaseEvidence !== 'function') throw Error('invalid phase evidence verifier');
    if (readPracticeStatus !== undefined && typeof readPracticeStatus !== 'function') throw Error('invalid practice status reader');
    const readCurrentPractice = () => {
      if (!isHostCurrent()) return null;
      const status = readPracticeStatus?.();
      return isHostCurrent() ? status : null;
    };
    const readAuthorizedCapabilities = () => verifiedPracticeCapabilities({readPracticeStatus:readCurrentPractice,identity,scope,capabilities});
    async function deliverWhileCurrent(step, context) {
      let workspace;
      try { workspace = practiceWorkspace ? await practiceWorkspace() : undefined; }
      catch (error) { return {status:'not-executed',detail:error.message}; }
      const isAuthorized = () => isHostCurrent() && !context.signal?.aborted && context.isAuthorized?.() === true &&
        (!practiceWorkspace || Boolean(workspace?.root && workspace.isCurrent?.() === true));
      if (!isAuthorized()) return {status:'not-executed'};
      const receipt = await deliver(step, {...context, isAuthorized, ...(workspace && {workspace}),
        observe:observation => isAuthorized() && context.observe?.(observation),
      });
      return isAuthorized() ? receipt : {status:'unknown',detail:'实践目录或授权已变更，请核对原动作回执'};
    }
    const authorizedDeliver = createAuthorizedPracticeDelivery({deliver:deliverWhileCurrent,readPracticeStatus:readCurrentPractice,identity,scope,capabilities});
    const key = createHash('sha256').update(JSON.stringify(['room/v2', identity, viewer.adapter ?? null, scope, viewer.kind])).digest('hex');
    const folder = join(dataDir, key);
    mkdirSync(folder, {recursive:true});
    const store = journal(join(folder, 'ring.sqlite'), scope);
    let index, analysis, sessions, shared, driver, latestNodeInventory;
    try {
      function readWorldviewRoute() {
        if (!isHostCurrent()) return {state:'unavailable'};
        const config = kernel.memory.vectorConfig?.();
        if (!config?.enabled || !config.modelSpace) return {state:'unconfigured',source:'memory'};
        const {modelSpace} = config;
        const selection = {modelSpace,source:'memory'};
        if (!embedding || embedding.has?.(modelSpace) === false) return {...selection,state:'unavailable'};
        if (embedding.isLocal(modelSpace)) return {...selection,state:'local'};
        return {...selection,state:allowWorldviewEmbedding?.(modelSpace) === true ? 'remote-authorized' : 'permission'};
      }
      function rawModelSpace() {
        if (!isHostCurrent()) return null;
        const config = kernel.memory.vectorConfig?.();
        if (!config?.enabled || !config.modelSpace || !embedding || embedding.has?.(config.modelSpace) === false) return null;
        if (embedding.isLocal(config.modelSpace) || allowWorldviewEmbedding?.(config.modelSpace) === true) return config.modelSpace;
        return null;
      }
      const rawRecallEmbedding = {space:rawModelSpace, embed:(texts, options) => embedding.embed(texts, options)};
      const personaDir=join(dataDir,'personas',createHash('sha256').update(identity).digest('hex'));
      mkdirSync(personaDir,{recursive:true});
      let nodeIssue;
      const reportNodeIssue = error => {
        nodeIssue={code:'nexus.memory.node-index',message:error.message,hint:'核对存储和当前向量模型后刷新。',retryable:true};
        onError?.(error);
      };
      index=createNodeIndex({kernel,context:{origin:key,persona:identity,scope,viewer},
        current:()=>isHostCurrent() && current?.driver===driver && Boolean(driver),scopeAccess:()=>driver.nodeAccess(),
        mayEncodeInventory:space => embedding.isLocal(space) || allowInventoryModel?.({identity,scope,role:'behavior'}) === true,
        route:rawModelSpace,embed:(texts,options)=>embedding.embed(texts,options),onIssue:reportNodeIssue});
      const analyses=openPersonaProjections(personaDir,{origin:key,spaceFor:rawModelSpace,embed:(texts,options)=>embedding.embed(texts,options)});
      shared={close:analyses.close,evidence:id=>id.startsWith('derived/v1/worldview/') ? index.evidence(id) : analyses.evidence(id),
        recall:(lane,query)=>lane==='worldview' ? index.sharedRecall(query) : analyses.recall(lane,query)};
      analysis = openAnalysisIndex(join(folder,'memory-analysis.sqlite'));
      const pendingMemory = new Map();
      let projectionIssue;
      const inFlight = new Map();
      function projectMemory(thought) {
        if (!thought?.basis) return Promise.resolve();
        if (inFlight.has(thought.basis)) return inFlight.get(thought.basis);
        const task = queueProjection({kind:'surfcore.projection', folder, personaDir, origin:key, thought}).then(() => {
          pendingMemory.delete(thought.basis);
          if (!pendingMemory.size) projectionIssue = undefined;
        }, error => {
          pendingMemory.set(thought.basis,thought);
          projectionIssue = {code:'nexus.memory.projection',message:'分析索引等待重试',hint:'请核对存档目录的可用空间。',retryable:true};
          throw error;
        }).finally(() => inFlight.delete(thought.basis));
        inFlight.set(thought.basis, task);
        return task;
      }
      // The committed ledger contains the sources of each projection. Replaying storage never runs a plan.
      for (const thought of store.restore?.thoughts ?? []) void projectMemory(thought).catch(onError ?? (() => {}));
      const conversation = join(folder, 'conversation');
      const readModelRoute = role => {
        try {
          const route = isHostCurrent() ? activeSession?.status?.(role) : null;
          if (isHostCurrent() && route?.state === 'verified' && route.execution === 'cloud'
            && typeof route.provider === 'string' && route.provider.trim()
            && typeof route.model === 'string' && route.model.trim()) {
            return {state:'verified',execution:'cloud',provider:route.provider,model:route.model};
          }
        } catch {}
        return {state:'unknown'};
      };
      const guardedSession = activeSession && {
        async respond(request, context) {
          const route = readModelRoute(sessionModelRole(request.trace));
          if (route.state !== 'verified') throw routeError();
          const reply = await activeSession.respond(request, context);
          context.signal?.throwIfAborted();
          const currentRoute = readModelRoute(sessionModelRole(request.trace));
          if (currentRoute.provider !== route.provider || currentRoute.model !== route.model) throw routeError();
          if (reply?.modelSelection && (reply.modelSelection.provider !== route.provider || reply.modelSelection.model !== route.model)) {
            throw Object.assign(Error('宿主回执的服务商或模型与请求时的云路由不符。'), {code:'nexus.model.attribution.unknown'});
          }
          return reply;
        },
      };
      sessions = openRoleSessions(join(folder,'role-sessions.sqlite'),sessionRotation);
      const conversationPort = conversationJudge(conversation,guardedSession,{sessions});
      const currentPersona = Object.freeze({identity,card:profile.card});
      const readInventory = () => {
        if (!isHostCurrent()) return;
        let result;
        try { result = inventory?.(currentPersona); } catch { return; }
        if (!result?.personal || !isHostCurrent()) return;
        return {...result,personal:{...result.personal,affect:driver.personalAffect()}};
      };
      let lastInventoryPoll = 0;
      const refreshInventory = () => {
        lastInventoryPoll = Date.now();
        const value = readInventory();
        const snapshot = value && {personal:{abilities:value.personal.abilities,reflex:value.personal.reflex},environment:value.environment};
        if (JSON.stringify(snapshot) !== JSON.stringify(latestNodeInventory)) {
          latestNodeInventory = snapshot;
          index.committed({...driver.nexus.snapshot(),inventory:snapshot});
        }
        return value;
      };
      const judge = {complete(request) {
        const role = request.trace?.role;
        const context = inventoryContext({inventory:readInventory,allow:allowInventoryModel,current:isHostCurrent,identity,scope,role});
        const messages = role === 'recognition'
          ? request.messages.map((message,i) => personaCardInjected && i===1
            ? {...message,content:JSON.stringify({...JSON.parse(message.content),人格卡:profile.card})} : message)
          : withPracticeContext(request.messages,readPracticeRoute(),context?.value);
        const assertModelAccess = () => { request.assertModelAccess?.(); context?.assertCurrent(); };
        return conversationPort.complete({...request,messages,assertModelAccess});
      }};
      driver = createSurfCoreNexus(kernel, {scope, viewer, profile, capabilities, rawRecallEmbedding, memoryThroughNow:() => projectionsThroughNow(personaDir), deliver:authorizedDeliver, worldview:index, analysis, shared, projectMemory, onIndexIssue:onError, recognitionJudge:judge, practiceJudge:judge, codingRequests:Boolean(practiceWorkspace),
        recognizeMedia:sense && ((event,medium,signal,assertAccess) => sense({basis:event.id,scope,identity,medium,signal,assertAccess,
          authorize:req => isHostCurrent() && allowSenseRecognition?.(req) === true})),
        canResumePractice:(ability,level) => hasCapability(readCurrentPractice,identity,scope,capabilities,ability,level),
        allowModel:record => isHostCurrent() && allowModel(record), now, reviewEveryMs, recallPolicy,
        verifyPhaseEvidence, judgmentPolicy, planningPolicy, restore:store.restore, save(snapshot) { store.save(snapshot); index.committed({...snapshot,...(latestNodeInventory && {inventory:latestNodeInventory})}); }, purposeJudge:{...judge, card:profile.card}, executionPlanner:judge});
      function worldviewLibrary() {
        throw Error('行为环记忆节点已共用向量记忆库。请打开行为环的世界观节点查看条目和星图。');
      }
      function readPracticeRoute() {
        const ready = readAuthorizedCapabilities();
        return ready ? {state:'verified',capabilities:ready.map(({id,title,description,level}) => ({
          id,level,label:typeof title === 'string' && title.trim() ? title : typeof description === 'string' && description.trim() ? description : id,
        }))} : {state:'unknown'};
      }
      const binding = createNexusUiSession({driver, kernel, scope, viewer, now, readExchanges:() => readExchanges(conversation),
        inventory:refreshInventory, worldviewLibrary,
        readiness:() => ({memoryIndex:nodeIssue ?? projectionIssue ?? {state:inFlight.size ? 'writing' : 'ready'},modelRoute:readModelRoute(),worldview:readWorldviewRoute(),practice:readPracticeRoute()})});
      const readAbility = createRecordAbilities({memory:kernel.memory,scope,identity,viewer,sense,readAbilityRecords,allowSenseRecognition,allowSilentMedia,
        current:() => getSession() === session});
      const session = {...binding, readAbility, roleSessions:() => sessions.describe(), codingReceipt(receipt) {
        if (getSession() !== session || !driver.codingPlans().some(plan=>plan.goalId===receipt.goalId)) return false;
        return binding.codingReceipt(receipt);
      }, codingPlans:() => getSession() === session ? driver.codingPlans().map(plan => ({...plan, owner:key})) : []};
      driver.start();
      current = {session, driver, store, index, analysis, shared, sessions, isHostCurrent};
      refreshInventory();
      index.committed({...driver.nexus.snapshot(),...(latestNodeInventory && {inventory:latestNodeInventory})});
      // Capture this generation: old host subscriptions cannot submit to its successor.
      return {
        ingest(record) { if (getSession() === session) driver.ingest(record); },
        ingestRecognized(record,flow) { if (getSession() === session) return driver.ingestRecognized(record,flow); },
        observe(stepId, observation) {
          return getSession() === session && driver.observePractice(stepId, observation);
        },
        heartbeat() {
          if (getSession() !== session) return;
          if (Date.now() - lastInventoryPoll >= 15000) refreshInventory();
          Promise.resolve().then(()=>index.flush()).then(()=>{nodeIssue=undefined;},reportNodeIssue);
          const pending = pendingMemory.values().next().value;
          if (pending) void projectMemory(pending).catch(onError ?? (() => {}));
          try { reconcileCoding?.(); }
          catch (error) { onError?.(error); }
          return driver.heartbeat();
        },
        stop() { if (current?.session === session) stop(); },
      };
    } catch (error) { shared?.close(); index?.close(); analysis?.close(); sessions?.close(); store.close(); throw error; }
  }
  return {start, stop, getSession, register:ports => registerNexusUi({...ports, getSession})};
}
