/** 用户补丁独立留存；只组合声明，不执行模块代码，不改作者原包。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { butlerDigest } from '../kernel/butler/manifest.js';
import { inspectReflexBundle, defaultReflexSelection } from './reflex-bundle-contract.mjs';
import { extensionFailure as fail } from './extension-inspect.mjs';

const schema='surfcore.reflex-import/1', limit=128*1024;
const fields=(v,names)=>v&&typeof v==='object'&&!Array.isArray(v)
  &&Object.keys(v).sort().join(',')===names.sort().join(',');
const shape=v=>fields(v,['schema','target','arcs',...(Object.hasOwn(v??{},'excluded')?['excluded']:[])])&&v.schema===schema
  &&fields(v.target,['packId','baseDigest'])&&typeof v.target.packId==='string'
  &&/^[a-f0-9]{64}$/.test(v.target.baseDigest)&&Array.isArray(v.arcs)&&v.arcs.length<=32
  &&(v.excluded===undefined||Array.isArray(v.excluded)&&v.excluded.length<=32
    &&v.excluded.every(id=>typeof id==='string')&&new Set(v.excluded).size===v.excluded.length)
  &&Buffer.byteLength(JSON.stringify(v))<=limit;
const context=b=>({identity:b.identity,manifest:b.manifest,registeredCapabilities:b.registeredCapabilities,files:b.files,entry:b.pack.entry});
export function combined(base,arcs,excluded=[]){
  const original=base.reflexBundle?.bundle.arcs??[];
  if(excluded.some(id=>!original.some(a=>a.id===id)))return fail('reflex.remove-selection','移除记录与模块版本不匹配');
  const bundle={schema:'surfcore.reflex-bundle/1',arcs:[...original.filter(a=>!excluded.includes(a.id)),...arcs]
    .map(a=>({...a,conflicts:Array.isArray(a.conflicts)?a.conflicts.filter(id=>!excluded.includes(id)||arcs.some(item=>item.id===id)):a.conflicts}))};
  if(Buffer.byteLength(JSON.stringify(bundle))>limit)return fail('reflex.import-capacity','本模块全部反射弧超过 128 KiB，请精简后导入');
  return inspectReflexBundle(bundle,{...context(base),validateDefaults:false});
}
export function readUserReflex(base,reference,ops){
  // An installation can start with an empty author catalog and accept its first user arc later.
  if(!base.reflexBundle){
    const empty=combined(base,[]);
    if(!empty.ok)throw Error('invalid empty reflex catalog');
    base={...base,reflexBundle:empty};
  }
  if(!reference)return {base,original:base,user:null,stale:false};
  if(!fields(reference,['generation','digest','baseDigest'])
    ||!/^user-reflex-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(reference.generation))throw Error('user reference');
  const area=path.join(ops,reference.generation),file=path.join(area,'bundle.json');
  plainDirectory(area);const st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>limit)throw Error('user file');
  const user=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!shape(user)||butlerDigest(user)!==reference.digest||user.target.packId!==base.packId
    ||user.target.baseDigest!==reference.baseDigest)throw Error('user digest');
  const stale=user.target.baseDigest!==base.digest;
  if(stale)return {base,original:base,user,stale};
  const bundle=combined(base,user.arcs,user.excluded);if(!bundle.ok)throw Error('user bundle');
  return {base:{...base,reflexBundle:bundle},original:base,user,stale};
}

/** 新导入条目先关闭；用户在同一分组启用后才参与真实文件覆盖。 */
export function prepareUserReflex({original,row,user,stale,input,action,ops}){
  try{
    let arcs=user?.arcs??[],excluded=user?.excluded??[];
    if(action==='import-arcs'){
      if(stale)return fail('reflex.import-stale','已有用户补丁属于旧模块，请先移除旧补丁并保留原文件，再导入适配新版的文件');
      if(typeof input.text!=='string'||Buffer.byteLength(input.text)>limit)return fail('reflex.import-format','反射弧文件须为 128 KiB 内的 JSON');
      const incoming=JSON.parse(input.text);
      if(!shape(incoming)||incoming.excluded!==undefined||!incoming.arcs.length||incoming.arcs.some(a=>!a||typeof a.enabled!=='boolean'))
        return fail('reflex.import-format','反射弧文件不符合 surfcore.reflex-import/1 合同');
      if(incoming.target.packId!==original.packId||incoming.target.baseDigest!==original.digest)
        return fail('reflex.import-target','补丁的目标模块或原包摘要不匹配，请作者适配当前版本');
      arcs=[...arcs,...incoming.arcs.map(a=>({...a,enabled:false}))];
    }else{
      const ids=input.arcIds;
      const developer=original.reflexBundle?.bundle.arcs??[];
      if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>
        !arcs.some(a=>a.id===id)&&!developer.some(a=>a.id===id&&!excluded.includes(id))&&!(stale&&excluded.includes(id))))
        return fail('reflex.remove-selection','只能移除当前分组已有的反射弧');
      arcs=arcs.filter(a=>!ids.includes(a.id));
      excluded=stale?excluded.filter(id=>!ids.includes(id)):[...new Set([...excluded,...ids.filter(id=>developer.some(a=>a.id===id))])];
      if(stale&&(arcs.length||excluded.length))return fail('reflex.import-stale','旧版用户补丁须全部移除后才能重新适配；原文件仍会保留');
    }
    const result=combined(original,arcs,excluded);if(!result.ok)return result;
    const previous=new Map(row.reflexGroup.selection.map(s=>[s.id,s]));
    const defaults=defaultReflexSelection(result.bundle);
    // 按用户既有优先级保留选择，新条目追加；升级后不猜测旧参数如何迁移。
    const all=new Map(defaults.map(s=>[s.id,s]));
    const selection=stale?defaults:[...row.reflexGroup.selection.filter(s=>all.has(s.id)),...defaults.filter(s=>!previous.has(s.id))];
    if(!arcs.length&&!excluded.length)return {ok:true,base:original,selection,userReflex:null};
    const archived=archiveUserReflex(original,arcs,excluded,ops);
    if(!archived.ok)return archived;
    return {ok:true,base:{...original,reflexBundle:result},selection,userReflex:archived.reference};
  }catch{return fail('reflex.import-format','反射弧文件格式错误或无法留存，现有配置未变');}
}

export function archiveUserReflex(original,arcs,excluded,ops){
  if(!arcs.length&&!excluded.length)return {ok:true,reference:null};
  const stored={schema,target:{packId:original.packId,baseDigest:original.digest},arcs,...(excluded.length?{excluded}:{})};
  const text=JSON.stringify(stored);
  if(Buffer.byteLength(text)>limit)return fail('reflex.import-capacity','用户反射弧及移除记录超过 128 KiB');
  const digest=butlerDigest(stored);
  if(fs.readdirSync(ops).length>=2048)return fail('capacity','补丁留存数量达到上限，请先备份归档');
  const generation='user-reflex-'+randomUUID(),area=path.join(ops,generation);
  plainDirectory(ops);fs.mkdirSync(area);
  fs.writeFileSync(path.join(area,'bundle.json'),text,{flag:'wx',mode:0o600,flush:true});
  return {ok:true,reference:{generation,digest,baseDigest:original.digest}};
}
