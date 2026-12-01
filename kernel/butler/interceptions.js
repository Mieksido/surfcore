/** Owner responses belong to the butler. Existing audit rows identify the interception across restarts. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { butlerFailure } from './manifest.js';
import { plainDirectory } from '../store/snapshot-files.js';

const schema = 'surfcore.butler-interception-responses/1';
const unavailable = () => butlerFailure('interceptions.storage','无法核对管家提醒的处理记录','请检查管家状态目录，保留原文件后重试',true);
const conflict = () => butlerFailure('interceptions.changed','这条提醒对应的设置已变化','请重新查看提醒或在职能页核对当前监管状态',true);
const invalid = () => butlerFailure('interceptions.invalid','提醒或操作无效','请重新打开管家提醒');
const ownKeys = (obj, names) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === names.length && names.every(k => Object.hasOwn(obj,k));
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const scopeKey = ({packId,capabilityId,manifestDigest}) => JSON.stringify([packId,capabilityId,manifestDigest]);
const actions = new Set(['acknowledge','stop','append']);

// Local receipts use the same canonical ordering as v1, without a single request's size limit.
function responsePromptVersion({instruction,provider,model,inputBytes,protocol},supplement) {
  return createHash('sha256').update(JSON.stringify([instruction,provider,model,inputBytes,protocol,supplement])).digest('hex');
}
function responseChecksum({schema,responses,notes}) {
  return createHash('sha256').update(JSON.stringify({notes,responses,schema})).digest('hex');
}
export function createInterceptionInbox({dir,onChange}={}) {
  const facts = new Map(), handled = new Map(), notes = new Map();
  const file = dir && path.join(dir,'interception-responses.json');
  const pending = file && file + '.pending';
  let loaded = false, previous = null;
  function observe(row) {
    if (row.interception !== 'butler-model/1' || row.phase !== 'judged' || row.level !== 1 || row.decision !== 'deny'
      || row.code !== 'butler.rule.denied' || row.rule?.decision !== 'deny' || row.rule.code !== 'rule.model.deny'
      || typeof row.dutyVersion !== 'string') return;
    if (facts.has(row.checksum)) return;
    facts.set(row.checksum,{id:row.checksum,at:row.at,packId:row.packId,capabilityId:row.capabilityId,
      dutyVersion:row.dutyVersion,manifestDigest:row.manifestDigest});
    onChange?.();
  }
  function attachDetail(id,detail) {
    const item = facts.get(id);
    if (item && !handled.has(id)) item.detail = detail;
  }
  function sync() {
    if (!file) return;
    plainDirectory(dir);
    if (fs.existsSync(pending)) throw Error('pending responses');
    let text = null;
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error('invalid responses');
      text = fs.readFileSync(file,'utf8');
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (loaded && text===previous)return;
    if (loaded && text===null)throw Error('responses disappeared');
    if (text !== null) {
      const {checksum,...body} = JSON.parse(text);
      if (!ownKeys(body,['schema','responses','notes']) || body.schema !== schema || responseChecksum(body) !== checksum
        || !Array.isArray(body.responses) || !Array.isArray(body.notes)) throw Error('invalid responses');
      const responses = new Map(), supplements = new Map();
      for (const pair of body.responses) {
        if (!Array.isArray(pair) || pair.length !== 2 || !digest(pair[0]) || (!actions.has(pair[1]) && !(typeof pair[1] === 'string' && /^append\/[0-9a-f]{64}$/.test(pair[1]))) || responses.has(pair[0])) throw Error('invalid receipt');
        responses.set(...pair);
      }
      for (const pair of body.notes) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || typeof pair[1] !== 'string' || supplements.has(pair[0])) throw Error('invalid note');
        const keys = JSON.parse(pair[0]);
        if (!Array.isArray(keys) || keys.length !== 3 || typeof keys[0] !== 'string' || typeof keys[1] !== 'string' || !digest(keys[2])) throw Error('invalid scope');
        supplements.set(...pair);
      }
      for(const [id,action] of handled)if(responses.get(id)!==action)throw Error('receipt changed');
      if (loaded) {
        const additions = [...responses].filter(([id,action])=>!handled.has(id) && action.startsWith('append/'));
        for (const [key,prior] of notes) {
          const next = supplements.get(key);
          if (next !== prior && !(additions.length && next?.startsWith(prior+'\n'))) throw Error('note changed');
        }
        if ([...supplements.keys()].some(key=>!notes.has(key)) && !additions.length) throw Error('missing append receipt');
      }
      for(const [k,v] of responses)handled.set(k,v);
      for (const [k,v] of supplements) notes.set(k,v);
    }
    previous = text; loaded = true;
  }
  function save(item,action,text) {
    const key = scopeKey(item);
    if (file) {
      sync();
      const nextNotes = new Map(notes);
      if (text !== undefined) nextNotes.set(key,text);
      const body = {schema,responses:[...handled,[item.id,action]],notes:[...nextNotes]};
      const value = JSON.stringify({...body,checksum:responseChecksum(body)});
      fs.writeFileSync(pending,value,{flag:'wx',mode:0o600,flush:true});
      fs.renameSync(pending,file); previous=value;
    }
    if (text !== undefined) notes.set(key,text);
    handled.set(item.id,action);
    delete item.detail;
    onChange?.();
  }
  function note(scope) { sync(); return notes.get(scopeKey(scope)) ?? ''; }
  function snapshot(scopeVersion, {idsOnly = false, selectedId = null} = {}) {
    try {
      sync();
      if (idsOnly) return {ok:true,ids:Array.from(facts.keys()).filter(id => !handled.has(id))};
      if (selectedId !== null && !digest(selectedId)) return invalid();
      const items = [];
      let count = 0;
      for (const item of facts.values()) {
        if (handled.has(item.id)) continue;
        count++;
        if (items.length === 50) {
          if (item.id !== selectedId) continue;
          items.pop(); // Keep the selected pending event in this bounded view.
        }
        items.push({id:item.id,at:item.at,packId:item.packId,capabilityId:item.capabilityId,
          ...(item.detail?.explanation ? {explanation:item.detail.explanation} : {}),canEdit:item.dutyVersion===scopeVersion(item)});
      }
      return {ok:true,count,items};
    } catch { return unavailable(); }
  }
  function handle(body,{scopeVersion,stop,promptSettings,fitsNote,changed}) {
    const append = body?.action === 'append';
    if (!ownKeys(body,append?['id','action','promptVersion','note']:['id','action']) || !digest(body.id)) return invalid();
    if (append && (!digest(body.promptVersion) || typeof body.note !== 'string' || !body.note.trim())) return invalid();
    const item=facts.get(body.id);
    if (!item || (!actions.has(body.action) && body.action !== 'editor')) return invalid();
    let stopped=false;
    try {
      sync();
      const receipt = append ? 'append/'+createHash('sha256').update(JSON.stringify({note:body.note,promptVersion:body.promptVersion})).digest('hex') : body.action;
      if (handled.has(item.id)) return handled.get(item.id) === receipt ? {ok:true,id:item.id,action:body.action} : conflict();
      if (body.action !== 'acknowledge' && item.dutyVersion !== scopeVersion(item)) return conflict();
      let nextText;
      if (body.action === 'editor' || append) {
        const supplement=note(item), settings=promptSettings?.(supplement);
        if (!settings) return conflict();
        const promptVersion=responsePromptVersion(settings,supplement);
        if (!append) return {ok:true,id:item.id,...settings,supplement,promptVersion,packId:item.packId,capabilityId:item.capabilityId};
        if (body.promptVersion !== promptVersion) return conflict();
        if (typeof body.note !== 'string' || !body.note.trim()) return invalid();
        nextText=[supplement,body.note.trim()].filter(Boolean).join('\n');
        if (!fitsNote(item.detail?.fixedInputBytes,nextText))
          return butlerFailure('interceptions.note.large','加上这段说明后，管家一次读不完这次行为的资料','请缩短补充说明后再保存');
      }
      if (body.action === 'stop') {
        const result=stop(item);
        if (!result.ok) return result;
        stopped=true;
      }
      save(item,receipt,nextText);
      if (append) changed();
      return {ok:true,id:item.id,action:body.action};
    } catch { return stopped ? {...unavailable(),supervisionStopped:true} : unavailable(); }
  }
  return {observe,attachDetail,handle,snapshot,note};
}
