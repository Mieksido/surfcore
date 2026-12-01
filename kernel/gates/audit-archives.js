/** 审计封存格式：启动时验完整链，运行时核对文件身份；历史按页读取。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { butlerDigest } from '../butler/manifest.js';
import { plainDirectory } from '../store/snapshot-files.js';

export const auditArchiveHash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const auditFileName = n => String(n).padStart(8,'0')+'.json';
export function auditFileStamp(file) {
  plainDirectory(path.dirname(file));const s=fs.lstatSync(file);
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error('audit file');
  return [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':');
}
export function readAuditFile(file,max=16384) {
  const stamp=auditFileStamp(file);if(fs.lstatSync(file).size>max)throw Error('audit size');
  const text=fs.readFileSync(file,'utf8');if(auditFileStamp(file)!==stamp)throw Error('audit changed');return text;
}
export function validateAuditRows(rows,first,previous) {
  if(!Array.isArray(rows)||rows.length>10000)throw Error('audit rows');
  for(let i=0;i<rows.length;i++) {
    const {checksum,...body}=rows[i];
    if(body.schema!=='surfcore.gate-audit/1'||body.sequence!==first+i||body.previous!==previous
      ||Buffer.byteLength(JSON.stringify(rows[i]))>16384||checksum!==butlerDigest(body))throw Error('audit chain');
    previous=checksum;
  }
  return previous;
}
export function decodeAuditArchiveHead(text) {
  const value=JSON.parse(text),{checksum,...body}=value;
  if(Object.keys(body).sort().join(',')!=='schema,segments'||body.schema!=='surfcore.audit-archives/1'
    ||!Array.isArray(body.segments)||body.segments.length>100||checksum!==auditArchiveHash(body))throw Error('archive head');
  let total=0,previous=null;
  for(const [i,s] of body.segments.entries()) {
    if(Object.keys(s).sort().join(',')!=='checksum,count,digest,first,last,name,previous'
      ||s.name!==auditFileName(i+1)||!Number.isInteger(s.count)||s.count<1||s.count>10000
      ||s.first!==total+1||s.last!==total+s.count||s.previous!==previous
      ||!/^[a-f0-9]{64}$/.test(s.checksum)||!/^[a-f0-9]{64}$/.test(s.digest))throw Error('archive segment');
    total=s.last;previous=s.checksum;
  }
  return {head:value,total,previous};
}
export function readAuditSegment(dir,segment) {
  const text=readAuditFile(path.join(dir,'audit-archives',segment.name),164*1024**2),bundle=JSON.parse(text);
  if(Object.keys(bundle).sort().join(',')!=='items,schema'||bundle.schema!=='surfcore.audit-segment/1'
    ||auditArchiveHash(bundle)!==segment.digest||bundle.items?.length!==segment.count
    ||validateAuditRows(bundle.items,segment.first,segment.previous)!==segment.checksum)throw Error('archive content');
  return bundle.items;
}
export function loadAuditArchives(dir, observe) {
  const file=dir&&path.join(dir,'audit-archives.json'),folder=dir&&path.join(dir,'audit-archives');
  const text=file&&fs.existsSync(file)?readAuditFile(file,128*1024):null;
  const loaded=text?decodeAuditArchiveHead(text):{head:{schema:'surfcore.audit-archives/1',segments:[]},total:0,previous:null};
  const stamps=[];
  function check() {
    if(!dir)return;
    if(fs.existsSync(path.join(dir,'audit-rotate.pending.json'))||fs.existsSync(path.join(dir,'audit-archives.pending.json')))throw Error('archive interrupted');
    if(text===null?fs.existsSync(file):readAuditFile(file,128*1024)!==text)throw Error('archive head changed');
    if(fs.existsSync(folder)) {
      plainDirectory(folder);
      const expected=loaded.head.segments.flatMap(s=>[s.name,s.name+'.source']).sort();
      if(JSON.stringify(fs.readdirSync(folder).sort())!==JSON.stringify(expected))throw Error('archive files');
      for(const [i,s] of loaded.head.segments.entries()) {
        plainDirectory(path.join(folder,s.name+'.source'));
        if(stamps[i]&&auditFileStamp(path.join(folder,s.name))!==stamps[i])throw Error('archive changed');
      }
    }else if(loaded.total)throw Error('archive missing');
  }
  check();
  for(const segment of loaded.head.segments) {
    const rows = readAuditSegment(dir,segment);
    if (observe) rows.forEach(observe);
    stamps.push(auditFileStamp(path.join(folder,segment.name)));
  }
  check();return {...loaded,text,check};
}
