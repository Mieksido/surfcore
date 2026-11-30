/** Materialize user tools on top of an already verified module or reflex generation. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { fileDigest } from '../kernel/store/snapshots.js';
import { inspectExtensionDirectory, extensionFailure as fail, EXTENSION_LIMITS } from './extension-inspect.mjs';
import { inspectTool, toolLayout } from './capability-tool.mjs';

import {applySettings, disabledCapabilities, profileProtocol} from './capability-settings.mjs';

export const toolProtocol='surfcore.capability-tools/1';
const hash = value=>createHash('sha256').update(value).digest('hex');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const folder='user-capability-tools';

// Older native adapters may act locally without crossing transport. Host gates can always veto
// an already gated call. A changed native level or disabled local action needs a native boundary.
function nativeConflicts(base, settings) {
  if (base.pack.capabilitySettings === profileProtocol) return [];
  const disabled = disabledCapabilities(base.pack, settings);
  return base.manifest.capabilities.filter(({id,gate}) => {
    if (base.assembly?.nativeEntries?.includes(id)) return false;
    if (disabled.has(id)) return gate.level === 3;
    return settings[id] && settings[id].level !== gate.level;
  }).map(cap => cap.id);
}
function enabledCounts(checked, disabled) {
  const counts = {...checked.counts};
  for (const cap of checked.manifest.capabilities) {
    if (disabled.has(cap.id)) counts[cap.gate.level]--;
  }
  return counts;
}
function inventory(root) {
  plainDirectory(root);
  const files=[];
  function walk(dir,prefix,depth){
    if(depth>24)throw Error('depth');
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const name=prefix+entry.name,file=path.join(dir,entry.name);
      if(entry.isDirectory()){plainDirectory(file);walk(file,name+'/',depth+1);continue;}
      const st=fs.lstatSync(file);
      if(!entry.isFile()||st.nlink!==1||files.length>=EXTENSION_LIMITS.maxEntries)throw Error('material');
      files.push({name,bytes:st.size,sha256:fileDigest(file)});
    }
  }
  walk(root,'',0);
  files.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  return {files,digest:hash(JSON.stringify(files))};
}
export function storeTool(ops,source){
  const id=randomUUID(),root=path.join(ops,'tool-'+id);
  const digest=inventory(source).digest;
  fs.renameSync(source,root);
  return {id,digest};
}
function verifiedMaterial(ops,material){
  if(!uuid.test(material.id))throw Error('tool reference');
  const root=path.join(ops,'tool-'+material.id);
  const {files,digest}=inventory(root);
  if(digest!==material.digest)throw Error('changed tool');
  return {root,files,layout:toolLayout(files)};
}
function readDeclarations(root,files,layout,module){
  const bytes=fs.readFileSync(path.join(root,'capability-tool.json'));
  if(hash(bytes)!==files.find(f=>f.name==='capability-tool.json')?.sha256)throw Error('tool descriptor');
  const inspected=inspectTool(root,layout,module,bytes);
  if(!inspected.ok)return inspected;
  return {ok:true,tools:JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')).tools};
}
// Validate original declarations before applying the owner's settings or any code overlays.
export function inspectStoredToolCapabilities(ops, base, materials) {
  const manifest = {...base.manifest, capabilities: [...base.manifest.capabilities]};
  try {
    for (const material of materials) {
      const {root, files, layout} = verifiedMaterial(ops, material);
      if (!layout.ok) return layout;
      const declarations = readDeclarations(root, files, layout, {...base, manifest});
      if (!declarations.ok) return declarations;
      manifest.capabilities.push(...declarations.tools.map(item => item.capability));
    }
    return {ok: true, capabilities: manifest.capabilities};
  } catch {
    return fail('tool.material', '无法核对已安装的能力工具，请检查本机保存的工具材料。');
  }
}
export function buildTools(ops,row,source,base,materials,settings=row.toolOverlay?.settings??{}){
  if(!base.ok)return base;
  const managing=Object.keys(settings).length>0 || Boolean(base.pack.capabilityDefaultDisabled?.length);
  if(base.files.some(f=>f.path.toLowerCase()===folder||f.path.toLowerCase().startsWith(folder+'/')))
    return fail('tool.reserved','模块文件与用户能力工具目录冲突');
  const generation=randomUUID(),directory=path.join(ops,'capabilities-'+generation,'module');
  let keep=false;
  try{
    fs.mkdirSync(directory,{recursive:true});
    const expected=new Map(),dispatch=[],manifest=structuredClone(base.manifest);
    const effectiveSettings = {...settings};
    function copy(file,rel,digest){
      const target=path.join(directory,rel);
      fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);expected.set(rel,digest);
    }
    function put(rel,data){
      const target = path.join(directory,rel);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      const text = JSON.stringify(data);
      fs.writeFileSync(target,text,{flag:'wx',flush:true});
      expected.set(rel,hash(text));
    }
    for(const f of base.files)if(f.path!=='capabilities.json')copy(path.join(source,f.path),f.path,f.sha256);
    for(const material of materials){
      const {root,files,layout}=verifiedMaterial(ops,material);
      if(!layout.ok)return layout;
      for(const f of files)copy(path.join(root,f.name),`${folder}/${material.id}/${f.name}`,f.sha256);
      const copied=path.join(directory,folder,material.id);
      const declarations=readDeclarations(copied,files,layout,{...base,manifest});
      if(!declarations.ok)return declarations;
      for(const item of declarations.tools){
        manifest.capabilities.push(item.capability);
        const id = item.capability.id;
        const setting = effectiveSettings[id];
        if (setting?.level === 1 && setting.policy === undefined && item.levelOnePolicy) {
          effectiveSettings[id] = {...setting, policy:item.levelOnePolicy};
        }
        dispatch.push({id:item.capability.id,implementation:`${material.id}/${item.implementation}`});
      }
    }
    const applied=applySettings(manifest,effectiveSettings);
    if(!applied.ok)return fail(applied.code,applied.message,applied.hint);
    const disabled = [...disabledCapabilities(base.pack, settings)].sort();
    put(folder+'/index.json',{schema:toolProtocol,tools:dispatch,...(managing?{disabled}:{})});
    put('capabilities.json',manifest);
    const checked=inspectExtensionDirectory(directory);
    if(!checked.ok)return checked;
    if(checked.files.length!==expected.size||checked.files.some(f=>expected.get(f.path)!==f.sha256))throw Error('changed copy');
    keep=true;
    return {ok:true,row:{...row,digest:checked.digest,manifestDigest:checked.manifestDigest,counts:checked.counts,routes:checked.routes,bytes:checked.bytes,
      nativeControlConflicts:nativeConflicts(base,settings),enabledCounts:enabledCounts(checked,new Set(disabled)),
      toolOverlay:{generation,parentDigest:base.digest,parentManifestDigest:base.manifestDigest,materials,settings:effectiveSettings}}};
  }catch{return fail('tool.material','能力工具材料无法复核，当前安装仍可核对');}
  finally{if(!keep)fs.rmSync(path.dirname(directory),{recursive:true,force:true});}
}
export function resolveTools(ops,row,parent){
  const overlay=row.toolOverlay;
  if(!uuid.test(overlay.generation)||!Array.isArray(overlay.materials))throw Error('overlay');
  const directory=path.join(ops,'capabilities-'+overlay.generation,'module');
  const effective=inspectExtensionDirectory(directory);
  if(!effective.ok||effective.digest!==row.digest||effective.manifestDigest!==row.manifestDigest||effective.packId!==row.packId)throw Error('overlay changed');
  // Read the same generation index that the adapter uses at execution time.
  const indexPath = folder + '/index.json';
  const data = fs.readFileSync(path.join(directory,indexPath));
  if (hash(data) !== effective.files.find(f => f.path === indexPath)?.sha256) throw Error('tool index changed');
  const index = JSON.parse(data);
  const disabled = disabledCapabilities(effective.pack,overlay.settings ?? {});
  const ids = index.disabled ?? effective.pack.capabilityDefaultDisabled ?? [];
  if (index.schema !== toolProtocol || !Array.isArray(ids) || ids.length !== disabled.size ||
      new Set(ids).size !== ids.length || ids.some(id => !disabled.has(id))) throw Error('disabled capability mismatch');
  effective.nativeControlConflicts = nativeConflicts(parent.effective,overlay.settings ?? {});
  effective.enabledCounts = enabledCounts(effective,disabled);
  return {...parent,parentDirectory:parent.directory,parentEffective:parent.effective,directory,effective};
}
