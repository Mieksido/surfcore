/** 宿主补丁内容公约：只盘查数据，不执行作者代码、不修改运输层。 */
import { createHash } from 'node:crypto';
import { butlerCanonical, inspectButlerManifest } from '../kernel/butler/manifest.js';
import { localModelPath } from '../kernel/local-models/artifact.js';
import { scanPaths } from '../runtime/pack-rules.mjs';

export const reflexModFailure = (code, message, hint = '保留原模块和补丁；核对版本、清单、文件摘要与冲突报告后重试') =>
  ({ ok: false, error: { code: 'reflex.mod.' + code, message, hint, retryable: false } });
export const reflexHash = value => createHash('sha256').update(value).digest('hex');
const keys = (v, names) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join(',') === [...names].sort().join(',');
const id = v => typeof v === 'string' && /^[a-z][a-z0-9._-]{0,95}$/.test(v);
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const title = v => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 160;
const uniqueIds = v => Array.isArray(v) && v.length <= 32 && v.every(id) && new Set(v).size === v.length;

export function inspectReflexMod(input) {
  try {
    const mod = JSON.parse(butlerCanonical(input));
    if (!keys(mod, ['schema','id','version','title','target','changes','capabilities','conflicts']) || mod.schema !== 'surfcore.reflex-mod/1'
      || !id(mod.id) || !title(mod.version) || !title(mod.title) || !keys(mod.target, ['packId','version','digest','manifestDigest'])
      || !title(mod.target.packId) || !title(mod.target.version) || !digest(mod.target.digest) || !digest(mod.target.manifestDigest)
      || !Array.isArray(mod.changes) || !mod.changes.length || mod.changes.length > 64
      || !Array.isArray(mod.capabilities) || !mod.capabilities.length || mod.capabilities.length > 32
      || !Array.isArray(mod.conflicts) || mod.conflicts.length > 32 || mod.conflicts.some(g => !uniqueIds(g) || !g.length || g.includes(mod.id))) throw Error('shape');
    const seen = new Set(), mentioned = new Set();
    for (const change of mod.changes) {
      if (!keys(change, ['path','before','content','capabilities']) || !localModelPath(change.path) || !/\.(mjs|js|json)$/.test(change.path)
        || /(^|\/)(kernel|runtime)(\/|$)|(^|\/)(pack|capabilities|assembly|package|_origin|_policy)\.json$/i.test(change.path)
        || !scanPaths([change.path]).ok || seen.has(change.path.normalize('NFC').toLowerCase())
        || !Array.isArray(change.before) || !change.before.length || change.before.length > 33
        || change.before.some(d => d !== null && !digest(d)) || new Set(change.before).size !== change.before.length
        || change.content !== null && (typeof change.content !== 'string' || Buffer.byteLength(change.content) > 96 * 1024)
        || !uniqueIds(change.capabilities) || !change.capabilities.length) throw Error('change');
      seen.add(change.path.normalize('NFC').toLowerCase());
      for (const c of change.capabilities) mentioned.add(c);
    }
    const caps = new Set(mod.capabilities.map(c => c?.id));
    if (caps.size !== mod.capabilities.length || caps.size !== mentioned.size || [...mentioned].some(c => !caps.has(c))) throw Error('coverage');
    const synthetic = { publisher:'reflex', name:'check', version:'1' };
    const checked = inspectButlerManifest({schema:'surfcore.capabilities/3',gateScheme:'butler1-kernel2-reflex2.5-module3',
      identity:synthetic,capabilities:mod.capabilities},synthetic);
    // A schema-1 pack may reference a level-one declaration without a policy.
    if (!checked.ok && !inspectButlerManifest({schema:'surfcore.capabilities/1',gateScheme:'butler1-kernel2-module3',
      identity:synthetic,capabilities:mod.capabilities},synthetic).ok) throw Error('manifest');
    return { ok:true, mod, digest:reflexHash(butlerCanonical(mod)) };
  } catch { return reflexModFailure('invalid','反射弧文件不符合当前补丁公约；没有加载或执行代码'); }
}


