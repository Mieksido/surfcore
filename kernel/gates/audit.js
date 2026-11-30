/** 许可事实审计：沿用声明目录的写者锁；只存摘要/结果，不保存请求正文或许可。 */
import fs from 'node:fs';
import path from 'node:path';
import { butlerCanonical, butlerDigest, butlerFailure } from '../butler/manifest.js';
import { plainDirectory } from '../store/snapshot-files.js';
import { loadAuditArchives, readAuditSegment } from './audit-archives.js';

const limit=10000;
const fail=()=>butlerFailure('audit.unavailable','判断审计无法完整保存，未发放执行许可','保留管家目录、audit与中断文件，核对磁盘或历史完整性；不要删记录后直接重做动作');
export function createGateAudit({dir,guard=()=>({ok:true}),readOnly=false,observe}={}){
  const root=dir&&(!readOnly||fs.existsSync(path.join(dir,'audit')))?path.join(dir,'audit'):null,rows=[];
  const stamps=[];let issue=false,last='',archives={total:0,previous:null,head:{segments:[]},check(){}};
  const stamp=file=>{const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error('file');return [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':');};
  const name=n=>String(n).padStart(8,'0')+'.json';
  function read(file){plainDirectory(path.dirname(file));const s=fs.lstatSync(file);
    if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>16384)throw Error('file');return fs.readFileSync(file,'utf8');}
  let loaded=false;
  function syncRows(files){
    if(files.length<rows.length || files.length>limit)throw Error('history size');
    for(let i=0;i<files.length;i++){
      if(files[i]!==name(archives.total+i+1))throw Error('history');
      const file=path.join(root,files[i]);
      if(i<rows.length){if(stamp(file)!==stamps[i])throw Error('changed');continue;}
      const text=read(file), r=JSON.parse(text), {checksum,...body}=r;
      if(body.schema!=='surfcore.gate-audit/1'||body.sequence!==archives.total+i+1||body.previous!==(rows.at(-1)?.checksum??archives.previous)
        ||checksum!==butlerDigest(body))throw Error('history');
      rows.push(r);observe?.(r);last=text;stamps.push(stamp(file));
    }
    if(rows.length && read(path.join(root,name(archives.total+rows.length)))!==last)throw Error('changed');
  }
  function check(){
    if(issue)return fail();
    const healthy=guard();if(!healthy.ok)return healthy;
    try{
      if(!loaded){
        archives=loadAuditArchives(dir,observe);
        if(archives.total&&(!root||!fs.existsSync(root)))throw Error('active audit missing');
        if(root && !fs.existsSync(root))fs.mkdirSync(root,{recursive:true});
        loaded=true;
      }
      archives.check();
      if(root){plainDirectory(root);syncRows(fs.readdirSync(root).sort());}
      return {ok:true};
    }catch{const ready=guard();if(!ready.ok)return ready;issue=true;return fail();}
  }
  check();
  function append(event){
    if(readOnly)return fail();
    const healthy=check();if(!healthy.ok)return healthy;
    if(rows.length>=limit){issue=true;return fail();}
    try{
      const body={...JSON.parse(butlerCanonical(event)),schema:'surfcore.gate-audit/1',sequence:archives.total+rows.length+1,previous:rows.at(-1)?.checksum??archives.previous};
      const value={...body,checksum:butlerDigest(body)},text=JSON.stringify(value);
      if(Buffer.byteLength(text)>16384)throw Error('size');
      if(root){const pending=path.join(root,'pending.json');fs.writeFileSync(pending,text,{flag:'wx',mode:0o600,flush:true});
        fs.renameSync(pending,path.join(root,name(body.sequence)));stamps.push(stamp(path.join(root,name(body.sequence))));}
      rows.push(value);last=text;observe?.(value);return {ok:true,sequence:body.sequence,checksum:value.checksum};
    }catch{issue=true;return fail();}
  }
  function list({before,limit:count=50}={}){
    const healthy=check();if(!healthy.ok)return healthy;
    before??=archives.total+rows.length+1;
    if(!Number.isSafeInteger(before)||before<1||!Number.isInteger(count)||count<1||count>100)
      return butlerFailure('audit.query.invalid','审计分页参数无效','before为正整数，limit为1至100');
    try {
      const result=rows.filter(r=>r.sequence<before).slice(-count).reverse();
      for(const segment of [...archives.head.segments].reverse()) {
        if(result.length>=count)break;
        if(segment.first>=before)continue;
        result.push(...readAuditSegment(dir,segment).filter(r=>r.sequence<before).slice(-(count-result.length)).reverse());
      }
      archives.check();return {ok:true,items:structuredClone(result),nextBefore:result.at(-1)?.sequence??null};
    }catch{issue=true;return fail();}
  }
  return {check,append,list,status:()=>({...check(),records:archives.total+rows.length,activeRecords:rows.length,
    archivedRecords:archives.total,archiveSegments:archives.head.segments.length,capacity:limit,persisted:!!root})};
}
