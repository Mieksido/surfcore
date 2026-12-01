import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createStore} from '../store/persist.js';
import {nativeAbilities,runPipeline,validPipeline} from './entries.js';

import {wasmBytes,runWasm} from './isolated-wasm.js';

const developer = 'developer';
const initial = () => ({revision:0,packages:[],enabled:[...nativeAbilities.keys()],presets:[]});
const fail = (code,message) => ({ok:false,error:{code:'kernel.abilities.'+code,message,hint:'刷新能力清单，再核对本次设置和授权。',retryable:['revision','busy','unknown'].includes(code)}});
const idOK = id => typeof id === 'string' && /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/.test(id) && id.length <= 100;
const label = s => typeof s === 'string' && s.trim() && s.length <= 100;
// An older imported ability keeps its meaning if a later core introduces the same ID.
const imported = (s,id) => s.packages.flatMap(p=>p.abilities).find(a=>a.id===id);
const rows = s => [...Array.from(nativeAbilities).filter(([id])=>!imported(s,id)).map(([id,item]) => ({id,name:item.name,input:item.input,source:'core',defaultEnabled:true})),
  ...s.packages.flatMap(p => p.abilities.map(({id,name,defaultEnabled}) => ({id,name,defaultEnabled,input:'text',source:p.id})))];
