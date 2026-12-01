import {allowed} from '../../memory/identity.js';

const senses = new Map([['image.describe','image'],['audio.transcribe','audio']]);
const recordId = row => row.admissionId ?? row.id;
const validText = (value,max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

// Read the same non-admin memory view as the active persona. The owner separately names
// which records this particular recipient can receive, independently of model disclosure.
export function createRecordAbilities({memory,scope,identity,viewer,sense,readAbilityRecords,allowSenseRecognition,allowSilentMedia,current}) {
  const reader = {...viewer,channelId:scope,isAdmin:false};
  return async function readAbility({id,source,parameters,isCurrent,signal}) {
    const live = () => current() && isCurrent() && !signal?.aborted;
    function visible() {
      if (!live()) return null;
      const grant = readAbilityRecords?.({id,source,identity,scope});
      if (!Array.isArray(grant)) return null;
      const keys = new Set(grant), rows = new Map();
      for (const row of memory.visible(reader)) {
        const key = recordId(row);
        if (!keys.has(key) || (senses.has(id) && row.from?.channel !== scope) || !allowed(row,reader) || row.to.sensitive ||
            row.duplicate || (row.silent && (!senses.has(id) || allowSilentMedia?.({source,basis:key}) !== true)) || row.tags?.includes('nexus.no-review') || row.tags?.includes('nexus.unverified')) continue;
        rows.set(key,rows.has(key) ? null : row);
      }
      return live() ? rows : null;
    }
    if (id === 'memory.recall') {
      const {tags,limit=4} = parameters;
      if (!Array.isArray(tags) || !tags.length || tags.length > 8 || !tags.every(t=>validText(t,50)) ||
          !Number.isSafeInteger(limit) || limit < 1 || limit > 16) throw Error('需要标签和有效的条数');
      const keys = new Set(tags);
      const read = () => {
        const rows = visible();
        if (!rows) return null;
        return [...rows.values()].filter(Boolean).map(row=>({row,matches:[...new Set(row.tags ?? [])].filter(t=>keys.has(t))}))
          .filter(item=>item.matches.length).sort((a,b)=>b.matches.length-a.matches.length || b.row.from.at-a.row.from.at)
          .slice(0,limit).map(({row,matches})=>({basis:recordId(row),text:String(row.text ?? '').slice(0,2000),tags:matches}));
      };
      const records = read();
      if (!records) return null;
      return {value:{records},current:()=>JSON.stringify(read()) === JSON.stringify(records)};
    }
    const kind = senses.get(id);
    if (!kind || !sense) return null;
    const {basis,mediaId} = parameters;
    if (!validText(basis,1024) || !validText(mediaId,256)) throw Error('需要记录编号和原件编号');
    const hasMedium = () => visible()?.get(basis)?.media?.some(m=>m.kind === kind && m.id === mediaId) === true;
    let selection;
    const authorized = req => hasMedium() && allowSenseRecognition?.(req) === true;
    const assertAccess = () => { if (!hasMedium()) throw Error('原件访问授权已变化'); };
    if (!hasMedium()) return null;
    let result;
    try {
      result = await sense({basis,scope,identity,medium:{kind,id:mediaId},signal,assertAccess,
        authorize:req=>{selection=req;return authorized(req);}});
    } catch {
      // A lost port or a withdrawn record does not make the caller's input invalid.
      return null;
    }
    if (result?.state !== 'recognized' || !selection) return null;
    return {value:{text:result.text},current:()=>authorized(selection)};
  };
}
