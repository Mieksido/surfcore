/** 原宿主的反射弧管理入口；模块业务代码始终留在模块目录。 */
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {plainDirectory} from '../kernel/store/snapshot-files.js';
import {inspectExtensionDirectory} from './extension-inspect.mjs';
import {createReflexModWorkspace} from './reflex-mod-workspace.mjs';
import {createReflexModApplication} from './reflex-mod-application.mjs';
import {reflexModFailure as fail,reflexHash} from './reflex-mod-contract.mjs';
import {explainReflexConflicts} from './reflex-mod-feedback.mjs';

function mkdir(dir){const missing=[];let parent=dir;while(!fs.existsSync(parent)){missing.push(parent);parent=path.dirname(parent);}
 plainDirectory(parent);for(const p of missing.reverse())fs.mkdirSync(p);plainDirectory(dir);}
function read(file){plainDirectory(path.dirname(file));const s=fs.lstatSync(file);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>4096)throw Error('file');return JSON.parse(fs.readFileSync(file,'utf8'));}

export function createReflexModManagement({dir,installer,management}){
 const root=path.resolve(dir),handles=new Map(),lock=path.join(root,'.writer.lock');
 const owner=JSON.stringify({pid:process.pid,nonce:randomUUID(),purpose:'reflex-management'});
 let closed=false,active=null,held=false;
 function claim(){
  plainDirectory(root);
  if(!held){fs.writeFileSync(lock,owner,{flag:'wx',mode:0o600,flush:true});held=true;}
  if(fs.existsSync(path.join(root,'.recovery.lock')))throw Error('lock recovery');
  if(JSON.stringify(read(lock))!==owner)throw Error('lock');
 }
 // 身份由已安装清单确定；目录使用摘要，不能给发布人另加一套命名限制。
 const valid=id=>typeof id==='string'&&id.length>0&&id.length<=129&&id.trim()===id&&id.includes('/');
 function lookup(packId){const state=installer.status();if(!state.ok)return state;
  const row=state.packages.find(p=>p.packId===packId);return row?{ok:true,row}:fail('host.not-installed','先导入对应模块，再管理它的反射弧');}
 function handle(packId){
  if(closed)return fail('host.closed','反射弧管理已关闭');
  if(!valid(packId))return fail('host.identity','模块编号格式无效');
  try{
   const area=path.join(root,reflexHash(packId));
   if(!fs.existsSync(area))return {ok:true,state:'not-initialized'};
   claim();
   plainDirectory(area);const record=read(path.join(area,'base.json')),source=path.join(area,'original');
   const checked=inspectExtensionDirectory(source);
   if(record.schema!=='surfcore.reflex-base/1'||record.packId!==packId||!checked.ok
    ||checked.packId!==packId||checked.digest!==record.digest)throw Error('original');
   if(handles.has(packId)){
    if(handles.get(packId).record.digest!==record.digest)throw Error('changed baseline');
    return {ok:true,...handles.get(packId)};
   }
   const workspace=createReflexModWorkspace({dir:path.join(area,'work'),source});
   const application=createReflexModApplication({workspace,installer,management});
   const item={workspace,application,record};handles.set(packId,item);return {ok:true,...item};
  }catch{return fail('host.recovery-required','原模块备份或初始化材料不完整；保留目录，核对恢复后再操作');}
 }
 function status({packId}={}){
  const installedGroup=valid(packId)?lookup(packId):null;
  if(installedGroup && !installedGroup.ok)return installedGroup;
  const group=installedGroup?.row.reflexGroup ? installer.readReflexGroup(packId) : null;
  if(group && !group.ok)return group;
  if(group)return {ok:true,state:'bundle',packId,group};
  const h=handle(packId);if(!h.ok)return h;
  if(!h.workspace){
   const initial=installer.readReflexGroup(packId);
   return initial.ok?{ok:true,state:'bundle',packId,group:initial}:initial;
  }
  const installed=lookup(packId),state=h.application.status();
  return {...state,...(group?{group}:{}),workspace:{...state.workspace,report:explainReflexConflicts(state.workspace?.report)},packId,busy:!!active,baseDigest:h.record.digest,
   ...(installed.ok?{installedDigest:installed.row.digest}: {ok:false,error:installed.error})};
 }
 function initialize({packId,installedDigest,ack}){
  const current=lookup(packId);if(!current.ok)return current;
  if(ack!==true||current.row.digest!==installedDigest)return fail('host.confirmation','需要明确确认当前模块摘要');
  const h=handle(packId);if(!h.ok)return h;if(h.workspace)return status({packId});
  const source=installer.resolveInstalled(current.row);if(!source.ok)return source;
  const area=path.join(root,reflexHash(packId)),original=path.join(area,'original');
  try{
   mkdir(root);claim();if(fs.readdirSync(root).filter(n=>n!=='.writer.lock').length>=128)return fail('host.capacity','反射弧模块工作区达到上限');
   fs.mkdirSync(area);fs.mkdirSync(original);
   const before=inspectExtensionDirectory(source.directory);if(!before.ok||before.digest!==installedDigest)throw Error('source');
   for(const f of before.files){const target=path.join(original,f.path);mkdir(path.dirname(target));
    fs.copyFileSync(path.join(source.directory,f.path),target,fs.constants.COPYFILE_EXCL);}
   const copied=inspectExtensionDirectory(original),after=installer.resolveInstalled(current.row);
   if(!copied.ok||copied.digest!==installedDigest||!after.ok)throw Error('copy');
   fs.writeFileSync(path.join(area,'base.json'),JSON.stringify({schema:'surfcore.reflex-base/1',packId,digest:copied.digest}),
    {flag:'wx',mode:0o600,flush:true});
   return status({packId});
  }catch{return fail('host.initialize-failed','原版备份未完成；没有启用补丁，请保留初始化材料');}
 }
 const fields={initialize:['packId','installedDigest','ack'],import:['packId','source'],'import-text':['packId','text'],preview:['packId','enabled'],
  'recovery-check':['packId'],recover:['packId','choice','expectedDigest','ack'],
  build:['packId','enabled','expectedPlanDigest','ack'],apply:['packId','installedDigest','generation','digest','start','ack']};
 function command(action,input){
  if(closed)return Promise.resolve(fail('host.closed','反射弧管理已关闭'));
  if(active)return Promise.resolve(fail('host.busy','上一项反射弧操作尚未完成，请等待结果'));
  if(!fields[action]||!input||typeof input!=='object'||Array.isArray(input)
   ||Object.keys(input).sort().join(',')!==[...fields[action]].sort().join(',')||!valid(input.packId))
   return Promise.resolve(fail('host.input','请求字段不符合反射弧管理接口'));
  active=Promise.resolve().then(async()=>{
   if(closed)return fail('host.closed','宿主正在关闭，未开始新操作');
   const current=lookup(input.packId);if(!current.ok)return current;
   if(current.row.reflexGroup)return fail('host.bundle-group','此模块使用新版反射弧分组，请从该分组管理配置');
   if(action==='initialize')return initialize(input);
   const h=handle(input.packId);if(!h.ok)return h;
   if(!h.workspace)return fail('host.initialize-required','请先确认模块并保存原版备份');
   if(action==='import')return h.workspace.importFile(input.source);
   if(action==='import-text')return h.workspace.importText(input.text);
   if(action==='preview')return explainReflexConflicts(h.workspace.preview(input.enabled));
   if(action==='build'){const built=h.workspace.build(input);return {...built,...(built.report?{report:explainReflexConflicts(built.report)}:{})};}
   if(action==='recovery-check')return h.workspace.recoveryCheck();
   if(action==='recover')return h.workspace.recover(input);
   return await h.application.apply(input);
  }).catch(()=>fail('host.operation-unknown','反射弧操作未确认完成；刷新状态，保留材料，不自动重发动作'))
   .finally(()=>{active=null;});return active;
 }
 async function close(){closed=true;await active;
  const results=[...handles.values()].map(h=>h.workspace.close());
  const failed=results.find(r=>!r.ok);if(failed)return failed;
  try{if(held){if(JSON.stringify(read(lock))!==owner)throw Error('lock');fs.unlinkSync(lock);held=false;}}
  catch{return fail('host.unlock','反射弧总写锁释放失败，请保留现场核对');}
  return {ok:true};}
 return {status,command,close};
}
