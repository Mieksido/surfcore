/** 内核闸门控制：登记、分流、签名与一次消费；不是管家规则，也不是运输层。 */
import { isDeepStrictEqual } from 'node:util';
import { generateKeyPairSync, sign, verify, randomUUID } from 'node:crypto';
import { butlerCanonical, butlerDigest, butlerFailure, inspectButlerManifest } from '../butler/manifest.js';
import { createButlerDuties } from '../butler/duties.js';
import { createInterceptionInbox } from '../butler/interceptions.js';
import { createButlerRegistry } from '../butler/registry.js';

import { createButlerModelSession } from '../butler/model-session.js';
import { createButlerRuleControl } from '../butler/control.js';
import { createPersonaConsentReader, askPersonaConsent, describeFinding } from './persona-consent.js';
import { createGateAudit } from './audit.js';
import { evaluateReflexPolicy } from '../reflex/policy.js';

const modelFailureDetails = new Map([
  ['rule.model.owner-note', ['管家无法读取主人的补充判据', '请检查本机管家设置和处理记录。']],
  ['rule.model.configuration', ['管家模型配置未就绪', '请负责人核对本机管家模型配置。']],
  ['rule.model.fields.unapproved', ['这项能力尚无管家模型资料授权', '请负责人核对本机管家模型的能力与字段授权。']],
  ['rule.model.uncertain', ['管家模型无法判断本次行为', '查看判断记录，由负责人核对一级规则和模型可见资料。']],
  ['rule.model.response', ['管家模型未返回有效判定', '请负责人核对模型服务和判定返回格式。']],
  ['rule.model.unavailable', ['管家模型服务暂不可用', '请检查本机模型连接、授权和可用额度。']],
  ['rule.model.incomplete', ['管家模型连接提前结束，判断结果未知', '请检查模型连接。仍需要执行时可重新发起。']],
  ['rule.model.cancelled', ['管家模型判断已取消', '仍需要执行时可重新发起。']],
  ['rule.model.timeout', ['管家模型判断超时', '请负责人检查模型服务状态。']],
  ['rule.model.busy', ['管家模型正在判断另一项行为', '当前行为仍有必要时，可在模型空闲后重新发起。']],
  ['rule.model.input.large', ['本次资料超出管家模型的输入预算', '请负责人核对一级规则引用的字段和本机模型配置。']],
]);

// 完整清单作为安装及审计证据保存。判断只从各自目录取对应能力。
function judgmentCatalog(checked) {
  const byId = new Map(checked.manifest.capabilities.map(capability => [capability.id, capability]));
  const select = ids => new Map((ids ?? []).map(id => [id, byId.get(id)]));
  return {
    digest: checked.digest,
    butler: select(checked.routes.butler),
    consciousness: select(checked.routes.kernel),
    legacyReflex: select(checked.routes.reflex),
    local: new Set(checked.routes.module),
  };
}

