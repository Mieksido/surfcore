/** Portable documents carry module materials and selection data. */
import { butlerDigest } from '../kernel/butler/manifest.js';
import { extensionFailure as fail } from './extension-inspect.mjs';
import { combined } from './reflex-user-bundle.mjs';
const schema='surfcore.reflex-preset/1';
const limit=2*1024*1024;
const fields=(v,names)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
const ids=list=>Array.isArray(list)&&list.length<=32&&list.every(id=>typeof id==='string')&&new Set(list).size===list.length;
const invalid=()=>fail('reflex.transfer-format','预设文件的结构、来源或反射弧材料不完整');
function document(value,cap){
  const text=JSON.stringify(value);
  return Buffer.byteLength(text)<=cap?{ok:true,text}:fail('reflex.transfer-capacity','文件超过格式容量，请拆分反射弧或精简配置');
}
export function makeReflexTransfer(action,catalog,input){
  const {original,base,user,stale}=catalog;
  if(stale)return fail('reflex.preset-stale','请先核对旧版本的反射弧材料');
  const target={packId:original.packId,baseDigest:original.digest};
  if(action==='export-arcs'){
    const {arcIds}=input;
    if(!ids(arcIds)||!arcIds.length)return invalid();
    const byId=new Map(base.reflexBundle.bundle.arcs.map(a=>[a.id,a]));
    if(arcIds.some(id=>!byId.has(id)))return invalid();
    return document({schema:'surfcore.reflex-import/1',target,arcs:arcIds.map(id=>byId.get(id))},128*1024);
  }
  const excluded=user?.excluded??[];
  const arcs=[...original.reflexBundle.bundle.arcs.filter(a=>!excluded.includes(a.id)),...(user?.arcs??[])];
  return document({schema,target,name:input.name,excluded,arcs,selection:input.selection},limit);
}
export function unpackReflexPreset(original,text){
  if(typeof text!=='string')return invalid();
  if(Buffer.byteLength(text)>limit)return fail('reflex.transfer-capacity','预设文件超过 2 MiB');
  let v;
  try{v=JSON.parse(text);}catch{return invalid();}
  if(!fields(v,['schema','target','name','excluded','arcs','selection'])||v.schema!==schema||typeof v.name!=='string'
    ||!fields(v.target,['packId','baseDigest'])||!ids(v.excluded)||!Array.isArray(v.arcs)||!ids(v.arcs.map(a=>a?.id)))return invalid();
  if(v.target.packId!==original.packId||v.target.baseDigest!==original.digest)return fail('reflex.import-target','预设不属于当前模块原版');
  const activeOriginals=original.reflexBundle.bundle.arcs.filter(a=>!v.excluded.includes(a.id));
  const byId=new Map(v.arcs.map(a=>[a.id,a]));
  if(activeOriginals.some(a=>!byId.has(a.id)||butlerDigest(a)!==butlerDigest(byId.get(a.id))))return invalid();
  const originals=new Set(activeOriginals.map(a=>a.id));
  const arcs=v.arcs.filter(a=>!originals.has(a.id));
  const bundle=combined(original,arcs,v.excluded);
  if(!bundle.ok)return bundle;
  return {ok:true,base:{...original,reflexBundle:bundle},selection:v.selection,arcs,excluded:v.excluded};
}
