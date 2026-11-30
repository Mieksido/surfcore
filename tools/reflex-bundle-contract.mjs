/** 随扩展提交的反射弧：只校验文件覆盖与配置，不加载作者代码。 */
import { butlerCanonical, butlerDigest, inspectButlerManifest } from '../kernel/butler/manifest.js';
import { localModelPath } from '../kernel/local-models/artifact.js';
import { scanPaths } from '../runtime/pack-rules.mjs';
import { inspectReflexFileComposition } from './reflex-mod-contract.mjs';
import { inspectReflexPanel, reflexPanelSummary } from './reflex-ui-document.mjs';

export const REFLEX_BUNDLE_FILE = 'reflex.json';
const own = (o,k) => Object.hasOwn(o,k);
const record = o => o && typeof o === 'object' && !Array.isArray(o);
const fields = (o,keys) => record(o) && Object.keys(o).length===keys.length && keys.every(k=>own(o,k));
const id = s => typeof s==='string' && /^[a-z][a-z0-9._-]{0,95}$/.test(s);
const text = (s,max=160) => typeof s==='string' && s.trim()===s && s.length>0 && s.length<=max;
const sha = s => typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const list = (a,check,max) => Array.isArray(a) && a.length<=max && a.every(check);
const unique = a => new Set(a).size===a.length;
const fail = (code,message,details={}) => ({ok:false,error:{code:'reflex.bundle.'+code,message,
  hint:'请作者检查模块反射弧包、默认配置和目标文件，修正后重新体检',retryable:false},...details});
const safeNumber = n => typeof n==='number' && Number.isFinite(n);
const reserved = /(^|[/])(kernel|runtime)([/]|$)|(^|[/])(pack|capabilities|assembly|package|reflex|reflex-config|_origin|_policy)[.]json$/i;

function parameter(p) {
  if (!record(p) || !id(p.id) || ['constructor','prototype'].includes(p.id) || !text(p.title) || !text(p.description,500)) return false;
  const common=['id','title','description','type','default'];
  if (p.type==='boolean') return fields(p,common) && typeof p.default==='boolean';
  if (p.type==='text') return fields(p,[...common,'minLength','maxLength'])
    && Number.isSafeInteger(p.minLength) && Number.isSafeInteger(p.maxLength)
    && p.minLength>=0 && p.minLength<=p.maxLength && p.maxLength<=4096 && parameterValue(p,p.default);
  if (p.type==='string-list') return fields(p,[...common,'maxItems','maxLength'])
    && Number.isSafeInteger(p.maxItems) && p.maxItems>=1 && p.maxItems<=256
    && Number.isSafeInteger(p.maxLength) && p.maxLength>=1 && p.maxLength<=512 && parameterValue(p,p.default);
  if (p.type==='number' || p.type==='integer') {
    const valid=p.type==='integer'?Number.isSafeInteger:safeNumber;
    return fields(p,[...common,'min','max','unit']) && typeof p.unit==='string' && p.unit.length<=40
      && [p.min,p.max,p.default].every(valid) && p.min<=p.default && p.default<=p.max;
  }
  return p.type==='choice' && fields(p,[...common,'choices']) && list(p.choices,s=>text(s),32)
    && unique(p.choices) && p.choices.includes(p.default);
}

function parameterValue(p,v) {
  const clean=s=>typeof s==='string'&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s);
  if(p.type==='text')return clean(v)&&v.length>=p.minLength&&v.length<=p.maxLength;
  if(p.type==='string-list')return list(v,s=>clean(s)&&s.trim()===s&&s.length>0&&s.length<=p.maxLength,p.maxItems)&&unique(v);
  if(p.type==='boolean')return typeof v==='boolean';
  if(p.type==='choice')return p.choices.includes(v);
  return (p.type==='integer'?Number.isSafeInteger(v):safeNumber(v))&&p.min<=v&&v<=p.max;
}

export function inspectReflexBundle(input,{identity,manifest,files,entry,registeredCapabilities,validateDefaults=true}) {
  try {
    const bundle=JSON.parse(butlerCanonical(input));
    if (!fields(bundle,['schema','arcs']) || bundle.schema!=='surfcore.reflex-bundle/1'
      || !list(bundle.arcs,record,32) || !unique(bundle.arcs.map(a=>a.id))) throw Error('bundle');
    for (const arc of bundle.arcs) {
      if (!fields(arc,['id','title','enabled','parameters','changes','capabilities','conflicts',...(own(arc,'ui')?['ui']:[])])
        || own(arc,'ui')&&!inspectReflexPanel(arc.ui)
        || !id(arc.id) || !text(arc.title) || typeof arc.enabled!=='boolean'
        || !list(arc.parameters,parameter,24) || !unique(arc.parameters.map(p=>p.id))
        || !list(arc.changes,record,32) || !arc.changes.length || !list(arc.capabilities,record,32)
        || !arc.capabilities.length || !list(arc.conflicts,id,31) || !unique(arc.conflicts)) throw Error('arc');
      const seen=new Set(), mentioned=new Set();
      for (const c of arc.changes) {
        if (!fields(c,['path','before','content','capabilities']) || !localModelPath(c.path)
          || !/[.](mjs|js|json)$/.test(c.path) || reserved.test(c.path) || !scanPaths([c.path]).ok
          || !list(c.before,v=>v===null||sha(v),33) || !c.before.length || !unique(c.before)
          || !(c.content===null||typeof c.content==='string'&&Buffer.byteLength(c.content)<=96*1024)
          || !list(c.capabilities,id,32) || !c.capabilities.length || !unique(c.capabilities)
          || c.path===entry && c.content===null) throw Error('change');
        const key=c.path.normalize('NFC').toLowerCase();
        if(seen.has(key))throw Error('duplicate path');
        seen.add(key);
        for(const id of c.capabilities)mentioned.add(id);
      }
      if (mentioned.size!==arc.capabilities.length || !arc.capabilities.every(c=>mentioned.has(c.id))
        || !inspectButlerManifest({...manifest,capabilities:arc.capabilities},identity).ok
        || arc.capabilities.some(c=>c.gate.level===2.5)) throw Error('declarations');
    }
    const ids=new Set(bundle.arcs.map(a=>a.id));
    if(bundle.arcs.some(a=>a.conflicts.some(id=>id===a.id||!ids.has(id)))) throw Error('conflict reference');
    const defaults=defaultReflexSelection(bundle);
    const plan=planReflexSelection(bundle,{identity,manifest,files,entry,registeredCapabilities},
      validateDefaults?defaults:defaults.map(s=>({...s,enabled:false})));
    if(plan.error?.code==='reflex.bundle.capability-reference')return plan;
    if(!plan.ok)return fail('defaults-conflict','开发者默认启用的反射弧有冲突，模块尚未导入',{issues:plan.issues});
    return {ok:true,digest:butlerDigest(bundle),bundle,issues:plan.issues,enabledCount:plan.enabled.length,
      cards:bundle.arcs.map(({id,title,enabled,parameters,changes,capabilities,ui})=>({
        id,title,enabled,parameters,files:changes.map(c=>c.path),capabilityIds:capabilities.map(c=>c.id),
        ...(ui?{ui:reflexPanelSummary(ui)}:{}),
      }))};
  }catch{return fail('invalid','反射弧包格式、参数或能力声明不符合约定；模块尚未导入');}
}

