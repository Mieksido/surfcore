/** 工作台维护的只读盘查：不执行补丁，不获取或删除写锁。 */
import fs from 'node:fs';
import path from 'node:path';
import {plainDirectory} from '../kernel/store/snapshot-files.js';
import {fileDigest} from '../kernel/store/snapshots.js';
import {localModelPath} from '../kernel/local-models/artifact.js';
import {inspectExtensionDirectory} from './extension-inspect.mjs';
import {inspectReflexMod,planReflexMods,reflexHash,reflexModFailure as fail} from './reflex-mod-contract.mjs';

export function readReflexMaintenanceFile(file,max=128*1024){
 plainDirectory(path.dirname(file));const a=fs.lstatSync(file);
 if(!a.isFile()||a.isSymbolicLink()||a.nlink!==1||a.size>max)throw Error('file');
 const data=fs.readFileSync(file),b=fs.lstatSync(file);
 if(a.ino!==b.ino||a.size!==data.length||a.mtimeMs!==b.mtimeMs||a.ctimeMs!==b.ctimeMs)throw Error('changed');return data;
}
function footprint(root){
 const rows=[];let size=0,count=0;const names=new Set();
 function walk(dir,prefix='',depth=0){
  plainDirectory(dir);if(depth>32)throw Error('depth');
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
   if(!prefix&&entry.name==='.writer.lock')continue;
   const rel=prefix+entry.name,key=rel.normalize('NFC').toLowerCase(),file=path.join(dir,entry.name);
   if(!localModelPath(rel)||names.has(key)||++count>50000)throw Error('path');names.add(key);
   if(entry.isDirectory()){rows.push({path:rel,directory:true});walk(file,rel+'/',depth+1);continue;}
   const a=fs.lstatSync(file);if(!a.isFile()||a.isSymbolicLink()||a.nlink!==1||(size+=a.size)>8*1024**3)throw Error('file');
   const hash=fileDigest(file),b=fs.lstatSync(file);
   if(a.ino!==b.ino||a.size!==b.size||a.mtimeMs!==b.mtimeMs||a.ctimeMs!==b.ctimeMs)throw Error('changed');
   rows.push({path:rel,bytes:a.size,hash});
  }
 }
 walk(root);return rows.sort((a,b)=>a.path.localeCompare(b.path));
}
export function inspectReflexWorkspace({dir,source}){
 try{
  const root=path.resolve(dir),before=footprint(root),base=inspectExtensionDirectory(source);if(!base.ok)return base;
  plainDirectory(path.join(root,'mods'));const names=fs.readdirSync(path.join(root,'mods'));
  if(names.length>128)throw Error('capacity');
  const mods=names.map(name=>{
   if(!/^[a-f0-9]{64}\.json$/.test(name))throw Error('name');
   const mod=inspectReflexMod(JSON.parse(readReflexMaintenanceFile(path.join(root,'mods',name))));
   if(!mod.ok||mod.digest+'.json'!==name)throw Error('mod');return mod;
  });
  const choices=[{id:'empty',valid:true,selection:null,meaning:'清空候选选择，保留原版、全部补丁和历史副本'}];
  for(const [id,name]of [['current','current.json'],['pending','current.pending.json']]){
   if(!fs.existsSync(path.join(root,name)))continue;
   try{
    const selection=JSON.parse(readReflexMaintenanceFile(path.join(root,name)));
    if(Object.keys(selection).sort().join(',')!=='digest,enabled,generation,planDigest,schema'
     ||selection.schema!=='surfcore.reflex-selection/1'||!/^g-[a-f0-9-]{36}$/.test(selection.generation)
     ||!/^[a-f0-9]{64}$/.test(selection.digest)||!/^[a-f0-9]{64}$/.test(selection.planDigest)
     ||!Array.isArray(selection.enabled)||selection.enabled.length>32||new Set(selection.enabled).size!==selection.enabled.length)throw Error('selection');
    const inputs=selection.enabled.map(d=>mods.find(m=>m.digest===d)?.mod);if(inputs.some(x=>!x))throw Error('missing');
    const plan=planReflexMods(base,inputs),candidate=inspectExtensionDirectory(path.join(root,'generations',selection.generation,'module'));
    if(!plan.ok||!plan.canBuild||plan.digest!==selection.planDigest||!candidate.ok||candidate.digest!==selection.digest)throw Error('candidate');
    choices.push({id,valid:true,selection,meaning:id==='current'?'保留最后提交的候选选择':'完成中断前准备好的候选选择'});
   }catch{choices.push({id,valid:false,reason:'选择记录、候选代码或补丁来源未通过校验'});}
  }
  const after=footprint(root),again=inspectExtensionDirectory(source);
  if(JSON.stringify(before)!==JSON.stringify(after)||!again.ok||again.digest!==base.digest)throw Error('changed');
  const pending=fs.existsSync(path.join(root,'current.pending.json')),recovering=fs.existsSync(path.join(root,'recovery.pending.json'));
  const healthy=!pending&&!recovering&&!fs.existsSync(path.join(root,'.recovery.lock'))&&!choices.some(c=>c.id==='current'&&!c.valid);
  return {ok:true,state:healthy?'checked':'recovery-required',baseDigest:base.digest,packId:base.packId,
   digest:reflexHash(JSON.stringify({files:before,baseDigest:base.digest})),pending,recovering,choices,
   imported:mods.length,executesCode:false};
 }catch{return fail('recovery.inspect','工作台文件、库存或原版未通过完整检查；保留原件，使用完整备份修复');}
}
