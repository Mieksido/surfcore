import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {validCard, validIdentity} from '../kernel/nexus/integration/persona-cards.mjs';
import {cardDialogScript} from './nexus-persona-card-dialog.mjs';

function pick(request,signal) {
  const exe=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const args=['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(cardDialogScript,'utf16le').toString('base64')];
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,args,{windowsHide:true,signal,encoding:'utf8',maxBuffer:600000},(error,out)=>{
      if (error) return reject(Error('picker failed'));
      try { resolve(out ? JSON.parse(out) : null); } catch { reject(Error('picker failed')); }
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(request));
  });
}
const fail=(status,code,message,hint)=>({status,body:{ok:false,error:{code:'nexus.card.'+code,message,hint,retryable:true}}});
const cancelled=()=>({status:200,body:{ok:true,data:{result:'cancelled'}}});
export function personaCardWindow({cards,current,offlineOptions=()=>null,changed,picker=pick}) {
  let busy=false;
  function snapshot() {
    const bound=current(), options=bound?.options ?? offlineOptions();
    return {source:bound?.source,owner:options?.identity,row:cards.read(options),bound:!!bound};
  }
  function status() {
    const {row,bound}=snapshot();
    return {identity:row?.label ?? null,present:!!row,locked:false,bound,...(row?.at && {at:row.at})};
  }
  async function show(body,signal) {
    const edit=body?.mode==='edit';
    if (body?.constructor!==Object || Object.keys(body).length!==(edit ? 1 : 0)) return fail(422,'input','请求格式无效。','请使用页面的选文件或编辑按钮。');
    if (busy) return fail(409,'busy','已有打开的人格卡窗口。','请先完成当前操作。');
    busy=true;
    try {
      const before=snapshot(), row=before.row;
      if (edit && !row) return fail(409,'missing','当前还没有人格卡。','请先选择文件注入。');
      let selection;
      try { selection=await picker(edit ? {mode:'edit',label:row.label,text:row.text} : {mode:'import'},signal); }
      catch { if (!signal.aborted) return fail(503,'window','无法打开本机窗口。','请回到 Windows 桌面后重试。'); }
      if (!selection || signal.aborted) return cancelled();
      const label=edit ? row.label : selection.label;
      if (!validIdentity(label) || !validCard(selection.text)) return fail(422,'file','人格卡正文或文件无效。','使用非空 UTF-8 Markdown 或 TXT 文本，上限 48000 字符。');
      const after=snapshot();
      if (before.source!==after.source || before.owner!==after.owner || row?.digest!==after.row?.digest || row?.label!==after.row?.label || row?.at!==after.row?.at) return fail(409,'changed','操作期间当前人格卡或会话已变更。','刷新后重新打开。');
      const saved=cards.save(label,selection.text);
      let refreshFailed=false;
      try { await changed(); } catch { refreshFailed=true; }
      return {status:200,body:{ok:true,data:{result:'saved',identity:saved.label,at:saved.at,refreshFailed}}};
    } catch (error) {
      if (error.code==='nexus.card.unreadable') return fail(503,'unreadable','无法校验人格卡存档。','请核对本机存档后重试。');
      return fail(503,'unknown','无法确认人格卡状态。','请刷新核对后重试。');
    } finally {busy=false;}
  }
  return {status,show};
}