export const defaultReflexSelection = bundle => bundle.arcs.map(a=>({id:a.id,enabled:a.enabled,
  parameters:Object.fromEntries(a.parameters.map(p=>[p.id,p.default]))}));

export function planReflexSelection(bundle,{identity,manifest,files,entry,registeredCapabilities=manifest.capabilities},input) {
  const registered = new Map(registeredCapabilities.map(capability => [capability.id, capability]));
  for (const arc of bundle.arcs) {
    for (const reference of arc.capabilities) {
      const original = registered.get(reference.id);
      if (original && butlerCanonical(original) === butlerCanonical(reference)) continue;
      const reason = original ? 'declaration-changed' : 'unregistered';
      const problem = original ? '与模块登记的声明不一致' : '尚未在该模块登记';
      return fail('capability-reference',
        '反射弧 ' + arc.id + ' 引用的能力 ' + reference.id + problem,
        {arcId:arc.id, capabilityId:reference.id, reason});
    }
  }
  const arcs=new Map(bundle.arcs.map(a=>[a.id,a]));
  if(!Array.isArray(input)||input.length!==arcs.size||!unique(input.map(s=>s?.id)))
    return fail('selection','配置必须完整列出本组反射弧，每项只列一次');
  const selection=[], enabled=[];
  for(const s of input){
    const a=arcs.get(s?.id);
    if(!a || !fields(s,['id','enabled','parameters']) || typeof s.enabled!=='boolean'
      || !fields(s.parameters,a.parameters.map(p=>p.id)))return fail('selection','反射弧或参数与当前模块版本不匹配');
    const values=[];
    for(const p of a.parameters){
      const v=s.parameters[p.id];
      const valid=parameterValue(p,v);
      if(!valid)return fail('parameter','反射弧参数超出作者声明的类型或范围',{arcId:a.id,parameterId:p.id});
      values.push([p.id,structuredClone(v)]);
    }
    selection.push({id:a.id,enabled:s.enabled,parameters:Object.fromEntries(values)});
    if(s.enabled)enabled.push(a);
  }
  const context={identity,manifest,files,entry};
  const {issues,declaration}=inspectOrder(context,enabled);
  const blockers=issues.filter(blocksSelection);
  if (!blockers.length) return {ok:true,selection,issues,enabled,manifest:declaration.manifest};

  // With exactly two active arcs there is just one alternative to verify.
  if (enabled.length===2 && blockers.every(i=>i.code==='file.precondition')) {
    const [below,above]=enabled;
    const alternate=inspectOrder(context,[above,below]);
    if (!alternate.issues.some(blocksSelection)) {
      for (const issue of blockers) Object.assign(issue,{
        severity:'yellow',mods:[above.id,below.id],suggestedAbove:above.id,suggestedBelow:below.id
      });
      const result=fail('selection-conflict','选中的反射弧存在冲突，未应用',{issues});
      result.error.hint=`将 ${above.id} 移到 ${below.id} 上方，然后重新预览`;
      return result;
    }
  }
  // File-level hints alone cannot establish that the group passes in the other order.
  if (enabled.length===2) for (const issue of blockers) {
    if (issue.code!=='file.precondition') continue;
    issue.severity='red';
    delete issue.suggestedAbove;
    delete issue.suggestedBelow;
  }
  return fail('selection-conflict','选中的反射弧存在冲突，未应用',{issues});
}

const blocksSelection=issue=>issue.severity==='red'||issue.blocksBuild===true;

function inspectOrder({identity,manifest,files,entry},enabled) {
  const issues=inspectReflexFileComposition({files,pack:{entry}},enabled.map(mod=>({mod})));
  const selected=new Set(enabled.map(a=>a.id));
  for (const a of enabled) for (const other of a.conflicts) if(selected.has(other))
    issues.push({code:'authors.conflict',severity:'red',mods:[a.id,other]});
  const declaration=inspectButlerManifest(manifest,identity);
  if(!declaration.ok) issues.push({code:'manifest.invalid',severity:'red',mods:enabled.map(a=>a.id)});
  return {issues,declaration};
}
