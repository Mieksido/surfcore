/** 宿主装配文件：保留作者原包，以真实覆盖后的代码作为模块入口。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { inspectExtensionDirectory, extensionFailure as fail } from './extension-inspect.mjs';
import { REFLEX_BUNDLE_FILE } from './reflex-bundle-contract.mjs';
import { resolveTools, inspectStoredToolCapabilities } from './capability-tool-generation.mjs';
import { readUserReflex } from './reflex-user-bundle.mjs';

export const REFLEX_CONFIG_FILE='reflex-config.json';

export function verifyInstalledArtifact(row,packsDir,ops) {
  if(!row || !/^[a-z][a-z0-9_-]{1,31}$/.test(row.identity?.name??''))throw Error('row');
  const matches=c=>c.ok&&c.packId===row.packId&&['publisher','name','version'].every(k=>c.identity[k]===row.identity[k]);
  const baseDirectory=path.join(packsDir,row.identity.name);
  const original=inspectExtensionDirectory(baseDirectory);
  const parentDigest=row.toolOverlay?row.toolOverlay.parentDigest:row.digest;
  const parentManifestDigest=row.toolOverlay?row.toolOverlay.parentManifestDigest:row.manifestDigest;
  if(!matches(original)||original.digest!==(row.baseDigest??parentDigest))throw Error('baseline');
  if(row.toolOverlay){
    const overlay=row.toolOverlay;
    const declarations = inspectStoredToolCapabilities(ops, original, overlay.materials);
    if (!declarations.ok) throw Error('invalid installed tool declarations');
    original.registeredCapabilities = declarations.capabilities;
  }
  const catalog=readUserReflex(original,row.userReflex,ops),{base}=catalog;
  let directory=baseDirectory, effective=original;
  if(row.generation!==undefined){
    if(typeof row.generation!=='string'||!/^reflex-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(row.generation)
      ||!row.baseDigest||catalog.stale||row.reflexGroup?.state!=='applied'||row.reflexGroup.bundleDigest!==base.reflexBundle?.digest)throw Error('generation');
    directory=path.join(ops,row.generation,'module');
    effective=inspectExtensionDirectory(directory);
  }else if(row.baseDigest!==undefined||row.reflexGroup?.state==='applied')throw Error('missing generation');
  if(!matches(effective)||effective.digest!==parentDigest||effective.manifestDigest!==parentManifestDigest)throw Error('effective');
  const parent={...catalog,baseDirectory,effective,directory};
  return row.toolOverlay?resolveTools(ops,row,parent):parent;
}

// Call only with directories newly allocated by this operation, before its transaction starts.
export function discardUncommittedGenerations(ops, names, result) {
  try {
    for (const name of names) {
      if (!/^(?:reflex|capabilities)-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name)) throw Error('generation');
      const area = path.resolve(ops, name);
      if (path.dirname(area) !== path.resolve(ops)) throw Error('directory');
      plainDirectory(area);
      if (fs.existsSync(path.join(area,'intent.json'))) throw Error('transaction');
      fs.rmSync(area,{recursive:true});
    }
    return result;
  } catch {
    return fail('generation.cleanup','本次临时副本未能清理，请核对宿主的 operations 目录','保留当前安装记录与事务材料');
  }
}
export function buildReflexGeneration({ops,source,base,plan}){
  if(!plan.ok)return plan;
  if(fs.readdirSync(ops).length>=2048)return fail('capacity','模块代码版本记录达到上限，请先备份归档');
  const generation='reflex-'+randomUUID(), area=path.join(ops,generation), directory=path.join(area,'module');
  const changes=new Map();
  for(const arc of [...plan.enabled].reverse())for(const c of arc.changes)changes.set(c.path,c.content);
  const put=(rel,data)=>{
    const file=path.join(directory,rel);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data,{flag:'wx',mode:0o600,flush:true});
  };
  try{
    plainDirectory(ops);fs.mkdirSync(area);
  } catch {return fail('reflex.build','未能创建反射弧临时目录');}
  function build() {
    fs.mkdirSync(directory);
    for(const f of base.files){
      if([REFLEX_BUNDLE_FILE,REFLEX_CONFIG_FILE,'pack.json','capabilities.json'].includes(f.path)||changes.has(f.path))continue;
      const target = path.join(directory,f.path);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.copyFileSync(path.join(source,f.path),target,fs.constants.COPYFILE_EXCL);
      const fd=fs.openSync(target,'r+');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
    for(const [p,c] of changes)if(c!==null)put(p,c);
    const {reflexBundle,...pack}=base.pack;
    put('pack.json',JSON.stringify(pack));
    put('capabilities.json',JSON.stringify(plan.manifest));
    put(REFLEX_CONFIG_FILE,JSON.stringify({schema:'surfcore.reflex-config/1',generation,
      arcs:plan.selection.filter(s=>s.enabled)}));
    const checked=inspectExtensionDirectory(directory), before=inspectExtensionDirectory(source);
    if(!checked.ok)return checked;
    if(!before.ok||before.digest!==base.digest||checked.packId!==base.packId)
      return fail('reflex.source-changed','生成期间原包发生变化，未应用反射弧');
    const originals=new Map(base.files.map(f=>[f.path,f.sha256]));
    if(checked.files.some(f=>originals.has(f.path)&&!changes.has(f.path)
      &&!['pack.json','capabilities.json',REFLEX_CONFIG_FILE].includes(f.path)&&f.sha256!==originals.get(f.path)))
      return fail('reflex.source-changed','生成文件与原包不一致，未应用反射弧');
    const deadline=Date.now()+10_000;
    for(const [name,content] of changes)if(content!==null){
      if(name.endsWith('.json')){
        try{JSON.parse(content);}catch{return syntaxFailure(name);}
      }else{
        const remaining=deadline-Date.now();
        if(remaining<=0)return fail('reflex.check-timeout','反射弧语法检查超时，未应用配置');
        const result=spawnSync(process.execPath,['--check',path.join(directory,name)],{
          cwd:directory,env:{...process.env,NODE_OPTIONS:'',NODE_COMPILE_CACHE:'',ELECTRON_RUN_AS_NODE:'1'},
          stdio:'ignore',windowsHide:true,timeout:Math.min(remaining,5000)});
        if(result.error)return fail('reflex.check-unavailable','无法完成反射弧 JavaScript 语法检查，未应用配置');
        if(result.status!==0)return syntaxFailure(name);
      }
    }
    return {ok:true,generation,checked};
  }
  let result;
  try { result = build(); }
  catch { result = fail('reflex.build','反射弧代码副本没有建成，现有版本保持原样'); }
  return result.ok ? result : discardUncommittedGenerations(ops,[generation],result);
}
function syntaxFailure(path){
  return {...fail('reflex.syntax','反射弧覆盖文件未通过语法检查','请作者修正文件，或关闭覆盖该文件的反射弧后重试'),file:path};
}
