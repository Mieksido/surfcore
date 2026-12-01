/** 原宿主安装事务的实现拆分；不加载包代码，不提供新的运输层。 */
import fs from 'node:fs';
import {disabledCapabilities} from './capability-settings.mjs';
import { inspectTool, toolLayout } from './capability-tool.mjs';
import { buildTools, inspectStoredToolCapabilities, storeTool } from './capability-tool-generation.mjs';
import { createHmac, randomBytes } from 'node:crypto';
import { fileDigest } from '../kernel/store/snapshots.js';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { acquireWriterLease } from '../kernel/store/writer-lease.js';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { extractCheckedZip, inspectZip } from '../kernel/store/zip.js';
import { inspectExtensionDirectory, extensionFailure as fail, EXTENSION_LIMITS } from './extension-inspect.mjs';
import { createExtensionGateBinding } from './extension-gates.mjs';
import { defaultReflexSelection, planReflexSelection } from './reflex-bundle-contract.mjs';
import { buildReflexGeneration, discardUncommittedGenerations, verifyInstalledArtifact } from './reflex-bundle-generation.mjs';
import { buildReflexPanelDocument } from './reflex-ui-document.mjs';
import { makeReflexTransfer, unpackReflexPreset } from './reflex-transfer.mjs';
import { archiveUserReflex, prepareUserReflex, readUserReflex } from './reflex-user-bundle.mjs';

const sha = s => createHash('sha256').update(s).digest('hex');

function extensionRootFromZip(entries) {
  const files = entries.filter(entry => !entry.directory);
  if (files.some(entry => !entry.name.includes('/'))) {
    return files.some(entry => entry.name === 'pack.json')
      && files.some(entry => entry.name === 'capabilities.json') ? '' : null;
  }
  const roots = new Set(entries.filter(entry => entry.name).map(entry => entry.name.split('/')[0]));
  if (roots.size !== 1) return null;
  const [root] = roots;
  return files.some(entry => entry.name === root + '/pack.json')
    && files.some(entry => entry.name === root + '/capabilities.json') ? root : null;
}
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { flag: 'wx', mode: 0o600, flush: true });
const makeDir = dir => { const missing=[]; let p=dir; while(!fs.existsSync(p)){missing.push(p);p=path.dirname(p);} plainDirectory(p); for(const p of missing.reverse()){fs.mkdirSync(p,{recursive:true});plainDirectory(p);} };
const read = file => { const st=fs.lstatSync(file); plainDirectory(path.dirname(file)); if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>1024*1024) throw Error('file'); return fs.readFileSync(file,'utf8'); };
const inside = (base, item) => { const r=path.relative(base,item); return !r || r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r); };
const idValid = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{1,31}$/.test(value);
const digestValid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// 只报告锁记录里进程号的状态。即使该进程已退出，事务仍需另行核对。
function describeInstallerLock(file) {
  try {
    const owner = JSON.parse(read(file));
    if (Number.isSafeInteger(owner.pid) && owner.pid > 0 && owner.pid <= 0x7fffffff && typeof owner.nonce === 'string' && owner.nonce) {
      try {
        process.kill(owner.pid, 0);
        if(typeof owner.lease==='string')return ['另一个扩展操作正在写入，或上次写入尚待核对。','稍后重试。若持续提示，请核对最后一次安装回执。'];
        return ['扩展安装目录已锁定。锁中记录的进程号仍在使用，原写入者身份待核对。', '请联系维护者核对进程启动时间和安装记录，恢复后再试。'];
      } catch (error) {
        if (error.code === 'ESRCH') return ['上次管理扩展的进程已退出，安装目录仍处于锁定状态。', '请联系维护者核对上次安装记录并恢复，之后再检查 ZIP。请保留原包和锁文件。'];
      }
    }
  } catch { /* 锁可能尚未写完、格式较旧或无法读取。 */ }
  return ['扩展安装目录已被锁定，暂时无法确认由哪个进程使用。', '请保留当前安装记录，联系维护者核对占用情况。'];
}

