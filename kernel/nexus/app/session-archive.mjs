import {readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {uiAsset} from './ui-assets.mjs';
import {ringNodes} from '../ring/ring-nodes.js';

const routes={facts:['信息'],核实能力:['理解与差距','目的'],人格价值条目:['价值观'],价值判断:['价值观'],状态差判定:['理解与差距','目的'],答复判定:['理解与差距','目的'],现状:['世界观'],个人状态:['价值观','当前个人与环境'],理想个人状态:['理想个人状态','理想环境状态'],理解:['理解与差距'],目的:['目的'],已有目标编号:['理解与差距','目的'],撤回目标编号:['理解与差距','目的'],target:['思维与计划'],replyNeeded:['思维与计划'],reason:['思维与计划'],moves:['实践'],question:['实践'],source:['实践'],file:['实践'],files:['实践']};
async function jsonAt(file){
  try {return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''));}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}
export async function readCycles(folder){
  let text;
  try {text=await readFile(join(folder,'input-cycles.jsonl'),'utf8');}
  catch(error){if(error.code==='ENOENT')return [];throw error;}
  return text.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
}
export async function loadCapture(folder,label){
  const snapshot=await jsonAt(join(folder,'snapshot.json'));
  if(!snapshot) throw Error('需要已落盘的宿主快照');
  return {label,snapshot,cycles:await readCycles(folder),exchanges:await readExchanges(join(folder,'conversation')),
    recallSample:await jsonAt(join(folder,'recall.json'))};
}
export async function readExchanges(dir){
  const exchanges=[];
  let entries;
  try {entries=await readdir(dir,{withFileTypes:true});}
  catch(error){if(error.code==='ENOENT')return [];throw error;}
  for(const entry of entries){
    if(!entry.isDirectory())continue;
    const output={};
    for(const file of ['request','reply','received','stopped']){
      const path=join(dir,entry.name,file+'.json');
      let item;
      try {item=await jsonAt(path);}
      catch(error){
        if(file!=='reply' || !(error instanceof SyntaxError))throw error;
        item={text:await readFile(path,'utf8'),invalid:true};
      }
      if(item) output[file]=item;
    }
    if(output.request?.id===entry.name)exchanges.push(output);
  }
  exchanges.sort((a,b)=>a.request.at.localeCompare(b.request.at));
  return exchanges;
}
export function archiveNodes({snapshot,label,exchanges,cycles=[],recallSample}){
  const card=exchanges.length ? JSON.parse(exchanges[0].request.messages[1].content).人格卡 : '';
  const nodes=ringNodes(snapshot,card);
  for (const row of cycles) {
    nodes.信息.push({依据:row.key,记录时间:row.at,本条处理:row.status,模拟时刻:new Date(row.simulatedAt).toISOString(),
      心跳次数:row.pulse,累计处理:row.processed,累计信息:row.inputs,待写记忆:row.feedbackWaiting,当时目的:row.goals,说明:row.detail});
  }
  appendExchanges(nodes,exchanges,recallSample);
  return {label,nodes};
}
function replyEvidence(id,reply,received,stopped){
  if(received?.id===id && typeof received.text==='string'){
    const evidence={会话答复原文:received.text};
    if (received.modelSelection) {
      evidence.本次选择路由 = {服务商:received.modelSelection.provider, 模型:received.modelSelection.model};
    }
    if(reply && (reply.text!==received.text || reply.id!==id)){
      evidence.当前答复文件内容=reply.text;
      evidence.接收情况='答复文件与接收原文不同，节点按接收原文处理';
    }
    return evidence;
  }
  if(received)return {当前答复文件内容:reply?.text,接收情况:'旧回执仅保存编号与时间，节点处理结果见判断记录'};
  if(reply)return {当前答复文件内容:reply.text,接收情况:stopped?'答复留档，宿主未接收':'等待宿主接收'};
  return {};
}
// The receipt records what the conversation actually returned, even on a retry.
function citedMemoryIds(request, received) {
  if (received?.id !== request.id || typeof received.text !== 'string') return null;
  try {
    const ids = JSON.parse(received.text)?.依据;
    return Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string') ? new Set(ids) : null;
  } catch { return null; }
}
// Historical prompts can predate score propagation. Keep index observations
// separate from the immutable request and match the original time and excerpt.
function indexMetadata(sample, item) {
  if (!sample?.seed || !Array.isArray(sample.matches)) return {};
  const hits = [sample.seed, ...sample.matches].filter(row =>
    (row?.ref?.slice(0,12) === item.id || `memory:${row?.ref?.slice(0,12)}` === item.id) &&
    Date.parse(row.at) === item.time && row.excerpt === item.text);
  if (hits.length !== 1) return {};
  const hit = hits[0];
  return {索引采样: {时间:sample.at, 原记忆时间:hit.at, ...(sample.asOf ? {记忆时间上限:sample.asOf} : {}),
    当前向量写入时间:hit.indexedAt ?? null,
    方式:hit === sample.seed ? '种子短语匹配' : '已有向量余弦近邻',
    ...(Number.isFinite(hit.similarity) ? {余弦相似度:hit.similarity} : {})}};
}
export function appendExchanges(nodes,exchanges,recallSample){
  const inputs = new Map((nodes.信息 ?? []).filter(row => Object.hasOwn(row, '内容')).map(row => [row.依据, row]));
  let legacyTrigger;
  for(const {request,reply,received,stopped} of exchanges){
    const payload=JSON.parse(request.messages[1].content);
    const stage=request.schema?.required?.[0];
    if(payload.当前触发?.id) legacyTrigger=payload.当前触发.id;
    const basis=request.trace?.basis ?? payload.goal?.basis ?? payload.purpose?.basis ?? legacyTrigger;
    const input = inputs.get(basis);
    const recalled = payload.召回的旧依据;
    if (input && stage === '现状' && Array.isArray(recalled) && recalled.length) {
      const cited = citedMemoryIds(request, received);
      (input.判断时召回的记忆 ??= []).push({请求编号:request.id, 请求时间:request.at,
        片段:recalled.map(item => ({依据编号:item.id, 原记忆时间:item.time, 来源:item.source, ...(item.actor ? {发布者:item.actor} : {}), ...(item.originalSource ? {原始来源:item.originalSource} : {}), ...(item.originalActor ? {原始发布者:item.originalActor} : {}), ...(item.originalMemoryId ? {原始记忆编号:item.originalMemoryId} : {}), ...(Number.isFinite(item.score) ? {召回分数:item.score} : {}), ...(item.via ? {召回方式:item.via} : {}), 内容:item.text, ...indexMetadata(recallSample,item),
          世界观答复引用:cited ? (cited.has(item.id) ? '已引用' : '未引用') : '未知'}))});
    }
    const goal=request.trace?.goalId ?? payload.goal?.id ?? payload.purpose?.id;
    const state=stopped ? '已中止' : received ? '已收到答复' : '等待答复';
    const row={...(request.conversation && {会话:request.conversation}),依据:basis,目标编号:goal,节点:request.trace?.node ?? stage,请求编号:request.id,请求时间:request.at,记录时间:stopped?.at??received?.at??request.at,状态:state,会话输入:request.messages,节点格式:request.schema,...replyEvidence(request.id,reply,received,stopped),答复编号:reply?.id,中止原因:stopped?.error};
    for(const name of routes[stage]??['实践'])nodes[name].push(row);
  }
  return nodes;
}
// Self-contained file: reuse the live node inspector, plan calendar and theme offline.
const dataModule = source => 'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const assetNames = ['archive.html','theme.css','inspector.mjs','calendar.mjs'];
export async function writeCapture(file,capture){
  const snapshot=capture.snapshot;
  return writeNodeCapture(file, {...archiveNodes(capture),progress:{processed:snapshot.judgmentCursor??0,inputs:snapshot.inputs?.length??0,requests:capture.exchanges.length}});
}

// Also accepts the history projection served by the mounted host to the node inspector.
export async function writeNodeCapture(file, data) {
  const [template,theme,inspector,calendar]=assetNames.map(uiAsset);
  const tokens={__THEME__:theme,'./inspector.mjs':dataModule(inspector.replace('./calendar.mjs',dataModule(calendar))),
    __CAPTURE__:JSON.stringify(data).replaceAll('<','\\u003c')};
  const html=template.replace(/__THEME__|\.\/inspector\.mjs|__CAPTURE__/g,token=>tokens[token]);
  await writeFile(file+'.tmp',html);
  await rename(file+'.tmp',file);
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const folder=resolve(process.argv[2]);
  const capture=await loadCapture(folder,process.argv[3]??'会话实测');
  const file=join(folder,'会话行为环.html');
  await writeCapture(file,capture);
  console.log(file);
}