/** 两个补丁格式共用文件覆盖、前驱摘要和顺序冲突检查。 */
export function inspectReflexFileComposition(base,mods) {
  const entries = new Map(), writers = new Map(), touched = new Map(), issues = [];
  const issue = (severity, code, ids, detail = {}) => issues.push({severity,code,mods:[...new Set(ids)],...detail});
  for (const f of base.files) entries.set(f.path, f.sha256);
  for (const {mod} of [...mods].reverse()) {
    for (const change of mod.changes) {
      const name = change.path;
      const alias = [...entries.keys()].find(p => p.normalize('NFC').toLowerCase() === name.normalize('NFC').toLowerCase() && p !== name);
      if (alias) issue('red','path.alias',[mod.id],{path:name});
      const prior = writers.get(name), current = entries.get(name) ?? null;
      const earlier = touched.get(name) ?? [];
      if (!change.before.includes(current)) {
        // A different order is only a suggestion, never an automatic successful plan.
        const lower = prior && mods.find(m => m.mod.id === prior)?.mod.changes.find(c => c.path === name);
        const original = base.files.find(f => f.path === name)?.sha256 ?? null;
        const output = change.content === null ? null : reflexHash(change.content);
        const reorderable = earlier.length === 1 && lower?.before.includes(output) && change.before.includes(original);
        issue(reorderable ? 'yellow' : 'red','file.precondition',[...earlier,mod.id],
          {path:name,cause:prior ?? mod.id,affected:[mod.id],blocksBuild:true,
            ...(reorderable ? {suggestedAbove:prior,suggestedBelow:mod.id} : {})});
        continue;
      }
      if (prior) issue('yellow','file.ordered',[prior,mod.id],{path:name,winner:mod.id,blocksBuild:false});
      entries.set(name, change.content === null ? null : reflexHash(change.content));
      writers.set(name, mod.id); touched.set(name,[...earlier,mod.id]);
    }
  }
  const remaining=[...entries].filter(([,digest])=>digest!==null).map(([name])=>name);
  for(const name of remaining){
    const parent=remaining.find(p=>name.toLowerCase().startsWith(p.toLowerCase()+'/'));
    if(parent)issue('red','path.file-directory',[writers.get(parent),writers.get(name)].filter(Boolean),{path:name,relatedPath:parent});
  }
  if(!remaining.includes(base.pack.entry))issue('red','entry.removed',[writers.get(base.pack.entry)].filter(Boolean),{path:base.pack.entry});
  return issues;
}
/** 上方优先：低优先级先应用，高优先级后应用；代码必须明确接受前驱摘要。 */
export function planReflexMods(base, inputs) {
  try { return plan(base,inputs); }
  catch { return reflexModFailure('plan.invalid','补丁组合超过数据限额或内容不完整；请减少启用项后重新检查'); }
}
function plan(base, inputs) {
  const issues = [], mods = [];
  const issue = (severity, code, ids, detail = {}) => issues.push({severity,code,mods:[...new Set(ids)],...detail});
  if (!base?.ok || !Array.isArray(inputs) || inputs.length > 32) return reflexModFailure('plan.invalid','缺少有效原模块或启用补丁列表');
  for (const input of inputs) {
    const c = inspectReflexMod(input); if (!c.ok) return c;
    if (mods.some(m => m.mod.id === c.mod.id)) return reflexModFailure('duplicate','同一反射弧不能同时启用两个版本');
    mods.push(c);
    const t = c.mod.target;
    if (t.packId !== base.packId || t.version !== base.identity.version || t.digest !== base.digest || t.manifestDigest !== base.manifestDigest)
      issue('red','target.mismatch',[c.mod.id],{target:base.packId});
  }
  const ids = new Set(mods.map(m => m.mod.id));
  for (const {mod} of mods) for (const group of mod.conflicts) if (group.every(id => ids.has(id)))
    issue('red','authors.conflict',[mod.id,...group],{cause:mod.id});
  const originals = new Map(base.manifest.capabilities.map(c => [c.id,c]));
  for (const {mod} of mods) for (const c of mod.capabilities) {
    const old = originals.get(c.id);
    if (!old || butlerCanonical(old) !== butlerCanonical(c)) {
      issue('red','capability.reference',[mod.id],{capabilityId:c.id,reason:old?'declaration-changed':'unregistered'});
    }
  }
  issues.push(...inspectReflexFileComposition(base,mods));
  const manifest = structuredClone(base.manifest);
  const rows = mods.map(({mod,digest}) => ({id:mod.id,title:mod.title,digest,
    color:issues.some(i=>i.severity==='red'&&i.mods.includes(mod.id))?'red':issues.some(i=>i.mods.includes(mod.id))?'yellow':'green'}));
  const body = {baseDigest:base.digest,enabled:rows.map(r=>({id:r.id,digest:r.digest})),manifest,issues};
  return {ok:true,canBuild:!issues.some(i=>i.severity==='red'||i.blocksBuild),rows,issues,manifest,
    digest:reflexHash(butlerCanonical(body)),coverage:'declarations-and-file-preconditions',executesCode:false};
}
