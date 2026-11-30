import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {practiceSystemQuota,isSystemBound} from './practice-system-quota.mjs';
import {practiceIssue} from './practice-workspace.mjs';

const toolName='surfcore_write_source';
const helper=fileURLToPath(new URL('./practice-write-source.ps1',import.meta.url));

export async function writePracticeSource({cwd,limitBytes,requireSystemQuota,signal,assertCurrent}, {file,content}) {
  if (typeof file!=='string' || !file.length || file.length>512 || typeof content!=='string' || !content.length || !Number.isSafeInteger(limitBytes) || limitBytes<=0)
    throw practiceIssue('input','需要相对文件名和源码');
  const bytes=Buffer.from(content,'utf8');
  if (bytes.length>limitBytes) throw practiceIssue('quota','源码超过实践目录配额');
  assertCurrent(); signal.throwIfAborted();
  if (requireSystemQuota && !isSystemBound(await practiceSystemQuota({root:cwd,limitBytes}),limitBytes))
    throw practiceIssue('system-quota','系统容量限制已变化，请重新核对');
  assertCurrent();signal.throwIfAborted();
  const powershell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject)=>{
    const child=spawn(powershell,['-NoProfile','-NonInteractive','-File',helper],{cwd,signal,windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output='',errors='';
    child.stdout.on('data',chunk=>{output=(output+chunk).slice(-100);});
    child.stderr.on('data',chunk=>{errors=(errors+chunk).slice(-4000);});
    child.on('error',reject);child.stdin.on('error',reject);
    child.on('close',code=>{
      if (code===0 && output.trim()==='saved') resolve(file);
      else reject(/quota/.test(errors)?practiceIssue('quota','实践目录剩余容量不足'):practiceIssue('write','文件名、目录或新建写入未获确认'));
    });
    child.stdin.end(JSON.stringify({root:cwd,file,limitBytes,content:bytes.toString('base64')}));
  });
}

// Install on the dedicated DSH agent's own scope. The monotonic guard also covers other
// scoped tools, which may remain visible after a global-tool restriction. The guard is
// owned by this agent's lifetime, including any work still unwinding after host disposal.
export function bindPracticeWriter(agent,request,write=writePracticeSource) {
  const tools=agent?.ctx?.tools;
  if (!tools?.restrict || !tools?.guard || !tools?.register || !tools?.get || agent.id!==request.sessionId || process.platform!=='win32')
    throw practiceIssue('boundary','宿主无法绑定本会话的实践目录写入工具');
  const notice='本编码会话只可在主人实践目录保存源码';
  const definition={name:toolName,description:'在主人指定的实践目录内新建 UTF-8 源文件。file 为以 / 分隔的相对路径。已有文件保留。',
    parameters:{type:'object',additionalProperties:false,required:['file','content'],properties:{file:{type:'string'},content:{type:'string'}}},
    output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
    async execute(args,exec){
      if (exec.agent!==agent || request.signal.aborted) throw practiceIssue('stale',notice);
      const signal=AbortSignal.any([request.signal,exec.signal]);
      if (!await request.checkPermission()) throw practiceIssue('permission-changed','请核对本会话权限及目录');
      const file=await write({...request,signal},args);
      request.onSaved?.(file);
      return file;
    }};
  tools.presentAs?.('native');
  tools.restrict({allow:[]});
  tools.guard(exec=>exec.agent===agent && exec.name===toolName && tools.get(toolName,agent)===definition && !request.signal.aborted ? undefined : notice);
  tools.register(definition);
  if (tools.get(toolName,agent)!==definition) throw practiceIssue('boundary',notice);
  return '使用 '+toolName+' 在实践目录内新建所需源码。';
}