export function createExtensionInstaller({ dir, packsDir, butler, legacyOwnerExited }) {
  dir=path.resolve(dir); packsDir=path.resolve(packsDir);
  const lock=path.join(dir,'.writer.lock'), stateFile=path.join(dir,'installed.json'), ops=path.join(dir,'operations');
  const previewDir=path.join(path.dirname(dir),'.'+path.basename(dir)+'-previews');
  let lease, workCount=0, initialized=false, epoch=0;
  function settled() {
    return !fs.existsSync(path.join(dir,'installed.pending.json')) && fs.readdirSync(ops).every(n =>
      !fs.existsSync(path.join(ops,n,'intent.json')) || fs.existsSync(path.join(ops,n,'done.json')));
  }
  function claim() {
    if(!held){lease=acquireWriterLease(dir,settled,legacyOwnerExited);held=true;}
  }
  function drop() { lease.release(); held=false; lease=null; }
  const locked=()=>fail('locked',...describeInstallerLock(lock));
  const preparations=new Map(), bindings=new Map(), codeSnapshots=new Map();
  const bindingFailures = new Map();
  let held=false, closed=false, issue=null, current=null, installed={}, active=null, closing=null, unsafeClose=false;
  const controller=new AbortController();
  const receiptKey=randomBytes(32);
  const receiptFor=(id,digest,archive)=>createHmac('sha256',receiptKey).update(JSON.stringify([id,digest,archive])).digest('hex');
  const fault = (code='transaction',message='安装记录或事务未完成；没有启用模块',hint='保留扩展目录、operations及登记备份，确认旧进程退出后核对恢复；不要直接重新启用') => {
    if(issue)return issue;
    issue=fail(code,message,hint);
    deactivateInstalled();
    return issue;
  };
  function deactivateInstalled() {
    for (const id of Object.keys(installed)) {
      try { if(butler.deactivate(id)?.ok!==true)unsafeClose=true; } catch { unsafeClose=true; }
    }
  }
  // Running code owns only its package. All mutations check the marker under the installation write lease.
  const bindingFile=id=>path.join(dir,'.running-'+sha(id)+'.json');
  const foreignBinding=id=>typeof id==='string' && !bindings.has(id) && fs.existsSync(bindingFile(id));
  const ownedElsewhere=()=>fail('binding.other-host','该模块的接线由另一宿主持有，停止结果待确认','在运行该模块的宿主停用后继续。其他模块可以照常管理。');
  // Only the binding owner can acknowledge a stop, after the existing close callbacks have completed.
  // The request is scoped to one installation digest and one particular binding nonce.
  async function stopOtherBinding(packId,digest) {
    const file=bindingFile(packId);
    if (!foreignBinding(packId)) return {ok:true};
    let original;
    try {
      original=read(file);
      const owner=JSON.parse(original);
      if(owner.digest!==digest || typeof owner.nonce!=='string' || !/^[0-9a-f-]{36}$/.test(owner.nonce))return ownedElsewhere();
      const request = path.join(dir,'.stop-'+owner.nonce);
      const pending = path.join(dir,'.stop-draft-'+randomUUID());
      // Publish a complete request. Concurrent callers for this binding share the same acknowledgment.
      if (fs.existsSync(request)) {
        if (read(request) !== original) return ownedElsewhere();
      } else {
        fs.writeFileSync(pending, original, {flag:'wx', mode:0o600, flush:true});
        try {
          fs.renameSync(pending, request);
        } finally {
          fs.rmSync(pending,{force:true});
        }
      }
      const deadline=Date.now()+5000;
      while(!closed && fs.existsSync(file) && read(file)===original && Date.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      if(!closed && !fs.existsSync(file))return {ok:true};
    } catch {if(!closed && !fs.existsSync(file))return {ok:true};}
    return fail('binding.stop-unconfirmed','尚未收到该模块的停用回执','查看该模块的运行状态后继续，其他模块仍可安装和卸载。');
  }
  function reload() {
    const run=()=>{load(); return {ok:true};};
    return butler.withRegistryWrite ? butler.withRegistryWrite(run) : run();
  }
  function check() {
    if(issue) return structuredClone(issue); if(closed) return fail('closed','扩展管理已关闭');
    try {
      if(held && !lease.owns()) throw Error('ownership changed');
      const changed=current===null?fs.existsSync(stateFile):!fs.existsSync(stateFile)||read(stateFile)!==current;
      if(!initialized || changed || epoch !== (butler.registryEpoch?.()??0)){

        const acquired=!held;
        try { claim(); const result=reload(); if(!result.ok)return result; } finally { if(acquired && held && !issue)drop(); }
      }
      plainDirectory(packsDir); plainDirectory(ops);
      return {ok:true};
    } catch(e) { if(e.code==='EEXIST')return locked(); return fault('state.changed','安装登记或写锁发生变化'); }
  }
  function summary(checked) { return { identity:checked.identity, packId:checked.packId, digest:checked.digest,
    manifestDigest:checked.manifestDigest, counts:checked.counts, routes:checked.routes, bytes:checked.bytes,
    ...(checked.enabledCounts ? {enabledCounts:checked.enabledCounts} : {}),
    ...(checked.nativeControlConflicts?.length ? {nativeControlConflicts:checked.nativeControlConflicts} : {}),
    assembly:checked.assembly, ...(checked.reflexBundle ? {reflexBundle:{
      digest:checked.reflexBundle.digest,count:checked.reflexBundle.cards.length,enabledCount:checked.reflexBundle.enabledCount,
    }} : {}) }; }
  function summarizeGeneration(base,row,built,plan) {
    return {...summary(built.checked),baseDigest:base.digest,generation:built.generation,
      ...(row.userReflex?{userReflex:row.userReflex}:{}),
      reflexBundle:summary(base).reflexBundle,
      reflexGroup:{...row.reflexGroup,bundleDigest:base.reflexBundle.digest,state:'applied',
        selection:plan.selection,issues:plan.issues}};
  }
  const configurationFor=(base,selection)=>planReflexSelection(base.reflexBundle.bundle,
    {identity:base.identity,manifest:base.manifest,registeredCapabilities:base.registeredCapabilities,files:base.files,entry:base.pack.entry},selection);
  const developerPreset=(baseDigest,bundleDigest,selection)=>({name:'开发者默认',source:'developer',
    baseDigest,bundleDigest,selection});
  const presetRevision = preset => preset ? sha(JSON.stringify(preset)) : null;
  function installationRow(checked,old) {
    if(old?.reflexGroup&&!checked.reflexBundle)checked=readUserReflex(checked,null,ops).base;
    const row=summary(checked), bundle=checked.reflexBundle;
    if(old?.reflexGroup) {
      const previous=old.reflexGroup;
      let configured=checked,userReflex=old.userReflex,stale=!!userReflex;
      if(userReflex){try{const restored=readUserReflex(checked,userReflex,ops);configured=restored.base;stale=restored.stale;}catch{stale=true;}}
      const developer=configured.reflexBundle
        ?developerPreset(configured.digest,bundle?.digest??configured.reflexBundle.digest,
          defaultReflexSelection(bundle?.bundle??configured.reflexBundle.bundle)):null;
      const presets=(previous.presets??[]).filter(p=>p.source!=='developer');
      const unchanged=previous.bundleDigest===configured.reflexBundle?.digest&&!stale;
      const selection=previous.selection??(developer?.selection??[]);
      return {...summary(configured),...(userReflex?{userReflex}:{}),reflexGroup:{...previous,
        source:previous.source??'developer-defaults',bundleDigest:configured.reflexBundle?.digest??null,
        state:unchanged?'pending-application':'needs-review',selection,
        presets:developer?[developer,...presets]:presets}};
    }
    if(!bundle)return row;
    const selection=defaultReflexSelection(bundle.bundle);
    return {...row,reflexGroup:{source:'developer-defaults',bundleDigest:bundle.digest,
      state:'pending-application',selection,presets:[developerPreset(checked.digest,bundle.digest,selection)]}};
  }
  function initialReflexGroup(original) {
    const {digest,bundle}=original.reflexBundle;
    const selection=defaultReflexSelection(bundle);
    return {source:'developer-defaults',bundleDigest:digest,state:'ready',selection,
      presets:[developerPreset(original.digest,digest,selection)]};
  }
  function readReflexGroup(packId) {
    const health=check();if(!health.ok)return health;
    if(typeof packId!=='string'||!Object.hasOwn(installed,packId))
      return fail('reflex-group.not-installed','先导入对应模块，再管理它的反射弧');
    const row=installed[packId];
    try{
      const {base,original,user,stale}=verifyRow(row), bundle=base.reflexBundle;
      const configuration=structuredClone(row.reflexGroup??initialReflexGroup(original));
      for(const preset of configuration?.presets??[])preset.revision=presetRevision(preset);
      return {ok:true,packId,title:row.identity.name,installedDigest:row.digest,
        state:configuration?.state??'legacy',configuration,baseDigest:base.digest,
        userBundleStale:stale,userArcs:(user?.arcs??[]).map(a=>({id:a.id,title:a.title})),removedDeveloperArcs:user?.excluded??[],
        developerBundle:bundle?{digest:bundle.digest,arcs:bundle.cards,issues:bundle.issues}:null};
    }catch{return fault('installed.changed','已安装文件发生变化，停止读取反射弧分组');}
  }
  function registerVerified(effective, row, freshInstallation = false) {
    const disabled = disabledCapabilities(effective.pack, row.toolOverlay?.settings ?? {});
    return butler.register(effective.manifest, effective.identity, {freshInstallation, disabled});
  }
  function verifyRow(row) {
    if(!row || !idValid(row.identity?.name) || !digestValid(row.digest) || !digestValid(row.manifestDigest)
      || row.packId!==row.identity.publisher+'/'+row.identity.name) throw Error('row');
    return verifyInstalledArtifact(row,packsDir,ops);
  }
  function readCapabilities({packId,digest}={}) {
    const health=check();
    if(!health.ok)return health;
    const row=Object.hasOwn(installed,packId) && installed[packId];
    if(!row)return fail('capabilities.absent','这个模块已不在安装列表中');
    if(row.digest!==digest)return fail('capabilities.stale','模块已更新，请重新读取安装列表');
    try {
      const {effective}=verifyRow(row);
      const disabled = disabledCapabilities(effective.pack, row.toolOverlay?.settings ?? {});
      const capabilities=effective.manifest.capabilities.map(({id,title,description,gate})=>({id,title,description,level:gate.level,enabled:!disabled.has(id)}));
      return {ok:true,packId,digest,identity:effective.identity,protocol:effective.pack.protocol,canConfigure:true,
        presetNames:['开发者默认',...(row.capabilityPresets??[]).map(p=>p.name)],presetRevision:sha(JSON.stringify(row.capabilityPresets??[])),
        description:typeof effective.pack.description==='string'?effective.pack.description:'',capabilities};
    } catch {return fault('installed.changed','已安装模块的材料无法核验，请检查安装状态');}
  }
  function changeCapability({packId,digest,id,enabled,level,policy}={},available){
    const health=check();if(!health.ok)return health;
    const row=Object.hasOwn(installed,packId)&&installed[packId];
    if(!row||row.digest!==digest)return fail('settings.stale','模块已变化，请刷新能力清单');
    if(active||bindings.has(packId)||available?.(packId)===false)return fail('settings.running','请先停用模块再修改能力');
    let verified;try{verified=verifyRow(row);}catch{return fault('installed.changed');}
    const cap=verified.effective.manifest.capabilities.find(item=>item.id===id);
    if(!cap||typeof enabled!=='boolean'||(![1,2,3].includes(level) && !(level===2.5 && cap.gate.level===2.5)))return fail('settings.invalid','请核对能力名称、开关与等级');
    const previous=row.toolOverlay?.settings??{};
    const settings={...previous,[id]:{...previous[id],enabled,level,...(level===1?{policy:policy??cap.gate.policy??previous[id]?.policy??verified.effective.pack.capabilityLevelOnePolicies?.[id]}:{})}};
    return commitSettings(row,verified,settings);
  }
  function capabilityPreset({packId,digest,action,name,revision}={},available){
    const health=check();
    if(!health.ok)return health;
    const row=Object.hasOwn(installed,packId)&&installed[packId];
    if(!row||row.digest!==digest)return fail('settings.stale','安装已变化，请刷新');
    const presets=row.capabilityPresets??[];
    if(revision!==sha(JSON.stringify(presets)))return fail('settings.stale','预设列表已变化，请刷新');
    if(typeof name!=='string'||!name.trim()||name!==name.trim()||!['save','apply'].includes(action))return fail('settings.invalid','请核对预设名称和操作');
    if(active||action==='apply'&&(bindings.has(packId)||available?.(packId)===false))return fail('settings.running','请先结束模块运行或安装切换');
    let verified;
    try{verified=verifyRow(row);}catch{return fault('installed.changed');}
    const previous=row.toolOverlay?.settings??{};
    if(action==='save'){
      if(name==='开发者默认')return fail('settings.reserved','请给个人预设起一个其他名字');
      const disabled = disabledCapabilities(verified.effective.pack, previous);
      const selection=Object.fromEntries(verified.effective.manifest.capabilities.map(({id,gate})=>[id,{
        ...previous[id],level:gate.level,enabled:!disabled.has(id),...(gate.policy?{policy:gate.policy}:{})}]));
      const next={...installed,[packId]:{...row,capabilityPresets:[...presets.filter(p=>p.name!==name),{name,selection}]}};
      if(!stateFits(next))return fail('capacity','安装登记空间不足，原预设已保留');
      try{persist(next);return {ok:true,packId,digest};}catch{return fault();}
    }
    if(name==='开发者默认')return commitSettings(row,verified,{});
    const preset=presets.find(p=>p.name===name);
    if(!preset)return fail('settings.absent','预设已变化，请刷新');
    const currentIds = new Set(verified.effective.manifest.capabilities.map(cap => cap.id));
    const removed = Object.keys(preset.selection).filter(id => !currentIds.has(id));
    if (removed.length) {
      const hint = '请核对当前组合，输入原预设名，点击「覆盖同名预设」。';
      return fail('settings.invalid', `预设「${name}」中的 ${removed.join('、')} 已从模块移除。已保留当前设置。${hint}`, hint);
    }
    return commitSettings(row,verified,{...previous,...preset.selection});
  }
  function commitSettings(row,verified,settings){
    const {packId,digest}=row;
    const built=buildTools(ops,row,verified.parentDirectory??verified.directory,verified.parentEffective??verified.effective,row.toolOverlay?.materials??[],settings);
    if(!built.ok)return built;
    const next=built.row,area=path.join(ops,'capabilities-'+next.toolOverlay.generation);
    if(!stateFits({...installed,[packId]:next})) {fs.rmSync(area,{recursive:true,force:true});return fail('capacity','安装登记容量不足');}
    if(next.digest===row.digest){
      fs.rmSync(area,{recursive:true,force:true});
      if(row.toolOverlay && JSON.stringify(next.toolOverlay.settings)!==JSON.stringify(row.toolOverlay.settings??{})){
        try{persist({...installed,[packId]:{...row,nativeControlConflicts:next.nativeControlConflicts,toolOverlay:{...row.toolOverlay,settings:next.toolOverlay.settings}}});}catch{return fault();}
      }
      return {ok:true,packId,digest};
    }
    try{
      const candidate=verifyRow(next).effective;
      write(path.join(area,'intent.json'),{schema:1,action:'capability-settings',previous:row,next});
      fs.writeFileSync(path.join(area,'installed.before.json'),current,{flag:'wx',flush:true,mode:0o600});
      if(!butler.revoke(packId).ok||!registerVerified(candidate,next).ok)throw Error('registry');
      persist({...installed,[packId]:next});write(path.join(area,'done.json'),{ok:true});
      return {ok:true,packId,digest:next.digest};
    }catch{return fault();}
  }
  function readReflexPanel({packId,digest,arcId}={}) {
    const health=check();if(!health.ok)return health;
    if(typeof packId!=='string'||typeof arcId!=='string'||!Object.hasOwn(installed,packId))
      return fail('reflex-ui.not-installed','先导入对应模块，再打开规则配置界面');
    const row=installed[packId];
    if(digest!==row.digest)return fail('reflex-ui.stale','模块配置版本已变化，请刷新后重新打开');
    try{
      const {base}=verifyRow(row);
      const arc=base.reflexBundle?.bundle.arcs.find(a=>a.id===arcId);
      if(!arc?.ui)return fail('reflex-ui.unavailable','这条反射弧没有提供自定义界面，请使用通用配置表单');
      return {ok:true,packId,arcId,installedDigest:row.digest,bundleDigest:base.reflexBundle.digest,
        panel:buildReflexPanelDocument(arc.ui)};
    }catch{return fault('installed.changed','模块材料已变化，未加载配置界面');}
  }
  function load() {
    const previous=installed;
    if(fs.existsSync(path.join(dir,'installed.pending.json'))) throw Error('pending state');
    for(const e of fs.readdirSync(ops,{withFileTypes:true})) {
      if(!e.isDirectory()||e.isSymbolicLink()) throw Error('operation directory');
      const op=path.join(ops,e.name); plainDirectory(op);
      if(fs.existsSync(path.join(op,'intent.json'))&&!fs.existsSync(path.join(op,'done.json'))) throw Error('pending operation');
    }
    if(fs.existsSync(stateFile)) {
      current=read(stateFile); const data=JSON.parse(current), body={schema:data.schema,installed:data.installed};
      if(body.schema!=='surfcore.extensions/1'||!body.installed||typeof body.installed!=='object'||Array.isArray(body.installed)
        ||Object.keys(body.installed).length>128||sha(JSON.stringify(body))!==data.checksum) throw Error('state');
      installed=body.installed;
      const checked=Object.entries(installed).map(([id,row])=>{
        if(id!==row.packId) throw Error('id');
        const {effective}=verifyRow(row);
        // Older rows have only declared counts. Rebuild the list view on the existing startup scan.
        if(effective.enabledCounts) row.enabledCounts=effective.enabledCounts;
        else delete row.enabledCounts;
        return {effective,row};
      });
      for(const id of bindings.keys())if(!installed[id] || installed[id].digest!==previous[id]?.digest)throw Error('live installation changed');
      for(const id of Object.keys(previous))if(!Object.hasOwn(installed,id) && !butler.deactivate(id).ok)throw Error('deactivation');
      for(const {effective,row} of checked) { const r=registerVerified(effective,row); if(!r.ok) throw Error('registry'); }
      const upgraded={...installed};let changed=false;
      for(const [id,row] of Object.entries(installed)){
        if(!row.reflexGroup||(row.reflexGroup.presets??[]).some(p=>p.source==='developer'))continue;
        const {original}=verifyRow(row);if(!original.reflexBundle)continue;
        const old=row.reflexGroup.presets??[],used=new Set(old.map(p=>p.name));
        const presets=old.map(p=>{
          if(p.name!=='开发者默认')return p;
          let name='开发者默认（用户旧预设）',n=1;while(used.has(name))name='开发者默认（用户旧预设'+n+++'）';
          used.add(name);return {...p,name};
        });
        upgraded[id]={...row,reflexGroup:{...row.reflexGroup,presets:[
          developerPreset(original.digest,original.reflexBundle.digest,defaultReflexSelection(original.reflexBundle.bundle)),...presets]}};
        changed=true;
      }
      if(changed){
        if(!stateFits(upgraded))throw Error('preset migration capacity');
        fs.writeFileSync(path.join(dir,'installed.before-defaults-'+randomUUID()+'.json'),current,{flag:'wx',mode:0o600,flush:true});
        persist(upgraded);
      }
    } else if(current!==null || fs.readdirSync(ops).some(n=>fs.existsSync(path.join(ops,n,'intent.json')))) throw Error('missing state');
    initialized=true;epoch=butler.registryEpoch?.()??0;
  }
  try {
    if(inside(packsDir,dir)||inside(dir,packsDir))throw Error('overlapping directories');
    makeDir(dir);makeDir(packsDir);makeDir(ops);makeDir(previewDir);
    claim();try { reload(); } finally { if(!issue)drop(); }
  } catch(error) {
    if(error.code!=='EEXIST' && !issue) {
      const pending = error.message === 'pending state' || error.message === 'pending operation';
      fault('recovery-required', pending ? '上次扩展安装有未完成的记录，安装已暂停。' : '扩展安装目录或登记记录未能通过检查，安装已暂停。',
        '请联系维护者核对安装记录和备份。恢复后可以继续使用原来的 ZIP。');
    }
  }

  function status() { const health=check(); return { ...health, state:closed?'closed':health.ok?'ready':'fault',
    busy:!!active, productionReady:false, packages:Object.values(installed).map(r=>({...structuredClone(r),state:bindingFailures.has(r.packId)?'fault':foreignBinding(r.packId)?'unknown':'installed-disabled',
      ...(bindingFailures.has(r.packId)?{runtimeError:bindingFailures.get(r.packId).error}:{})})) }; }
  /** 可信宿主加载前核对；路径取自安装登记，不能由包或管理请求指定入口。 */
  function resolveInstalled({packId,digest,identity}={}) {
    const health=check();if(!health.ok)return health;
    const row=installed[packId];
    if(!row||row.digest!==digest||['publisher','name','version'].some(k=>row.identity[k]!==identity?.[k]))
      return fail('load.identity','加载目标与已安装身份或摘要不符');
    try { const {effective,directory}=verifyRow(row);return {ok:true,...summary(effective),...(row.reflexGroup?{reflexGroup:structuredClone(row.reflexGroup)}:{}),directory,hasToolOverlay:Boolean(row.toolOverlay),entry:effective.pack.entry}; }
    catch{return fault('installed.changed','已安装文件发生变化，停止加载');}
  }
  /** 完整代码代际：相对依赖也从同一副本加载，避免只刷新入口却运行旧依赖。 */
  function materializeCode(row) {
    const source=resolveInstalled(row);if(!source.ok)return source;
    const key=source.packId+':'+source.digest;
    try {
      let directory=codeSnapshots.get(key);
      if(!directory){
        if(fs.readdirSync(ops).length>=2048)return fail('capacity','代码与安装操作记录达到上限，先保留并归档材料');
        const checked=inspectExtensionDirectory(source.directory);if(!checked.ok||checked.digest!==source.digest)throw Error('source');
        const area=path.join(ops,'load-'+randomUUID());fs.mkdirSync(area);directory=path.join(area,'module');fs.mkdirSync(directory);
        for(const f of checked.files){const target=path.join(directory,f.path);makeDir(path.dirname(target));
          fs.copyFileSync(path.join(source.directory,f.path),target,fs.constants.COPYFILE_EXCL);}
        const copied=inspectExtensionDirectory(directory);if(!copied.ok||copied.digest!==source.digest)throw Error('copy');
        const again=resolveInstalled(row);if(!again.ok)return again;
        write(path.join(area,'code.json'),{schema:'surfcore.extension-code/1',packId:source.packId,digest:source.digest});
        codeSnapshots.set(key,directory);
      }
      const currentCode=inspectExtensionDirectory(directory);
      if(!currentCode.ok||currentCode.digest!==source.digest)throw Error('code changed');
      return {...source,directory};
    }catch{return fault('load.snapshot','代码副本创建或复核失败；没有继续加载，保留现场核对');}
  }
  // Installed tools currently pin the exact module version (MARK 07).
  function installedToolConflict(candidate) {
    const previous = installed[candidate.packId];
    if (!previous?.toolOverlay?.materials?.length) return null;
    if (previous.identity.version !== candidate.identity.version) {
      return fail('tool.target',
        `已装的能力工具适用于 ${candidate.packId} ${previous.identity.version}，这份扩展包是 ${candidate.identity.version}。已保留原安装。`,
        '可继续使用当前模块。请向作者确认工具的跨版本迁移方案。');
    }
    const declarations = inspectStoredToolCapabilities(ops, candidate, previous.toolOverlay.materials);
    if (declarations.ok) return null;
    if (['extension.tool.id-conflict', 'extension.tool.entry-conflict'].includes(declarations.error.code)) {
      return {...declarations, error: {...declarations.error,
        message: `这份更新和已安装的能力工具有冲突。${declarations.error.message}。已保留原安装。`,
        hint: '请向模块或工具作者核对重复的编号或入口。'}};
    }
    return declarations;
  }
  async function prepare({source}={}, upload, {signal,checkUpload,toolTarget}={}) {
    if(closed)return fail('closed','扩展管理已关闭');
    if(toolTarget){const health=check();if(!health.ok)return health;}
    if(active)return fail('busy','另一项导入正在检查');
    function targetRow() {
      const row = Object.hasOwn(installed,toolTarget.packId) && installed[toolTarget.packId];
      return row && row.digest === toolTarget.digest ? row : null;
    }
    const staleTool = () => fail('tool.stale','目标模块或版本已变化','刷新模块页再检查工具');
    if(toolTarget && (!upload || !targetRow()))return staleTool();
    if(!toolTarget && preparations.size>=16)return fail('capacity','待确认包达到16个；请重新加载管理器后检查保留材料');
    if (upload !== undefined) {
      if (Buffer.isBuffer(upload) ? !upload.length : typeof upload?.[Symbol.asyncIterator] !== 'function')
        return fail('source.invalid','需要非空 ZIP 文件');
    } else {
      if(typeof source!=='string'||!path.isAbsolute(source))return fail('source.invalid','需要本机模型以外的扩展ZIP或目录绝对路径');
      source=path.resolve(source);
      if(inside(source,dir)||inside(dir,source)||inside(packsDir,source)||inside(source,packsDir))return fail('source.overlap','源包不能与扩展安装或事务目录重叠');
    }
    const token=randomUUID(), area=path.join(previewDir,token), stage=path.join(area,'stage');
    const cancel = signal ? AbortSignal.any([signal,controller.signal]) : controller.signal;
    let ownsArea = false;
    let resolveActive; active=new Promise(r=>resolveActive=r);
    try {
      if(fs.readdirSync(ops).length>=2048)return fail('capacity','安装操作记录达到上限，需保留并归档后继续');
      plainDirectory(previewDir);fs.mkdirSync(area); ownsArea = true; cancel.throwIfAborted();
      const st=upload ? null : fs.lstatSync(source);
      if (st) { if(st.isSymbolicLink())throw Error('link'); plainDirectory(path.dirname(source)); }
      let root=stage;
      if(st?.isDirectory()) {
        const original=inspectExtensionDirectory(source); if(!original.ok)return original;
        fs.mkdirSync(stage);
        for(const f of original.files) { controller.signal.throwIfAborted(); const target=path.join(stage,f.path);
          fs.mkdirSync(path.dirname(target),{recursive:true}); fs.copyFileSync(path.join(source,f.path),target,fs.constants.COPYFILE_EXCL); }
        const copied=inspectExtensionDirectory(stage); if(!copied.ok||copied.digest!==original.digest)throw Error('copy changed');
      } else {
        if(st && (!st.isFile()||st.nlink!==1||!st.size))throw Error('source');
        const archive=path.join(area,'source.zip');
        if(upload) {
          await pipeline(Buffer.isBuffer(upload) ? [upload] : upload,
            fs.createWriteStream(archive,{flags:'wx',mode:0o600}),{signal:cancel});
          checkUpload?.();
          if(!fs.statSync(archive).size)return fail('source.invalid','这个 ZIP 是空文件');
        } else fs.copyFileSync(source,archive,fs.constants.COPYFILE_EXCL);
        const archiveInfo = inspectZip(archive, EXTENSION_LIMITS);
        if (toolTarget) {
          const layout = toolLayout(archiveInfo.entries);
          if (!layout.ok) return layout;
          await extractCheckedZip(archive,stage,{...EXTENSION_LIMITS,signal:cancel});
          checkUpload?.(); cancel.throwIfAborted();
          const row = targetRow();
          if (!row) return staleTool();
          const verified=verifyRow(row),{effective}=verified;
          const inspected=inspectTool(stage,layout,effective);
          if(!inspected.ok)return inspected;
          const receipt=receiptFor(row.packId,row.digest,fileDigest(archive));
          if(!toolTarget.confirm)return {...inspected,supported:true,receipt};
          if(receipt!==toolTarget.receipt)return fail('tool.receipt','确认的文件或安装版本已变化，请重新检查');
          if(bindings.has(row.packId)||toolTarget.available?.(row.packId)===false)return fail('tool.running','请先停用模块，再安装能力工具');
          const health=check();if(!health.ok)return health;
          return withWrite(()=>{
          const confirmed=check();if(!confirmed.ok)return confirmed;
          if(foreignBinding(row.packId))return ownedElsewhere();
          if(targetRow()!==row)return staleTool();
          const material=storeTool(ops,path.join(stage,layout.prefix));
          const built=buildTools(ops,row,verified.parentDirectory??verified.directory,verified.parentEffective??effective,
            [...(row.toolOverlay?.materials??[]),material]);
          if(!built.ok){fs.rmSync(path.join(ops,'tool-'+material.id),{recursive:true,force:true});return built;}
          const next=built.row;
          if(!stateFits({...installed,[row.packId]:next})){
            fs.rmSync(path.join(ops,'capabilities-'+next.toolOverlay.generation),{recursive:true,force:true});
            fs.rmSync(path.join(ops,'tool-'+material.id),{recursive:true,force:true});
            return fail('capacity','安装登记容量不足');
          }
          const transactionDir=path.join(ops,'capabilities-'+next.toolOverlay.generation);
          try{
            const candidate=verifyRow(next).effective;
            write(path.join(transactionDir,'intent.json'),{schema:1,action:'install-tool',previous:row,next});
            fs.writeFileSync(path.join(transactionDir,'installed.before.json'),current,{flag:'wx',flush:true,mode:0o600});
            if(!butler.revoke(row.packId).ok||!registerVerified(candidate,next).ok)throw Error('registration');
            persist({...installed,[row.packId]:next});write(path.join(transactionDir,'done.json'),{ok:true});
            return {ok:true,state:'installed-disabled',packId:row.packId,digest:next.digest,capabilities:inspected.capabilities};
          }catch{return fault();}
          })();
        }
        const archiveRoot = extensionRootFromZip(archiveInfo.entries);
        if (archiveRoot === null)
          return fail('archive.manifest','这个 ZIP 不是可导入的扩展包。找不到 pack.json 和 capabilities.json。','请选择包含 SurfCore 扩展清单的 ZIP。');
        await extractCheckedZip(archive,stage,{...EXTENSION_LIMITS,signal:cancel});
        fs.unlinkSync(archive);
        if (archiveRoot) root = path.join(stage, archiveRoot);
      }
      controller.signal.throwIfAborted(); const checked=inspectExtensionDirectory(root); if(!checked.ok)return checked;
      if(!['surfcore.capabilities/2','surfcore.capabilities/3'].includes(checked.manifest.schema))return fail('manifest.upgrade','新导入需使用capabilities/2或3；一级能力必须声明完整policy，不自动给旧清单补规则');
      const snapshot=check();
      const conflict = snapshot.ok && installedToolConflict(checked);
      if (conflict) return conflict;
      const out={ok:true,token,...summary(checked),executionCoverage:'requires-module-tests',executesCode:false};
      write(path.join(area,'prepared.json'),out); preparations.set(token,{area,root,checked,previous:installed[checked.packId]?.installRevision??installed[checked.packId]?.digest}); return out;
    } catch (error) {
      if(error.code==='kernel.lifecycle.busy')throw error;
      if(error.code==='archive.space'||error.code==='ENOSPC')return fail('space','扩展安装目录的磁盘空间不足','释放空间后重新检查 ZIP');
      return fail(closed?'closed':'prepare.failed','扩展暂存或体检未通过，源包和旧版本未变');
    } finally {
      try {
        if(ownsArea && !preparations.has(token) && path.dirname(area)===previewDir) fs.rmSync(area,{recursive:true,force:true});
      } finally {resolveActive();active=null;}
    }
  }
  function stateFits(next) {
    const body={schema:'surfcore.extensions/1',installed:next};
    return Buffer.byteLength(JSON.stringify({...body,checksum:sha(JSON.stringify(body))}))<=1024*1024;
  }
  function persist(next) {
    const body={schema:'surfcore.extensions/1',installed:next}, data={...body,checksum:sha(JSON.stringify(body))};
    const pending=path.join(dir,'installed.pending.json'); write(pending,data); fs.renameSync(pending,stateFile);
    current=JSON.stringify(data); installed=next;
  }
  function describePrepared({token,digest}={}) {
    const health=check();if(!health.ok)return health;
    const p=preparations.get(token);if(!p||p.checked.digest!==digest)return fail('prepare.required','暂存凭据已失效，请重新检查');
    const old=installed[p.checked.packId];
    const c=inspectExtensionDirectory(p.root);
    if (!c.ok || c.digest !== digest) return fail('stage.changed','暂存代码已经变化，请重新体检');
    const conflict = installedToolConflict(c);
    if (conflict) return conflict;
    if (p.previous !== (old?.installRevision ?? old?.digest)) return fail('update.conflict','预检后该模块已变化，请重新检查 ZIP');
    return {ok:true,...summary(c)};
  }
  function requireClosed(id) {
    if (bindingFailures.has(id)) return bindingFailures.get(id);
    const binding=bindings.get(id);if(!binding)return null;
    // 不消耗暂存凭据、不开始文件事务；调用方等close成功后重试同一次管理操作。
    void binding.close();
    const result=fail('binding.closing','正在关闭旧接线，尚未更新或卸载扩展',
      '等待旧接线close成功后，用原确认凭据重试本次管理操作；关闭失败请保留材料核对，不要重发模块业务动作');
    result.error.retryable=true;return result;
  }
  function transaction({c,area,root,old,remove=false,nextRow}) {
    const target=path.join(packsDir,(c??old).identity.name), quarantine=path.join(packsDir,'_quarantine');
    makeDir(quarantine); const saved=path.join(quarantine,path.basename(area));
    const id=(c??old).packId; let movedOld=false,movedNew=false;
    try {
      write(path.join(area,'intent.json'),{schema:1,action:remove?'remove':old?'update':'install',previous:old??null,next:nextRow??null});
      if(current!==null)fs.writeFileSync(path.join(area,'installed.before.json'),current,{flag:'wx',mode:0o600,flush:true});
      const revoke=butler.revoke(id); if(!revoke.ok)throw Error('revoke');
      if(old){fs.renameSync(target,saved);movedOld=true;}
      if(!remove){fs.renameSync(root,target);movedNew=true;
        const {effective}=verifyRow(nextRow);
        const registered=registerVerified(effective,nextRow,!old);if(!registered.ok)throw Error('register');}
      const next={...installed}; if(remove)delete next[id];else next[id]=nextRow;
      persist(next);write(path.join(area,'done.json'),{ok:true,action:remove?'removed':'installed-disabled'});
      return {ok:true,packId:id,state:remove?'removed':'installed-disabled',...(c?{digest:nextRow.digest,baseDigest:c.digest}:{}),retainedPrevious:!!old};
    } catch {
      // 只撤权和保留材料。即使恢复旧目录也不自动恢复旧授权。
      try{if(butler.revoke(id)?.ok!==true)unsafeClose=true;}catch{unsafeClose=true;}
      try{if(movedNew)fs.renameSync(target,path.join(quarantine,path.basename(area)+'-failed-new'));if(movedOld)fs.renameSync(saved,target);}catch{}
      return fault();
    }
  }
  function commit({token,digest,replaceDigest,ack}={},canReplace) {
    const health=check();if(!health.ok)return health;
    if(ack!==true)return fail('ack.required','请明确确认体检结果后再导入；导入不会启用扩展');
    const p=preparations.get(token);if(!p||p.checked.digest!==digest)return fail('prepare.required','暂存凭据不存在或与确认摘要不符，请重新体检');
    const c=inspectExtensionDirectory(p.root);if(!c.ok||c.digest!==digest)return fail('stage.changed','暂存包发生变化，请重新体检');
    const old=installed[c.packId], target=path.join(packsDir,c.identity.name);
    if (p.previous !== (old?.installRevision ?? old?.digest)) {
      return installedToolConflict(c) ?? fail('update.conflict','预检后该模块的安装记录已变化，请重新检查 ZIP');
    }
    if(old){if(replaceDigest!==old.digest)return fail('update.conflict','更新必须确认当前已安装版本摘要');try{
      const {original}=verifyRow(old);
      if(original.digest===c.digest)c.registeredCapabilities=original.registeredCapabilities;
    }catch{return fault('installed.changed');}}
    else if(replaceDigest!==undefined||fs.existsSync(target))return fail('install.conflict','同名目录或待替换记录不匹配；不能覆盖未知旧包');
    if (bindingFailures.has(c.packId)) return bindingFailures.get(c.packId);
    if(foreignBinding(c.packId))return ownedElsewhere();
    const conflict = installedToolConflict(c);
    if (conflict) return conflict;
    if(old && canReplace && !canReplace(c.packId))return fail('update.active','模块仍在运行或切换中','请先在模块行星页停用，等停止后重新检查 ZIP');
    if(!old&&Object.keys(installed).length>=128)return fail('capacity','安装登记达到128包上限');
    const candidates = [];
    let nextRow=installationRow(c,old);
    if(nextRow.reflexGroup?.state==='pending-application'){
      const generationBase=readUserReflex(c,nextRow.userReflex,ops).base;
      const plan=configurationFor(generationBase,nextRow.reflexGroup.selection);
      const built=buildReflexGeneration({ops,source:p.root,base:generationBase,plan});
      if(!built.ok)return built;
      candidates.push(built.generation);
      nextRow=summarizeGeneration(generationBase,nextRow,built,plan);
    }
    if(old?.toolOverlay || c.pack.capabilityDefaultDisabled?.length){
      const parentDir = nextRow.generation ? path.join(ops,nextRow.generation,'module') : p.root;
      const built = buildTools(ops,nextRow,parentDir,inspectExtensionDirectory(parentDir),
        old?.toolOverlay?.materials ?? [],old?.toolOverlay?.settings ?? {});
      if(!built.ok)return discardUncommittedGenerations(ops,candidates,built);
      candidates.push('capabilities-'+built.row.toolOverlay.generation);
      nextRow=built.row;
    }
    nextRow.installRevision=randomUUID();
    if(old?.capabilityPresets)nextRow.capabilityPresets=old.capabilityPresets;
    const next={...installed,[c.packId]:nextRow};
    if(!stateFits(next))
      return discardUncommittedGenerations(ops,candidates,fail('capacity','安装记录达到容量上限；未替换模块、也未写入反射弧分组'));
    const closingBinding=requireClosed(c.packId);if(closingBinding)return discardUncommittedGenerations(ops,candidates,closingBinding);
    const area=path.join(ops,token), root=path.join(area,path.relative(p.area,p.root));
    fs.renameSync(p.area,area);preparations.delete(token);
    return transaction({area,root,c,old,nextRow});
  }
  function reflexInput({packId,digest,name,expectedPresetRevision}={}){
    const health=check();if(!health.ok)return health;

    const row=Object.hasOwn(installed,packId)?installed[packId]:null;
    if(!row||row.digest!==digest)return fail('reflex.conflict','模块或配置版本已变，请刷新后重试');
    try{
      const verified=verifyRow(row);
      const configured=row.reflexGroup?row:{...row,reflexGroup:initialReflexGroup(verified.original)};
      if(expectedPresetRevision!==undefined){
        const saved=configured.reflexGroup.presets?.find(p=>p.name===name);
        if(presetRevision(saved)!==expectedPresetRevision)
          return fail('reflex.preset-changed','同名预设在另一处发生变化','保留草稿，刷新预设列表后再选择另存或覆盖');
      }
      return {ok:true,row:configured,installedRow:row,...verified};
    }catch{return fault('installed.changed');}
  }
  const presetName=name=>typeof name==='string'&&name.trim()===name&&name.length>0&&name.length<=60&&!/[\x00-\x1f\x7f]/.test(name);
  function saveReflexPreset({packId,digest,name,selection,expectedPresetRevision}={}){
    if(!presetName(name))return fail('reflex.preset-name','预设名称须为 1 到 60 个字符');
    const picked=reflexInput({packId,digest,name,expectedPresetRevision});if(!picked.ok)return picked;
    if(picked.stale)return fail('reflex.import-stale','用户补丁属于旧模块，请先处理不兼容的补丁');
    const {row,base}=picked, plan=configurationFor(base,selection);
    if(!plan.ok)return plan;
    return storePreset(row,name,base,plan,()=>({ok:true,reference:row.userReflex}));
  }
  function transferReflex(action,input){
    const picked=reflexInput(input);if(!picked.ok)return picked;
    const {original,row}=picked;
    try{
      if(action==='import-preset'){
        if(!presetName(input.name))return fail('reflex.preset-name','请输入有效的用户预设名称');
        const decoded=unpackReflexPreset(original,input.text);if(!decoded.ok)return decoded;
        const {base,selection,arcs,excluded}=decoded,plan=configurationFor(base,selection);
        if(!plan.ok)return plan;
        return storePreset(row,input.name,base,plan,()=>archiveUserReflex(original,arcs,excluded,ops));
      }
      if(action==='export-arcs')return makeReflexTransfer(action,picked,input);
      const preset=row.reflexGroup.presets.find(p=>p.name===input.name);
      if(!preset||preset.baseDigest&&preset.baseDigest!==original.digest)return fail('reflex.preset-stale','预设与当前原包不匹配');
      const catalog=readUserReflex(original,preset.userReflex,ops);
      if(preset.bundleDigest!==catalog.base.reflexBundle?.digest)return fail('reflex.preset-stale','预设材料与当前原包不匹配');
      return makeReflexTransfer(action,catalog,preset);
    }catch{return fail('reflex.transfer','无法读取或保存反射弧材料，请核对文件与模块版本');}
  }
  function storePreset(row,name,base,plan,archive){
    const packId=row.packId,presets=row.reflexGroup.presets??[];
    if(name==='开发者默认'||presets.some(p=>p.name===name&&p.source==='developer'))
      return fail('reflex.preset-reserved','开发者默认预设由模块作者维护，不能覆盖');
    if(presets.filter(p=>p.source!=='developer').length>=12&&!presets.some(p=>p.name===name))
      return fail('reflex.preset-capacity','每个模块最多保存 12 个用户预设');
    const archived=archive();if(!archived.ok)return archived;
    const preset={name,source:'user',baseDigest:base.digest,bundleDigest:base.reflexBundle.digest,
      ...(archived.reference?{userReflex:structuredClone(archived.reference)}:{}),selection:plan.selection};
    const next={...installed,[packId]:{...row,reflexGroup:{...row.reflexGroup,
      presets:[...presets.filter(p=>p.name!==name),preset]}}};
    if(!stateFits(next))return fail('capacity','安装登记达到容量上限，尚未保存预设');
    try{persist(next);return {ok:true,packId,preset};}catch{return fault();}
  }
  function previewReflex({packId,digest,selection}={}){
    const picked=reflexInput({packId,digest});if(!picked.ok)return picked;
    if(picked.stale)return fail('reflex.import-stale','用户补丁属于旧模块，请先处理不兼容的补丁');
    const plan=configurationFor(picked.base,selection);
    return plan.ok?{ok:true,issues:plan.issues,enabled:plan.enabled.map(a=>a.id)}:plan;
  }
  function stageReflex({packId,digest,selection,name,...input}={},action='apply-selection'){
    const picked=reflexInput({packId,digest,name,expectedPresetRevision:input.expectedPresetRevision});if(!picked.ok)return picked;
    const {row,baseDirectory}=picked;let {base}=picked,configRow=row;
    const editing=['import-arcs','remove-arcs'].includes(action);
    if(editing){
      const edited=prepareUserReflex({...picked,input,action,ops});if(!edited.ok)return edited;
      base=edited.base;selection=edited.selection;configRow={...row,userReflex:edited.userReflex};
    }else if(picked.stale&&name===undefined)return fail('reflex.import-stale','用户补丁属于旧模块，请先处理不兼容的补丁');
    if(name!==undefined){
      const preset=presetName(name)&&(row.reflexGroup.presets??[]).find(p=>p.name===name);
      if(!preset||preset.baseDigest!==undefined&&preset.baseDigest!==picked.original.digest
        ||preset.baseDigest===undefined&&preset.bundleDigest!==base.reflexBundle.digest)
        return fail('reflex.preset-stale','预设不存在或来自旧版，请按当前反射弧重新保存');
      let presetBase=picked.original;
      if(preset.userReflex){
        let archived;
        try{archived=readUserReflex(picked.original,preset.userReflex,ops);}
        catch{return fail('reflex.preset-material','预设保存的补丁材料缺失或损坏，请恢复备份或使用其他预设');}
        if(archived.stale)return fail('reflex.preset-stale','预设补丁属于旧模块版本，请重新适配后保存');
        presetBase=archived.base;
      }
      if(preset.bundleDigest!==presetBase.reflexBundle?.digest)
        return fail('reflex.preset-stale','预设反射弧与当前模块版本不匹配');
      base=presetBase;configRow={...row,userReflex:preset.userReflex};
      selection=preset.selection;
    }
    const plan=configurationFor(base,selection);if(!plan.ok)return plan;
    if(!editing&&row.generation&&base.reflexBundle.digest===row.reflexGroup.bundleDigest
      &&JSON.stringify(plan.selection)===JSON.stringify(row.reflexGroup.selection))
      return {ok:true,unchanged:true,packId,digest,issues:plan.issues};
    const built=buildReflexGeneration({ops,source:baseDirectory,base,plan});if(!built.ok)return built;
    const candidates = [built.generation];
    let nextRow=summarizeGeneration(base,configRow,built,plan);
    if(row.toolOverlay || built.checked.pack.capabilityDefaultDisabled?.length){
      const merged = buildTools(ops,nextRow,path.join(ops,built.generation,'module'),built.checked,
        row.toolOverlay?.materials ?? [],row.toolOverlay?.settings ?? {});
      if(!merged.ok)return discardUncommittedGenerations(ops,candidates,merged);
      candidates.push('capabilities-'+merged.row.toolOverlay.generation);
      nextRow=merged.row;
    }
    if(row.capabilityPresets)nextRow.capabilityPresets=row.capabilityPresets;
    const next={...installed,[packId]:nextRow};
    if(!stateFits(next))return discardUncommittedGenerations(ops,candidates,fail('capacity','安装登记达到容量上限，尚未应用反射弧'));
    return {ok:true,packId,row:picked.installedRow,nextRow};
  }
  function commitReflex(staged){
    const {packId,row,nextRow}=staged;
    const picked=reflexInput({packId,digest:row.digest});if(!picked.ok)return picked;
    if(picked.installedRow!==row)return fail('reflex.conflict','准备期间配置有变化，请刷新后重试');
    const closingBinding=requireClosed(packId);if(closingBinding)return closingBinding;
    const area=path.join(ops,nextRow.generation);
    let verified;
    try{({effective:verified}=verifyRow(nextRow));}
    catch{return fail('reflex.candidate-changed','准备好的反射弧代码无法复核，未切换');}
    try{
      write(path.join(area,'intent.json'),{schema:1,action:'reflex-apply',previous:row,next:nextRow});
      fs.writeFileSync(path.join(area,'installed.before.json'),current,{flag:'wx',mode:0o600,flush:true});
      if(!butler.revoke(packId).ok||!registerVerified(verified,nextRow).ok)throw Error('register');
      persist({...installed,[packId]:nextRow});
      write(path.join(area,'done.json'),{ok:true,action:'reflex-applied'});
      return {ok:true,packId,digest:nextRow.digest,state:'installed-disabled',issues:nextRow.reflexGroup.issues,retainedPrevious:true};
    }catch{return fault();}
  }
  function remove({name,digest,ack}={}) {
    const health=check();if(!health.ok)return health;
    if(!idValid(name))return fail('name.invalid','扩展名称无效');
    const old=Object.values(installed).find(r=>r.identity.name===name);
    if(!old||old.digest!==digest||ack!==true)return fail('remove.confirmation','卸载需已登记包的当前摘要与明确确认；旧目录不会物理删除');
    if(foreignBinding(old.packId))return ownedElsewhere();
    try{verifyRow(old);}catch{return fault('installed.changed');}
    const closingBinding=requireClosed(old.packId);if(closingBinding)return closingBinding;
    const area=path.join(ops,randomUUID());fs.mkdirSync(area);return transaction({old,area,remove:true});
  }
  /** 只供已审核的宿主装配调用，不接受包请求注入deliver或身份；不加载/启用包代码。 */
  function bind({packId,digest,identity,deliver,stop}={}) {
    const health=check();if(!health.ok)return health;
    const row=installed[packId];
    if(!row||row.digest!==digest||typeof deliver!=='function'||stop!==undefined&&typeof stop!=='function'||['publisher','name','version'].some(k=>row.identity[k]!==identity?.[k]))
      return fail('binding.invalid','接线身份或安装摘要不匹配');
    if(foreignBinding(packId))return ownedElsewhere();
    if(bindings.has(packId))return fail('binding.busy','该安装已有小适配器接线，请先关闭旧实例');
    try {
      if(['pending-application','needs-review'].includes(row.reflexGroup?.state))
        return fail('reflex.not-applied','先应用这个模块的反射弧配置');
      const {effective:verified}=verifyRow(row);
      if(verified.nativeControlConflicts?.length) return fail('settings.native-entry','旧小适配器会在模块内部自行执行这些能力：'+verified.nativeControlConflicts.join('、'), '恢复这些能力的原等级和开关，或使用接入统一执行口的小适配器。');
      const registered=registerVerified(verified,row);if(!registered.ok)return registered;
      const disabled=disabledCapabilities(verified.pack,row.toolOverlay?.settings ?? {});
      const binding=createExtensionGateBinding({butler,identity:row.identity,deliver,disabled,validateInstalled:()=>{
        if(!check().ok||installed[packId]?.digest!==digest||read(file)!==owner)return false;verifyRow(row);return true;
      }});
      const file=bindingFile(packId), owner=JSON.stringify({pid:process.pid,nonce:randomUUID(),digest});
      fs.writeFileSync(file,owner,{flag:'wx',flush:true,mode:0o600});
      const request=path.join(dir,'.stop-'+JSON.parse(owner).nonce);
      let closedBinding,watcher;
      function recordStopFailure() {
        const result = fail('binding.close','该扩展撤权或停止未得到确认','请保留该扩展的运行记录，核对停用结果。其他扩展仍可管理。');
        bindingFailures.set(packId,result);
        return result;
      }
      const endpoint={receive:binding.receive,authority:binding.authority,close:async()=>{
        // 同一个endpoint只关闭一次；旧调用者重复关闭时不能再撤销新接线。
        if(!closedBinding)closedBinding=(async()=>{
          watcher?.close();
          let result;try{result=await binding.close();}catch{}
          // 撤权之后仍清理模块，即使撤权失败；二者都确认才能释放安装占用。
          let stopped={ok:true};if(stop){try{stopped=await stop();}catch{stopped=null;}}
          if(result?.ok!==true||stopped?.ok!==true){
            return recordStopFailure();
          }
          try { if(read(file)!==owner)throw Error('binding owner'); fs.unlinkSync(file); }
          catch {return recordStopFailure();}
          try {if(read(request)===owner)fs.unlinkSync(request);}catch{}
          if(bindings.get(packId)===endpoint)bindings.delete(packId);
          restoreIdle();
          return result;
        })();
        return closedBinding;
      }};
      function observeStop() {
        try {if(read(request)===owner && read(file)===owner)void endpoint.close();}catch{}
      }
      bindings.set(packId,endpoint);
      try { watcher=fs.watch(dir,{persistent:false},(_event,name)=>{if(!name || name===path.basename(request))observeStop();});
        watcher.on('error',()=>{void endpoint.close();});observeStop(); }
      catch {void endpoint.close();return fail('binding.watch','无法确认模块的停用通知');}
      return {ok:true,binding:endpoint};
    }catch{return fault('installed.changed');}
  }
  function close(){
    if(!closing)closing=(async()=>{
      closed=true;
      if(held) { try { lease.checkpoint(false); } catch {unsafeClose=true;} }
      controller.abort();await active;
      const results=await Promise.allSettled([...bindings.values()].map(b=>b.close()));
      const stopFailure = results.find(r=>r.status!=='fulfilled' || r.value?.ok!==true);
      if(!stopFailure && !unsafeClose && !issue)for(const {area} of preparations.values())if(path.dirname(area)===previewDir)fs.rmSync(area,{recursive:true,force:true});
      preparations.clear();
      if (initialized) deactivateInstalled(); // 同时撤下已正常停机包的职能清单。
      // 未确认撤权时保留单写者锁，避免另一管理器立即接管并重新授权。
      if(held){try{lease.release(unsafeClose);held=false;}catch{return fault('unlock');}}
      if (issue) return issue;
      if (stopFailure) return stopFailure.value ?? fail('binding.close','扩展停止未得到确认');
      if(unsafeClose)return fault('binding.close','扩展关闭未确认，请核对登记和运行记录');
      return {ok:true};
    })();
    return closing;
  }
  function restoreIdle() {
    if(held && !closed && !issue && !unsafeClose && workCount===0) drop();
  }
  function withWrite(operation) {
    return (...args)=>{
      if(issue || closed)return check();
      try { claim();lease.checkpoint(false); } catch(e) { return e.code==='EEXIST'?locked():fault('state.changed'); }
      workCount++;
      const finish=value=>{
        workCount--;
        try { restoreIdle(); return value; }
        catch { return fault('state.changed','写锁状态未确认，请核对操作结果','请保留安装材料，核对登记后再操作。'); }
      };
      const interrupted=error=>{
        workCount--;
        fault('transaction'); // The operation did not return a receipt. Keep the checkpoint busy.
        throw error;
      };
      let result;
      const execute=()=>{
        const target=args[0]?.packId ?? args[1]?.packId;
        if (bindingFailures.has(target)) return bindingFailures.get(target);
        if(foreignBinding(target))return ownedElsewhere();
        return operation(...args);
      };
      try { result=butler.withRegistryWrite ? butler.withRegistryWrite(execute) : execute(); } catch (error) { return interrupted(error); }
      if(result && typeof result.then==='function') return result.then(finish,interrupted);
      return finish(result);
    };
  }
  return {status,prepare,describePrepared,stopOtherBinding,commit:withWrite(commit),remove:withWrite(remove),bind:withWrite(bind),
    resolveInstalled,readCapabilities,changeCapability:withWrite(changeCapability),capabilityPreset:withWrite(capabilityPreset),readReflexGroup,readReflexPanel,
    transferReflex:(action,input)=>action==='import-preset'?withWrite(transferReflex)(action,input):transferReflex(action,input),previewReflex,saveReflexPreset:withWrite(saveReflexPreset),stageReflex:withWrite(stageReflex),
    commitReflex:withWrite(commitReflex),materializeCode:withWrite(materializeCode),close};
}
