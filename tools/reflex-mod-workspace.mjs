/** 离线宿主工作台：导入作者补丁、只读预检、生成不可变模块副本。没有运行时热补丁。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { butlerCanonical } from '../kernel/butler/manifest.js';
import { inspectExtensionDirectory } from './extension-inspect.mjs';
import { inspectReflexMod,planReflexMods,reflexModFailure as fail,reflexHash as hash } from './reflex-mod-contract.mjs';
import { inspectReflexWorkspace } from './reflex-workspace-inspect.mjs';

const inside = (a,b) => {const r=path.relative(a,b);return !r||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);};
function mkdir(dir) { const missing=[];let p=dir;while(!fs.existsSync(p)){missing.push(p);p=path.dirname(p);}plainDirectory(p);for(const d of missing.reverse())fs.mkdirSync(d);plainDirectory(dir); }
function read(file,max=128*1024) {
  plainDirectory(path.dirname(file));const s=fs.lstatSync(file);
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>max)throw Error('file');
  const data=fs.readFileSync(file),t=fs.lstatSync(file);
  if(s.size!==data.length||s.ino!==t.ino||s.mtimeMs!==t.mtimeMs||s.ctimeMs!==t.ctimeMs)throw Error('changed');return data;
}
const write = (file,text) => fs.writeFileSync(file,text,{flag:'wx',mode:0o600,flush:true});

export function createReflexModWorkspace({dir,source}) {
  const root=path.resolve(dir),baseDir=path.resolve(source),lock=path.join(root,'.writer.lock');
  const pending=path.join(root,'current.pending.json'),current=path.join(root,'current.json');
  const owner=JSON.stringify({pid:process.pid,nonce:randomUUID()});let held=false,closed=false,issue=null,saved=null;
  const fault=(code,message)=>{issue=fail(code,message);return structuredClone(issue);};
  try {
    if(inside(root,baseDir)||inside(baseDir,root))throw Error('overlap');
    mkdir(root);write(lock,owner);held=true;
    if(fs.existsSync(path.join(root,'.recovery.lock')))throw Error('lock recovery');
    mkdir(path.join(root,'mods'));mkdir(path.join(root,'generations'));
    if(fs.existsSync(pending)||fs.existsSync(path.join(root,'recovery.pending.json')))throw Error('pending');
    if(fs.existsSync(current))saved=read(current).toString('utf8');
  } catch {fault('workspace.unavailable','工作台被占用、目录重叠或有中断材料；未应用补丁');}
  function guard() {
    if(issue)return structuredClone(issue);if(closed)return fail('workspace.closed','工作台已关闭');
    try { if(!held||read(lock).toString('utf8')!==owner||fs.existsSync(path.join(root,'.recovery.lock'))||fs.existsSync(pending)||fs.existsSync(path.join(root,'recovery.pending.json'))
      ||(saved===null?fs.existsSync(current):read(current).toString('utf8')!==saved))throw Error('ownership');
      return {ok:true};
    }catch{return fault('workspace.changed','工作台记录或写锁变化；保留材料后核对恢复');}
  }
  function inventory() {
    const h=guard();if(!h.ok)return h;
    try {
      plainDirectory(path.join(root,'mods'));
      const files=fs.readdirSync(path.join(root,'mods'));if(files.length>128)throw Error('capacity');
      const mods=files.map(name=>{
        if(!/^[a-f0-9]{64}\.json$/.test(name))throw Error('name');
        const c=inspectReflexMod(JSON.parse(read(path.join(root,'mods',name)).toString('utf8')));
        if(!c.ok||name!==c.digest+'.json')throw Error('digest');return c;
      });
      return {ok:true,mods};
    }catch{return fault('workspace.inventory','补丁库存损坏或发生变化；没有加载代码');}
  }
  function importFile(file) {
    try {
      if(typeof file!=='string'||!path.isAbsolute(file))return fail('source.invalid','选择补丁 JSON 文件的绝对路径');
      return importText(read(file).toString('utf8'));
    }catch{return fail('import.failed','补丁文件读取失败；未启用');}
  }
  function importText(text) {
    const inv=inventory();if(!inv.ok)return inv;
    try {
      if(typeof text!=='string'||Buffer.byteLength(text)>128*1024)return fail('source.size','补丁必须是128KiB以内的JSON文件');
      const c=inspectReflexMod(JSON.parse(text));if(!c.ok)return c;
      const existing=inv.mods.some(m=>m.digest===c.digest);
      if(!existing){if(inv.mods.length>=128)return fail('capacity','补丁库存已满');write(path.join(root,'mods',c.digest+'.json'),butlerCanonical(c.mod));}
      return {ok:true,id:c.mod.id,digest:c.digest,alreadyImported:existing,state:'disabled'};
    }catch{return fail('import.failed','补丁文件读取或保存失败；未启用');}
  }
  function preview(enabled=[]) {
    const inv=inventory();if(!inv.ok)return inv;
    if(!Array.isArray(enabled)||enabled.length>32||enabled.some(d=>typeof d!=='string'||!/^[a-f0-9]{64}$/.test(d))||new Set(enabled).size!==enabled.length)
      return fail('selection.invalid','启用顺序必须是已导入补丁的唯一摘要列表');
    const selected=enabled.map(d=>inv.mods.find(m=>m.digest===d));
    if(selected.some(x=>!x))return fail('selection.missing','所选补丁未导入或已改变');
    const base=inspectExtensionDirectory(baseDir);if(!base.ok)return base;
    const report=planReflexMods(base,selected.map(x=>x.mod));
    return {...report,base,selected};
  }
  function publicReport(p) {const {base,selected,...report}=p;return report;}
  function status() {
    const inv=inventory();if(!inv.ok)return inv;
    try {
      let selected=null;
      if(saved!==null){
        selected=JSON.parse(saved);
        if(Object.keys(selected).sort().join(',')!=='digest,enabled,generation,planDigest,schema'||selected.schema!=='surfcore.reflex-selection/1'
          ||!/^g-[a-f0-9-]{36}$/.test(selected.generation)||!/^[a-f0-9]{64}$/.test(selected.digest)||!/^[a-f0-9]{64}$/.test(selected.planDigest)
          ||!Array.isArray(selected.enabled)||selected.enabled.some(d=>!inv.mods.some(m=>m.digest===d)))throw Error('selection');
        const checked=inspectExtensionDirectory(path.join(root,'generations',selected.generation,'module'));
        if(!checked.ok||checked.digest!==selected.digest)throw Error('candidate');
      }
      const plan=preview(selected?.enabled??[]);
      const currentPlan=plan.ok&&plan.canBuild&&(!selected||plan.digest===selected.planDigest);
      return {ok:plan.ok,state:currentPlan?'ready':'incompatible',liveApplied:false,
        ...(plan.base?.ok?{target:{packId:plan.base.packId,identity:plan.base.identity,baseDigest:plan.base.digest}}:{}),
        ...(!currentPlan&&plan.ok?{error:fail('candidate.outdated','当前候选与原模块或补丁预检不再一致；请重新检查并构建').error}:{}),
        imported:inv.mods.map(m=>({id:m.mod.id,title:m.mod.title,version:m.mod.version,digest:m.digest,
          target:{...m.mod.target},files:m.mod.changes.map(c=>c.path),capabilities:m.mod.capabilities.map(c=>({id:c.id,title:c.title}))})),
        selection:selected,report:publicReport(plan)};
    }catch{return fault('candidate.changed','有效候选副本或选择记录发生变化；不能加载');}
  }
  function build({enabled,expectedPlanDigest,ack}={}) {
    if(ack!==true)return fail('confirmation','需要明确确认当前补丁顺序及预检摘要');
    const p=preview(enabled);if(!p.ok)return publicReport(p);
    if(!p.canBuild)return {...fail('conflict','补丁存在阻断冲突；请查看涉及对象和顺序'),report:publicReport(p)};
    if(expectedPlanDigest!==p.digest)return fail('plan.changed','预检内容或补丁顺序已经变化；请重新检查');
    const generation='g-'+randomUUID(),area=path.join(root,'generations',generation),out=path.join(area,'module');
    try {
      if(fs.readdirSync(path.join(root,'generations')).length>=2048)return fail('capacity','候选记录达到上限；先保留并归档旧材料');
      mkdir(out);
      const files=new Map();
      for(const row of p.base.files){const data=read(path.join(baseDir,row.path),32*1024*1024);if(hash(data)!==row.sha256)throw Error('base changed');files.set(row.path,data);}
      for(const {mod} of [...p.selected].reverse())for(const c of mod.changes){
        const data=files.get(c.path);if(!c.before.includes(data?hash(data):null))throw Error('precondition');
        if(c.content===null)files.delete(c.path);else files.set(c.path,Buffer.from(c.content));
      }
      for(const [rel,data]of files){const target=path.join(out,rel);mkdir(path.dirname(target));write(target,data);}
      const checked=inspectExtensionDirectory(out);if(!checked.ok)return {...checked,retainedGeneration:generation};
      for(const c of new Set(p.selected.flatMap(m=>m.mod.changes.map(c=>c.path)).filter(f=>files.has(f)))){
        if(c.endsWith('.json'))JSON.parse(files.get(c).toString('utf8'));
        else {const r=spawnSync(process.execPath,['--check',path.join(out,c)],{timeout:10000,encoding:'utf8',env:{...process.env,NODE_OPTIONS:''}});
          if(r.status!==0)return {...fail('syntax','补丁后的代码未通过语法检查；旧选择保持不变'),retainedGeneration:generation,
            conflict:{severity:'red',path:c,mods:p.selected.filter(m=>m.mod.changes.some(x=>x.path===c)).map(m=>m.mod.id)}};}
      }
      const again=preview(enabled);if(!again.ok||again.digest!==p.digest)throw Error('inputs changed');
      const text=JSON.stringify({schema:'surfcore.reflex-selection/1',generation,digest:checked.digest,planDigest:p.digest,enabled:[...enabled]});
      write(path.join(area,'selection-record.json'),text);
      write(path.join(area,'candidate.json'),JSON.stringify({schema:'surfcore.reflex-candidate/1',generation,
        digest:checked.digest,baseDigest:p.base.digest,packId:checked.packId}));
      if(saved!==null)write(path.join(area,'previous-selection.json'),saved);
      write(pending,text);fs.renameSync(pending,current);saved=text;
      return {ok:true,state:'candidate-ready',liveApplied:false,generation,directory:out,digest:checked.digest,
        manifestDigest:checked.manifestDigest,report:publicReport(p)};
    }catch{return fs.existsSync(pending)?fault('transaction.interrupted','候选切换中断；保留 pending 和旧副本，核对后恢复')
      :fail('build.failed','候选构建失败；旧选择和原模块保留，未加载补丁代码');}
  }
  /** 只给宿主装配使用：由已保存选择推导路径，不接受外部提交代码目录。 */
  function resolveCandidate({generation,digest}={}) {
    const state=status();if(!state.ok)return state;
    if(state.state!=='ready'||!state.selection)return fail('candidate.unready','先完成当前补丁的预检与构建');
    if(state.selection.generation!==generation||state.selection.digest!==digest)
      return fail('candidate.stale','确认的候选已被替换；刷新后重新选择');
    const base=inspectExtensionDirectory(baseDir);if(!base.ok)return base;
    const directory=path.join(root,'generations',generation,'module'),checked=inspectExtensionDirectory(directory);
    if(!checked.ok||checked.digest!==digest)return fault('candidate.changed','候选代码发生变化，停止应用');
    return {ok:true,directory,generation,digest,identity:checked.identity,packId:checked.packId,
      manifestDigest:checked.manifestDigest,baseDigest:base.digest,enabled:[...state.selection.enabled]};
  }
  /** 允许覆盖原件或同一原件产生的旧补丁版本，拒绝默默覆盖另一版本/未知改动。 */
  function checkInstallation({identity,digest}={}) {
    const h=guard();if(!h.ok)return h;
    const base=inspectExtensionDirectory(baseDir);if(!base.ok)return base;
    if(['publisher','name','version'].some(k=>identity?.[k]!==base.identity[k]))
      return fail('installation.identity','已安装模块与反射弧原版本不符；请由补丁作者适配');
    if(digest===base.digest)return {ok:true};
    try {
      const folder=path.join(root,'generations');plainDirectory(folder);
      const names=fs.readdirSync(folder);if(names.length>2048)throw Error('capacity');
      for(const name of names){
        if(!/^g-[a-f0-9-]{36}$/.test(name))throw Error('name');
        const area=path.join(folder,name);plainDirectory(area);
        const proof=path.join(area,'candidate.json');if(!fs.existsSync(proof))continue;
        const p=JSON.parse(read(proof).toString('utf8'));
        if(p.schema!=='surfcore.reflex-candidate/1'||p.generation!==name)throw Error('proof');
        if(p.digest!==digest||p.baseDigest!==base.digest||p.packId!==base.packId)continue;
        const checked=inspectExtensionDirectory(path.join(area,'module'));
        if(!checked.ok||checked.digest!==digest)throw Error('candidate');
        return {ok:true};
      }
      return fail('installation.unrecognized','当前模块不是该原版或其已记录补丁副本；先核对更新来源，不能直接覆盖');
    }catch{return fail('installation.evidence','补丁来源证据损坏，不能覆盖已安装模块');}
  }
  function recoveryCheck(){
    if(closed||!held)return fail('recovery.ownership','工作台未持有写锁；不能抢占其他进程或恢复旧锁');
    try{if(read(lock).toString('utf8')!==owner||fs.existsSync(path.join(root,'.recovery.lock')))throw Error('owner');}
    catch{return fail('recovery.ownership','写锁归属变化；没有执行恢复');}
    return inspectReflexWorkspace({dir:root,source:baseDir});
  }
  /** 安装字节相同不一定代表唯一全局排列；不能把最新草稿冒充已生效顺序。 */
  function installedSelection({identity,digest}={}){
    const inv=inventory();if(!inv.ok)return inv;
    const base=inspectExtensionDirectory(baseDir);if(!base.ok)return base;
    if(['publisher','name','version'].some(k=>identity?.[k]!==base.identity[k]))
      return fail('installed.version','已安装版本与反射弧原版不同；需要作者适配');
    if(digest===base.digest)return {ok:true,kind:'original',digest,enabled:[],members:[],orderKnown:true,source:'original-bytes'};
    try{
      const folder=path.join(root,'generations');plainDirectory(folder);const names=fs.readdirSync(folder);
      if(names.length>2048)throw Error('capacity');const records=[];
      if(saved!==null)records.push(JSON.parse(saved));
      for(const name of names){
        if(!/^g-[a-f0-9-]{36}$/.test(name))throw Error('generation');
        for(const file of ['selection-record.json','previous-selection.json']){
          const full=path.join(folder,name,file);if(fs.existsSync(full))records.push(JSON.parse(read(full)));
        }
      }
      const orders=new Map();
      for(const record of records){
        if(record?.digest!==digest)continue;
        if(record.schema!=='surfcore.reflex-selection/1'||!/^g-[a-f0-9-]{36}$/.test(record.generation)
          ||!Array.isArray(record.enabled)||record.enabled.length>32||new Set(record.enabled).size!==record.enabled.length)throw Error('record');
        const mods=record.enabled.map(d=>inv.mods.find(m=>m.digest===d)?.mod);if(mods.some(m=>!m))throw Error('missing');
        const plan=planReflexMods(base,mods),candidate=inspectExtensionDirectory(path.join(folder,record.generation,'module'));
        if(!plan.ok||!plan.canBuild||plan.digest!==record.planDigest||!candidate.ok||candidate.digest!==digest)throw Error('proof');
        orders.set(JSON.stringify(record.enabled),record.enabled);
      }
      if(!orders.size)return fail('installed.evidence-missing','已安装代码缺少可核验的补丁排列记录；不要把当前草稿当作已启用');
      const variants=[...orders.values()],memberSets=new Set(variants.map(v=>JSON.stringify([...v].sort())));
      return {ok:true,kind:'patched',digest,orderKnown:variants.length===1,enabled:variants.length===1?variants[0]:null,
        members:memberSets.size===1?[...variants[0]].sort():null,equivalentOrders:variants.length,source:'verified-code-candidates'};
    }catch{return fail('installed.evidence-invalid','已安装补丁来源或排列证据损坏；保留代码并核对记录');}
  }
  function recover({choice,expectedDigest,ack}={}){
    if(ack!==true)return fail('recovery.confirmation','先检查恢复选项，再明确确认恢复目标');
    const checked=recoveryCheck();if(!checked.ok)return checked;
    if(checked.digest!==expectedDigest)return fail('recovery.stale','现场已变化；重新检查，不沿用旧恢复确认');
    const selected=checked.choices.find(c=>c.id===choice&&c.valid);
    if(!selected)return fail('recovery.choice','所选版本无法验证；选其他有效候选或清空候选选择');
    const recoveryRoot=path.join(root,'recoveries'),marker=path.join(root,'recovery.pending.json');
    let area;
    try{
      mkdir(recoveryRoot);if(fs.readdirSync(recoveryRoot).length>=256)return fail('recovery.capacity','恢复记录达到上限，先保留并归档');
      area=path.join(recoveryRoot,'r-'+randomUUID());mkdir(area);
      for(const name of ['current.json','current.pending.json','recovery.pending.json']){
        const file=path.join(root,name);if(fs.existsSync(file))write(path.join(area,'before-'+name),read(file));
      }
      const intent=path.join(area,'intent.json');write(intent,JSON.stringify({schema:'surfcore.reflex-recovery/1',
        choice,evidenceDigest:checked.digest,selection:selected.selection,at:Date.now()}));
      // 再次中断也留marker；下次仍需重新检查并明确选择，不自动续写。
      const staged=path.join(area,'marker.json');write(staged,read(intent));fs.renameSync(staged,marker);
      if(selected.selection){const next=path.join(area,'selection.json');write(next,JSON.stringify(selected.selection));fs.renameSync(next,current);}
      else if(fs.existsSync(current))fs.renameSync(current,path.join(area,'removed-current.json'));
      if(fs.existsSync(pending))fs.renameSync(pending,path.join(area,'removed-pending.json'));
      const verified=inspectReflexWorkspace({dir:root,source:baseDir});
      if(!verified.ok||verified.pending||verified.choices.some(c=>c.id==='current'&&!c.valid))throw Error('verification');
      write(path.join(area,'done.json'),JSON.stringify({ok:true,choice,enabled:false,codeApplied:false}));
      fs.renameSync(marker,path.join(area,'completed-marker.json'));
      saved=fs.existsSync(current)?read(current).toString('utf8'):null;issue=null;
      return {ok:true,state:'selection-recovered',choice,retainedEvidence:area,codeApplied:false,liveApplied:false,
        hint:'工作台选择已恢复，原版与补丁均保留；安装代码没有改变，需要重新确认应用'};
    }catch{return {...fault('recovery.interrupted','恢复未完成；证据与恢复标记已保留，重新检查后再选择'),retainedEvidence:area};}
  }
  function close(){
    if(closed)return {ok:true};
    try{if(held){if(read(lock).toString('utf8')!==owner)throw Error('owner');fs.unlinkSync(lock);held=false;}closed=true;return {ok:true};}
    catch{return fail('close.failed','工作台写锁未能释放；不要强行重复打开');}
  }
  return {importFile,importText,preview:enabled=>publicReport(preview(enabled)),build,status,resolveCandidate,checkInstallation,installedSelection,recoveryCheck,recover,close};
}