function view(s) {
  const enabled = new Set(s.enabled);
  return {ok:true,data:{revision:s.revision,abilities:rows(s).map(row=>({...row,enabled:enabled.has(row.id)})),
    packages:s.packages.map(({id,name}) => ({id,name,canRemove:true})),
    presets:[{name:developer,protected:true},...s.presets.map(({name})=>({name,protected:false}))],
    interfaces:s.packages.flatMap(p=>p.ui.map(item=>({...item,source:p.id,active:enabled.has(item.abilityId)})))}};
}
function validatePackage(input,s) {
  const single = input?.schema === 'surfcore.kernel-ability/1';
  const pack = single ? {id:input.id,name:input.name,abilities:[input],ui:input.ui ?? []} : input;
  if (!single && pack?.schema !== 'surfcore.kernel-extension/1') throw Error('文件缺少内核能力或扩展包声明');
  if (!idOK(pack.id) || !label(pack.name) || !Array.isArray(pack.abilities) || !pack.abilities.length || pack.abilities.length > 128 || s.packages.some(p=>p.id===pack.id)) throw Error('包编号重复或清单不完整');
  const used = new Set(rows(s).map(x=>x.id));
  const abilities = pack.abilities.map(a => {
    if (!idOK(a?.id) || used.has(a.id) || !label(a.name) || (a.wasm ? (a.steps !== undefined || !wasmBytes(a.wasm)) : !validPipeline(a.steps)) || typeof a.defaultEnabled !== 'boolean') throw Error('能力编号、启用状态或执行步骤无效');
    used.add(a.id); return {id:a.id,name:a.name,...(a.wasm ? {wasm:{abi:a.wasm.abi,base64:a.wasm.base64}} : {steps:a.steps}),defaultEnabled:a.defaultEnabled};
  });
  const ui = pack.ui ?? [];
  if (!Array.isArray(ui) || ui.length > 32 || ui.some(u=>!label(u?.name) || !abilities.some(a=>a.id===u.abilityId))) throw Error('界面必须指定同包的能力');
  const names = new Set();
  const interfaces = ui.map(({name,abilityId,form,html}) => {
    if (names.has(name)) throw Error('同包的界面名称须唯一');
    names.add(name);
    if (html !== undefined && (typeof html !== 'string' || html.length>65536)) throw Error('自定义界面超过上限');
    const artwork = html ? {html} : {};
    if (form === undefined) return {name,abilityId,...artwork};
    if (!form || typeof form !== 'object' || Array.isArray(form)) throw Error('需要界面表单声明');
    const {control='textarea',inputLabel='输入文本',submitLabel='运行',resultLabel='结果',description='',options=[]} = form;
    if (!['input','textarea','select'].includes(control) || ![inputLabel,submitLabel,resultLabel].every(label) ||
        typeof description !== 'string' || description.length > 500 || !Array.isArray(options) || options.length > 64 ||
        options.some(item => !label(item)) || new Set(options).size !== options.length ||
        (control === 'select') !== (options.length > 0)) throw Error('界面控件、文字或选项不完整');
    return {name,abilityId,...artwork,form:{control,inputLabel,submitLabel,resultLabel,description,options}};
  });
  return {id:pack.id,name:pack.name,abilities,ui:interfaces};
}
export function createAbilityCatalog({dir,authorize,sessionAbility}) {
  let store;
  function read() {
    if (!fs.existsSync(dir)) return initial();
    const result = (store ??= createStore({dir})).readJsonChecked('catalog');
    if (result.reason === 'missing') return initial();
    if (!result.ok || !Number.isSafeInteger(result.value?.revision)) throw Error('能力存档需要恢复');
    return result.value;
  }
  function snapshot() {try {return view(read());} catch {return fail('storage','能力存档无法读取');}}
  function change(req) {
    store ??= createStore({dir});
    if (!store.acquireLock().ok) return fail('busy','能力设置正在写入');
    try {
      const s = read();
      if (req.revision !== s.revision) return fail('revision','能力设置已经更新');
      switch (req.action) {
        case 'import': {
          if (s.packages.length >= 128) return fail('limit','扩展包已达上限');
          const p = validatePackage(req.document,s); s.packages.push(p);
          s.enabled.push(...p.abilities.filter(a=>a.defaultEnabled).map(a=>a.id)); break;
        }
        case 'remove': {
          const pack = s.packages.find(item => item.id === req.id);
          if (!pack) return fail('input','找不到已导入的能力包');
          const removed = new Set(pack.abilities.map(item => item.id));
          s.packages = s.packages.filter(item => item.id !== pack.id);
          s.enabled = s.enabled.filter(id => !removed.has(id));
          for (const preset of s.presets) preset.enabled = preset.enabled.filter(id => !removed.has(id));
          break;
        }
        case 'set': {
          if (!rows(s).some(a=>a.id===req.id) || typeof req.enabled !== 'boolean') return fail('input','能力或开关值无效');
          s.enabled=s.enabled.filter(x=>x!==req.id); if(req.enabled)s.enabled.push(req.id); break;
        }
        case 'save': {
          if (!label(req.name) || req.name===developer || s.presets.some(p=>p.name===req.name) || s.presets.length>=128) return fail('name','预设名称不可用');
          s.presets.push({name:req.name,enabled:[...s.enabled]}); break;
        }
        case 'apply': {
          const preset = req.name===developer ? rows(s).filter(a=>a.defaultEnabled).map(a=>a.id) : s.presets.find(p=>p.name===req.name)?.enabled;
          if (!preset) return fail('name','找不到预设'); s.enabled=[...preset];break;
        }
        default:return fail('input','不支持的设置操作');
      }
      s.revision++; store.writeJson('catalog',s);return view(s);
    } catch(e) {return fail('change',String(e.message).slice(0,140));} finally {store.releaseLock();}
  }
  async function execute(s, {id,source}, input, current, signal) {
    const changed = () => fail('changed','调用期间设置或当前实例已变更');
    if (!current()) return changed();
    const custom = imported(s,id);
    if (custom) {
      const value = custom.wasm ? await runWasm(custom.wasm,input,signal) : runPipeline(custom.steps,input);
      return current() ? {ok:true,value} : changed();
    }
    const native = nativeAbilities.get(id);
    if (!native.session) return {ok:true,value:native.run(input)};
    const receipt = await sessionAbility?.({id,source,parameters:input,isCurrent:current,signal});
    if (!current()) return changed();
    if (receipt?.current() !== true) return fail('unknown','本次可用资料或结果尚未确认');
    return {ok:true,value:receipt.value};
  }

  // The assembly binds this entry only to a live installed module. Its applied rule owns the call site.
  async function invokeForModule({id,parameters,source,isCurrent,signal}) {
    try {
      const s = read();
      const definition = imported(s,id);
      if (!definition && !nativeAbilities.has(id)) return fail('missing','清单中没有这项能力');
      const current = () => {
        if (signal.aborted || !isCurrent()) return false;
        const latest = read();
        return latest.revision === s.revision ||
          JSON.stringify(imported(latest,id)) === JSON.stringify(definition);
      };
      return await execute(s,{id,source},structuredClone(parameters),current,signal);
    } catch { return fail('input','能力输入或执行结果无法处理'); }
  }

  async function invoke({id,parameters,source,isCurrent}) {
    try {
      const s=read(); if(!s.enabled.includes(id)) return fail('disabled','能力未启用');
      if(!isCurrent() || typeof authorize !== 'function') return fail('unknown','自主意识尚未就绪');
      const input=structuredClone(parameters), request={id,parameters:structuredClone(input),source,requestId:randomUUID()};
      const verdict=await authorize(request,isCurrent);
      if (verdict?.decision!=='allow') return fail(verdict?.decision==='deny'?'denied':'unknown','本次调用未获自主意识许可');
      const current = () => isCurrent() && verdict.isCurrent?.() === true && read().revision === s.revision;
      return await execute(s,{id,source},input,current,verdict.signal);
    } catch {return fail('input','授权或能力输入无法处理');}
  }
  return {snapshot,change,invoke,invokeForModule};
}