export function createGateControl({ getKernelState = () => ({ running: false, generation: 0 }),
  judgeRule, judgeKernel, kernelJudges, getPersonaOptions, getPersonaBinding, butlerModel, registryDir, legacyOwnerExited, now = () => Date.now(), timeoutMs = 30000, maxRequests = 1024 } = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000
    || !Number.isInteger(maxRequests) || maxRequests < 1) throw Error('invalid butler bounds');
  // Resolve once at composition. A level-specific judge can only vote on its own registered level.
  // Existing embedders supplying the combined judgeKernel port keep their original contract.
  const judges = new Map();
  for (const level of [1, 2]) {
    const port = kernelJudges === undefined ? judgeKernel : kernelJudges?.[level];
    if (typeof port === 'function') judges.set(level, port);
  }
  // Legacy trusted embedders provide the session directly from a fixed reader.
  const getBinding = getPersonaBinding ?? (() => ({source:getPersonaOptions, options:getPersonaOptions?.()}));
  const consentReaders = new Map([[1, createPersonaConsentReader(getBinding)], [2, createPersonaConsentReader(getBinding, 'levelTwoConsent')]]);
  function currentConsent(entry) {
    return !entry.consentToken || consentReaders.get(entry.consentLevel)?.()?.token === entry.consentToken;
  }
  const rules = createButlerRuleControl({ judgeRule });
  let inboxRevision = 0;
  const waitingReaders = new Set();
  function inboxChanged() {
    inboxRevision++;
    for (const wake of waitingReaders) wake();
  }
  const inbox = createInterceptionInbox({dir:registryDir,onChange:inboxChanged});
  let model = butlerModel ? createButlerModelSession({ ...butlerModel, timeoutMs, ownerNote:inbox.note }) : null;
  let activeModelConfig = model?.status().state === 'configured' ? structuredClone(butlerModel.config) : undefined;
  const currentModel = entry => entry.modelGeneration === undefined || model?.current(entry.modelGeneration);
  const session = randomUUID(), packs = new Map(), requests = new Map(), active = new Set();
  // 已核对的一级清单随安装保留。执行和签字只查活动的 packs。
  const linkedInputs = new Map();
  function linkPurpose({source,channel,request,manifestDigest}, runPurpose) {
    const pack = packs.get(source.packId);
    const capability = pack?.butler.get(request.ability) ?? pack?.consciousness.get(request.ability);
    if (!running || !capability || pack.digest !== manifestDigest || capability.gate.level !== request.level || typeof runPurpose !== 'function') return false;
    const key = butlerCanonical([source.packId,request.requestId]);
    if (requests.has(key) || linkedInputs.has(key) || linkedInputs.size >= maxRequests) return false;
    linkedInputs.set(key,{channel,account:source.accountId,ability:request.ability,digest:request.requestDigest,
      manifestDigest,revision,runPurpose});
    return true;
  }
  const dutyPacks = new Map();
  const authorities = Object.fromEntries(['butler', 'kernel'].map(role => [role, generateKeyPairSync('ed25519')]));
  let externalEpoch=0;
  const registry = registryDir ? createButlerRegistry({dir:registryDir,legacyOwnerExited,onExternalChange:rows=>{
    packs.clear();dutyPacks.clear();duties.installed(rows);externalEpoch++;revision++;cancelPending();
  }}) : null;
  const withRegistryWrite=fn=>registry?registry.withWrite(fn):fn();
  const audit=createGateAudit({dir:registryDir,guard:()=>registry?.guard()??{ok:true},observe:inbox.observe});
  let running = true, revision = 0;
  let registryFailed = false;
  const fault = (code, message, hint) => ({ ...butlerFailure(code, message, hint), decision: 'fault', allowed: false });
  const denied = (code, message, appealEligible = false, ballots = []) => ({ ...butlerFailure(code, message,
    appealEligible ? '本次未执行；鲸鱼娘可自主决定是否向主人申诉' : '本次未执行；查看拒绝原因'),
    decision: 'deny', allowed: false, appealEligible, ballots });
  const clone = value => structuredClone(value);
  const duties = createButlerDuties({ packs: dutyPacks, registry, token:() => `${session}/${revision}`,
    check:() => running ? persistenceCheck() : fault('stopped', '管家已停止', '重新加载插件'),
    preferencesSaved:inboxChanged,
    changed:() => {revision++; cancelPending();} });
  function state(withSignal = false) {
    const s = getKernelState();
    if (!s || typeof s.running !== 'boolean' || !Number.isSafeInteger(s.generation) || s.generation < 0) throw Error('invalid lifecycle');
    if(s.autonomous!==undefined&&typeof s.autonomous!=='boolean')throw Error('invalid consciousness state');
    return { running: s.running, generation: s.generation, autonomous:s.autonomous===true, ...(withSignal && {signal:s.signal}) };
  }
  function ballot(role, decision, binding) {
    const payload = { session, role, decision, binding };
    return { ...payload, signature: sign(null, Buffer.from(butlerCanonical(payload)), authorities[role].privateKey).toString('base64') };
  }
  async function ask(fn, context, signal, timeoutCode) {
    if (typeof fn !== 'function') return { decision: 'fault' };
    const deadline = new AbortController();
    const judgeSignal = AbortSignal.any([signal, deadline.signal]);
    let timer, abort;
    try {
      return await Promise.race([
        Promise.resolve().then(() => { if (judgeSignal.aborted) return { decision: 'fault' }; return fn(clone(context), { signal: judgeSignal }); })
          .then(result => {
            const out={decision:['allow','deny'].includes(result?.decision)?result.decision:'fault'};
            if(typeof result?.code==='string'&&/^[a-z][a-z0-9._-]{0,95}$/.test(result.code))out.code=result.code;
            if(Array.isArray(result?.checks)&&result.checks.length<=64&&result.checks.every(x=>typeof x==='string'&&/^[a-z][a-z0-9._-]{0,95}$/.test(x)))out.checks=[...result.checks];
            return out;
          })
          .catch(() => ({ decision: 'fault' })),
        new Promise(resolve => {
          abort = () => {
            const code = !signal.aborted && deadline.signal.aborted ? timeoutCode?.() : undefined;
            resolve(code ? { decision: 'fault', code } : { decision: 'fault' });
          };
          if (judgeSignal.aborted) abort(); else judgeSignal.addEventListener('abort', abort, { once: true });
          timer = setTimeout(() => deadline.abort(), timeoutMs);
        }),
      ]);
    } finally { clearTimeout(timer); judgeSignal.removeEventListener('abort', abort); }
  }
  function cancelPending() { for (const link of linkedInputs.values()) link.runPurpose = null; inboxChanged(); model?.rotate(); for (const c of active) c.abort(); }
  function persistenceCheck() {
    const registration = registry?.guard() ?? { ok: true };
    const result = registration.ok ? audit.check() : registration;
    if (result.ok) registryFailed = false;
    if (!result.ok && !registryFailed) { registryFailed = true; revision++; cancelPending(); }
    return result.ok ? result : { ...result, decision: 'fault', allowed: false };
  }
  function status() {
    const health = running ? persistenceCheck() : { ok: true };
    const readyLevels = [1, 2].filter(level => judges.has(level) || (running && consentReaders.get(level)()));
    return { ...health, state: !running ? 'stopped' : health.ok ? 'running' : 'fault', registeredPacks: packs.size,
    registry: registry?.status() ?? { ok: true, state: 'memory-only', declaredPacks: packs.size },
    modelSession: model?.status() ?? { state: 'unattached' },
    audit:audit.status(), pending: active.size, ruleEngineReady: rules.ready,
    ruleReady: rules.ready&&(typeof judgeRule==='function'||[...packs.values()].some(p=>[...p.butler.values()].some(c=>c.gate.policy))),
    kernelJudgeReady: readyLevels.length === 2, kernelJudgeLevels: readyLevels, reflexJudgeReady: true,
    productionReady: false, gateScheme: 'butler1-kernel2-module3',
    supportedGateSchemes: ['butler1-kernel2-module3','butler1-kernel2-reflex2.5-module3'], revision }; }
  function register(input, identity, {freshInstallation=false, disabled}={}) {
    if (!running) return fault('stopped', '管家已停止', '重新加载插件');
    const health = persistenceCheck(); if (!health.ok) return health;
    const checked = inspectButlerManifest(input, identity); if (!checked.ok) return checked;
    // 只有可信安装端重新核对的声明才能进入活动表；恢复的磁盘清单不自动激活。
    const packId = checked.manifest.identity.publisher + '/' + checked.manifest.identity.name;
    const preferences = freshInstallation ? duties.installationPreferences(packId) : undefined;
    const saved = registry?.put(checked.manifest, identity, preferences);
    if (saved && !saved.ok) { persistenceCheck(); return saved; }
    if (preferences) duties.installed(preferences);
    const prior = dutyPacks.get(packId);
    const disabledDuties = disabled instanceof Set ? new Set(checked.routes.butler.filter(id => disabled.has(id))) : null;
    const switchesChanged = prior && (prior.disabled?.size !== disabledDuties?.size ||
      (disabledDuties && [...disabledDuties].some(id => !prior.disabled?.has(id))));
    if (freshInstallation || packs.get(packId)?.digest !== checked.digest || switchesChanged) {
      const catalog = judgmentCatalog(checked);
      packs.set(packId, catalog);
      if (catalog.butler.size) {
        if (freshInstallation || prior?.digest !== checked.digest || switchesChanged) {
          dutyPacks.set(packId, { butler: catalog.butler, disabled:disabledDuties, digest: checked.digest, installId: randomUUID(), scopeEdits: new Map() });
        }
      }
      else dutyPacks.delete(packId);
      revision++;
      cancelPending();
    }
    return { ok: true, packId, digest: checked.digest, counts: clone(checked.counts), routes: clone(checked.routes) };
  }
  function revoke(packId) {
    if (!running) return fault('stopped', '管家已停止', '重新加载插件');
    const health = persistenceCheck(); if (!health.ok) return health;
    const saved = registry?.remove(packId);
    if (saved && !saved.ok) { persistenceCheck(); return saved; }
    return deactivate(packId);
  }
  function deactivate(packId, { keepDuties = false } = {}) {
    const wasActive = packs.delete(packId);
    const removedDuties = !keepDuties && dutyPacks.delete(packId);
    if (wasActive || removedDuties) { revision++; cancelPending(); }
    return { ok: true };
  }
  // 公钥只由可信装配交给小适配器；模型或请求正文不能替换信任根。
  function authority() { return { session, scheme: 'ed25519', keys: Object.fromEntries(
    Object.entries(authorities).map(([role, keys]) => [role, keys.publicKey.export({ type: 'spki', format: 'pem' })])) }; }
  function submit(input) {
    if (!running) return Promise.resolve(fault('stopped', '管家已停止', '重新加载插件'));
    const health = persistenceCheck(); if (!health.ok) return Promise.resolve(health);
    let request, fingerprint;
    try {
      request = JSON.parse(butlerCanonical(input)); fingerprint = butlerDigest(request);
      if (Object.keys(request).sort().join(',') !== 'capabilityId,expiresAt,packId,parameters,requestId,scope'
        || !['requestId', 'packId', 'capabilityId'].every(k => typeof request[k] === 'string' && request[k].length > 0 && request[k].length <= 200)
        || !Number.isSafeInteger(request.expiresAt) || request.expiresAt <= now()
        || !request.scope || typeof request.scope !== 'object' || Array.isArray(request.scope)
        || !request.parameters || typeof request.parameters !== 'object' || Array.isArray(request.parameters)) throw Error('invalid');
    } catch { return Promise.resolve(fault('request.invalid', '判断请求无效或已过期', '核对能力、请求号、范围、参数与有效期')); }
    const key = butlerCanonical([request.packId, request.requestId]);
    const old = requests.get(key);
    if (old) return old.fingerprint === fingerprint ? old.work.then(result=>{
      try{const s=state();if((result.allowed && !currentConsent(old))||revision!==old.revision||s.generation!==old.lifecycle.generation||s.running!==old.lifecycle.running||s.autonomous!==old.lifecycle.autonomous)
        return fault('lifecycle.changed','原判断对应的生命周期已变化','原结果只供历史查看；不能用于当前执行或申诉');}
      catch{return fault('lifecycle.unknown','内核状态未知','恢复内核状态后重新判断');}
      return clone(result);
    })
      : Promise.resolve(fault('request.conflict', '同一请求号对应不同内容', '查询原请求；修改内容时使用新请求号'));
    const pack = packs.get(request.packId), id = request.capabilityId;
    const linked = linkedInputs.get(key);
    if (linked && (linked.digest !== fingerprint || linked.ability !== id || linked.channel !== request.scope.channel ||
        linked.account !== request.scope.subject || linked.manifestDigest !== pack?.digest || linked.revision !== revision || !linked.runPurpose))
      return Promise.resolve(fault('request.link.mismatch','本次申请与识别时关联的请求不一致或已失效','核对账号、场合和请求内容，变更后以新编号重新申请'));
    if (pack?.local.has(id)) return Promise.resolve({ ok: true, decision: 'module', allowed: false, delegated: true });
    const butlerCapability = pack?.butler.get(id);
    const reflexCapability = pack?.legacyReflex.get(id);
    const capability = butlerCapability ?? pack?.consciousness.get(id) ?? reflexCapability;
    if (!capability) return Promise.resolve(fault('capability.unregistered', '能力未登记', '先通过能力清单盘查'));
    if (requests.size >= maxRequests) return Promise.resolve(fault('capacity', '判断记录已达本实例容量', '完成在途任务后重新加载插件；不会自动丢弃防重复记录'));
    let start;
    try { start = state(); } catch { return Promise.resolve(fault('lifecycle.unknown', '内核状态未知', '恢复内核状态后重新提交')); }
    const rev = revision, entry = { fingerprint, consumed: false, work: null, lifecycle:start, revision:rev };
    const level = capability.gate.level;
    const persona = !reflexCapability && !judges.has(level) && start.running ? consentReaders.get(level)?.() : null;
    if (persona) { entry.consentLevel = level; entry.consentToken = persona.token; }
    linkedInputs.delete(key);
    requests.set(key, entry);
    entry.work = Promise.resolve().then(async () => {
      let current;
      try { current = state(true); } catch { return fault('lifecycle.unknown', '内核状态未知', '恢复内核状态后重新提交'); }
      if (!running || rev !== revision || current.generation !== start.generation || current.running !== start.running || current.autonomous!==start.autonomous)
        return fault('lifecycle.changed', '判断开始前实例或能力清单发生变化', '刷新状态后重新发起判断');
      const controller = new AbortController();
      const signal = current.signal ? AbortSignal.any([controller.signal, current.signal]) : controller.signal;
      active.add(controller);
      const binding = { requestId: request.requestId, packId: request.packId, capabilityId: request.capabilityId,
        requestDigest: fingerprint, manifestDigest: pack.digest, generation: start.generation, revision: rev, expiresAt: request.expiresAt };
      const context = { request, capability, binding };
      const isReflex = reflexCapability !== undefined;
      const kernelVote = persona
        ? (context, options) => askPersonaConsent(persona, context, options, () => currentConsent(entry))
        : isReflex ? evaluateReflexPolicy : judges.get(capability.gate.level);
      const consentSignal = persona ? AbortSignal.any([signal, persona.signal]) : signal;
      const remaining = request.expiresAt - now();
      const expiryTimer = remaining > 0 && remaining <= timeoutMs ? setTimeout(() => controller.abort(), remaining) : null;
      function requestCurrent() {
        const current = state();
        return running && revision === rev && now() < request.expiresAt && current.running === start.running
          && current.generation === start.generation && current.autonomous === start.autonomous;
      }
      try {
        if (remaining <= 0) return fault('request.expired', '判断请求已过期', '重新发起判断');
        const supervisionStopped = !!butlerCapability && duties.stopped(request.packId, id);
        let modelStarted = false;
        async function judgeFirst(context, options) {
          const declared = await rules.judge(context, options);
          if (options.signal.aborted || !model || declared?.decision !== 'allow') return declared;
          entry.dutyVersion = duties.scopeVersion(request);
          modelStarted = true;
          const vote = await model.judge(context, { ...options, requestCurrent: () => running && revision === rev && !controller.signal.aborted && now() < request.expiresAt });
          entry.modelGeneration = vote.generation;
          entry.modelDenied = vote.decision === 'deny' && vote.code === 'rule.model.deny';
          if (entry.modelDenied) entry.detail = {explanation:vote.explanation, fixedInputBytes:vote.fixedInputBytes};
          return { ...vote, checks: vote.checks ?? declared.checks };
        }
        const vote = linked && kernelVote && !persona?.existingContextOnly ? async (ctx, options) => {
          const formed = await linked.runPurpose({等级:level},options.signal);
          options.signal.throwIfAborted();
          if (!requestCurrent() || !currentConsent(entry) || !formed) return {decision:'fault'};
          return kernelVote({...ctx,purposeOutcome:formed},options);
        } : kernelVote;
        const [rule,whale] = await Promise.all([
          butlerCapability && !supervisionStopped
            ? ask(rules.ready ? judgeFirst : undefined, context, controller.signal, () => modelStarted ? 'rule.model.timeout' : undefined) : null,
          start.running && requestCurrent() ? ask(vote, context, consentSignal) : {decision:'fault'},
        ]);
        const ballots = [];
        if (rule && rule.decision !== 'fault') ballots.push(ballot('butler', rule.decision, binding));
        const health = persistenceCheck(); if (!health.ok) return health;
        let current;
        try { current = state(); } catch { return fault('lifecycle.unknown', '内核状态未知', '恢复内核状态后重新提交'); }
        if (!currentModel(entry) || !running || revision !== rev || current.generation !== start.generation || current.running !== start.running || current.autonomous!==start.autonomous)
          return fault('lifecycle.changed', '判断期间实例或能力清单发生变化', '刷新状态后重新发起判断；旧结果不能执行');
        if (controller.signal.aborted || now() >= request.expiresAt) return fault('request.expired', '判断请求已过期', '重新发起判断');
        if (persona && !currentConsent(entry)) whale.decision = 'fault';
        if (whale.decision !== 'fault') ballots.push(ballot('kernel', whale.decision, binding));
        entry.rule = supervisionStopped ? { decision: 'skipped', code: 'rule.supervision.stopped' } : rule;
        if (isReflex) {
          entry.rule = whale;
          if (whale.decision === 'fault') return { ...fault(start.running ? 'reflex.unavailable' : 'reflex.kernel.stopped',
            start.running ? '条件反射判定资料不完整，本次未执行' : '内核未启动，已启用反射弧暂时无法判定',
            start.running ? '核对反射弧和请求资料；不会退回模块放行，也不会积压补做' : '回到内核页启动内核；恢复后不会自动补做本次动作'), reflex: clone(whale) };
          if (whale.decision === 'deny') return { ...denied('reflex.denied', '条件反射未允许本次行为', false, ballots), reflex: clone(whale) };
        }
        if (rule?.decision === 'deny') {
          const message = entry.modelDenied ? '管家模型判断本次行为不宜执行' : '管家按模块声明的约定否决本次行为';
          return { ...denied('rule.denied', message, start.autonomous && whale.decision === 'allow', ballots), rule: clone(rule) };
        }
        if (rule?.code?.startsWith('rule.model.') && rule.decision === 'fault') {
          const [message, hint] = modelFailureDetails.get(rule.code) ?? [
            '本次未取得有效管家模型判断', '请负责人查看管家模型状态和判断记录。',
          ];
          return { ...fault('rule.unavailable', message, hint), rule: clone(rule) };
        }
        if (rule?.decision === 'fault') return {...fault('rule.unavailable', '模块判断约定或本次资料不完整，未得到有效结果', '核对模块清单中的一级policy和本次scope/parameters；不会默认放行'),rule:clone(rule)};
        if (whale.decision !== 'allow') {
          const result = whale.decision === 'deny'
            ? denied('kernel.denied', '鲸鱼娘不同意本次行为', false, ballots)
            : fault('kernel.signature.missing', '未取得鲸鱼娘的有效签名',
              start.running ? '检查内核判断端口或模型状态后重新判断' : '启动内核后重新判断；管家不能单独放行');
          return entry.rule ? {...result,ballots,rule:clone(entry.rule)} : result;
        }
        if (supervisionStopped) {
          // Existing level-one adapters verify two signatures. This signature attests the saved opt-out.
          // The audit result separately records that no rule or model judged this action.
          ballots.unshift(ballot('butler', 'allow', binding));
        }
        entry.binding = binding; entry.ballots = ballots; entry.autonomous=start.autonomous;
        const butlerResult = supervisionStopped ? entry.rule : rule;
        return { ok: true, decision: 'allow', allowed: true, ballots, ...(butlerResult?{rule:clone(butlerResult)}:{}), ...(isReflex?{reflex:clone(whale)}:{}) };
      } finally { clearTimeout(expiryTimer); controller.abort(); active.delete(controller); }
    }).catch(() => fault('internal', '管家判断未完成', '检查管家状态后重试')).then(result=>{
      const saved=withRegistryWrite(()=>result.allowed && entry.binding?.revision!==revision
        ? fault('permit.invalid','判断期间登记发生变化','请按当前登记重新判断') : audit.append({at:now(),session,phase:'judged',requestDigest:fingerprint,
        packId:request.packId,capabilityId:request.capabilityId,manifestDigest:pack.digest,
        level:capability.gate.level,decision:result.decision,code:result.error?.code??'allowed',
        ...(entry.modelDenied && result.decision === 'deny' && result.error?.code === 'butler.rule.denied'
          ? {interception:'butler-model/1', dutyVersion:entry.dutyVersion} : {}),
        appealEligible:result.appealEligible===true,...(entry.rule?{rule:entry.rule}:{})}));
      if (saved.ok && [1,2].includes(level) && ['allow','deny'].includes(result.decision)) {
        entry.finding = {account:request.scope.subject, channel:request.scope.channel, manifest:pack.digest,
          ability:id, level, expiresAt:request.expiresAt, value:{等级:level, 自主意识: result.ballots?.find(b=>b.role==='kernel')?.decision ?? 'unknown',
            ...(level===1 && entry.rule && {管家:describeFinding(entry.rule)}), 结果:result.decision, 可申诉:result.appealEligible===true}};
      }
      if (saved.ok && entry.detail) inbox.attachDetail(saved.checksum,entry.detail);
      delete entry.detail;
      if(!saved.ok){persistenceCheck();return result.decision==='fault'&&result.error
        ? {...result,auditError:saved.error,allowed:false}
        : {...saved,allowed:false,decision:'fault'};}
      return result;
    });
    return entry.work.then(clone);
  }
  // Read-only projection of one audited decision for the same linked observation.
  function readFinding({request,source,channel,manifestDigest}) {
    if (!running || !persistenceCheck().ok) return null;
    const entry = requests.get(butlerCanonical([source.packId,request.requestId]));
    const f = entry?.finding;
    if (!f || entry.fingerprint !== request.requestDigest || f.manifest !== manifestDigest || f.account !== source.accountId ||
        f.channel !== channel || f.ability !== request.ability || f.level !== request.level || f.expiresAt <= now() ||
        revision !== entry.revision || !currentModel(entry) || !currentConsent(entry)) return null;
    const s = state();
    return s.running && s.generation === entry.lifecycle.generation && s.autonomous === entry.lifecycle.autonomous ? clone(f.value) : null;
  }
  /** 一次性消费在此仅验证许可；不执行模块操作，不把消费等同于执行成功。 */
  function consume(input, ballots) {
    const bad = () => fault('permit.invalid', '许可无效、过期、已消费或已失效', '查询原操作结果；不能重复使用旧签名执行');
    try {
      if (!running) return bad();
      const health = persistenceCheck(); if (!health.ok) return health;
      const key = butlerCanonical([input.packId, input.requestId]), entry = requests.get(key), s = state();
      if (!entry?.binding || entry.consumed || !currentConsent(entry) || !s.running || s.generation !== entry.binding.generation || s.autonomous!==entry.autonomous
        || revision !== entry.binding.revision || now() >= entry.binding.expiresAt || butlerDigest(input) !== entry.fingerprint
        || butlerCanonical(ballots) !== butlerCanonical(entry.ballots)) return bad();
      for (const b of ballots) {
        const { signature, ...payload } = b;
        if (!authorities[b.role] || b.decision !== 'allow' || b.session !== session
          || !verify(null, Buffer.from(butlerCanonical(payload)), authorities[b.role].publicKey, Buffer.from(signature, 'base64'))) return bad();
      }
      entry.consumed = true;
      const saved=withRegistryWrite(()=>audit.append({at:now(),session,phase:'consumed',requestDigest:entry.fingerprint,
        packId:input.packId,capabilityId:input.capabilityId,manifestDigest:entry.binding.manifestDigest,decision:'consumed'}));
      if(!saved.ok){persistenceCheck();return {...saved,allowed:false,decision:'fault'};}
      const payload = { session, role: 'kernel', kind: 'consumed', binding: entry.binding };
      return clone({ ok: true, consumed: true, receipt: { ...payload,
        signature: sign(null, Buffer.from(butlerCanonical(payload)), authorities.kernel.privateKey).toString('base64') } });
    } catch { return bad(); }
  }
  async function close() { running = false; revision++; cancelPending(); await Promise.allSettled([...requests.values()].map(r => r.work)); model?.close(); return registry?.close() ?? { ok: true }; }
  function interceptions(body, view) {
    if (!running) return fault('stopped','管家已停止','重新打开插件');
    const health = persistenceCheck();
    if (!health.ok) return health;
    if (body === undefined) return inbox.snapshot(duties.scopeVersion, view);
    return withRegistryWrite(()=>inbox.handle(body,{scopeVersion:duties.scopeVersion,promptSettings:model?.promptSettings, fitsNote:model?.fitsNote,
      stop:item => duties.command({action:'set', version:duties.version(), packId:item.packId,
        capabilityId:item.capabilityId, supervised:false}), changed:() => { revision++; cancelPending(); }}));
  }
  async function watchInterceptions(after, signal, view) {
    const cursor = () => `${session}/${inboxRevision}`;
    if (running && after === cursor() && !signal.aborted) {
      await new Promise(resolve => {
        const wake = () => {
          clearTimeout(timer);
          waitingReaders.delete(wake);
          signal.removeEventListener('abort', wake);
          resolve();
        };
        const timer = setTimeout(wake, 20000);
        waitingReaders.add(wake);
        signal.addEventListener('abort', wake, {once:true});
      });
    }
    // A quiet inbox can still have an unreadable receipt or audit file.
    const snapshot = interceptions(undefined, view);
    if (!snapshot.ok) return snapshot;
    const current = cursor();
    if (after === current) return {ok:true,unchanged:true,cursor:current};
    return {...snapshot,cursor:current,dutyVersion:duties.version()};
  }
  function replaceModel(config, persist) {
    if (!running || !butlerModel) return fault('stopped','管家模型会话未打开','重新打开插件后重试');
    const health = persistenceCheck();
    if (!health.ok) return health;
    // A repeated selection may still need its first explicit save over a legacy default.
    if (activeModelConfig && isDeepStrictEqual(activeModelConfig, config)) return persist();
    const next = createButlerModelSession({ ...butlerModel, config, timeoutMs, ownerNote:inbox.note });
    if (!(next.status().state === 'configured' || (config?.followsHost === true && next.status().state === 'awaiting-configuration'))) return fault('model.configuration','管家判断配置需要核对','检查原有判据与字段授权');
    const saved = persist();
    if (!saved.ok) { next.close(); return saved; }
    revision++;
    cancelPending();
    model?.close();
    model = next;
    activeModelConfig = structuredClone(config);
    return {ok:true};
  }
  return { status, replaceModel, interceptions, watchInterceptions, dutySnapshot:duties.snapshot, dutyCommand:body=>withRegistryWrite(()=>duties.command(body)), history:options=>audit.list(options), withRegistryWrite, registryEpoch:()=>{registry?.guard();return externalEpoch;}, register:(...args)=>withRegistryWrite(()=>register(...args)), revoke:id=>withRegistryWrite(()=>revoke(id)), deactivate, authority, submit, readFinding, linkPurpose, consume:(...args)=>withRegistryWrite(()=>consume(...args)), close };
}
