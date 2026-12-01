import { existsSync } from 'node:fs';
import { createStore } from '../store/persist.js';

const schema = 'surfcore.information-flow/1';
// These are the connections the kernel can run. Users select connections in their files.
const supportedEdges = [
  ['recognition','analysis'],
  ...['confirmed-memory','worldview-training','value-training','ideal-training','behavior'].map(node => ['analysis',node]),
];

const verdicts = ['consent-allow','consent-deny','consent-unknown'];
const gateEdges = [
  ['level-two-request','action-context'], ['action-context','persona-decision'],
  ...verdicts.map(result => ['persona-decision',result]),
  ...verdicts.map(result => [result,'request-receipt']),
];
const labels = {
  'gate-request':'外接模块的一级或二级请求','level-two-request':'外接模块的二级请求','action-context':'本次动作、对象与场合',
  'persona-decision':'自主意识判定','consent-allow':'同意本次操作','consent-deny':'拒绝本次操作',
  'consent-unknown':'未取得有效判断','request-receipt':'回到原请求的小适配器',
  recognition:'外接模块识别（1）', analysis:'内核分析与记忆召回（2）',
  'confirmed-memory':'原始信息收录', 'worldview-training':'世界观训练（3）',
  'value-training':'价值观训练（4）', 'ideal-training':'理想训练（5）',
  behavior:'行为环（截止目的节点）（6）',
};
function issue(code, message) { return Object.assign(new Error(message), {code:'flow.' + code}); }
function validate(file) {
  const gate = ['gate-request','level-two-request'].includes(file?.entry);
  const supported = gate ? [[file.entry,'action-context'],...gateEdges.slice(1)] : supportedEdges;
  if (!file || Object.keys(file).some(k => !['schema','id','name','entry','edges'].includes(k)) || file.schema !== schema ||
      typeof file.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(file.id) || typeof file.name !== 'string' || !file.name.trim() || file.name.length > 100 ||
      (!gate && file.entry !== 'recognition') || !Array.isArray(file.edges) || file.edges.length < (gate ? gateEdges.length : 2) || file.edges.length > supported.length) {
    throw issue('format','请核对范本的版本、标识、名称、入口和连线。');
  }
  const keys = new Set(file.edges.map(edge => JSON.stringify(edge)));
  const edges = supported.filter(edge => keys.has(JSON.stringify(edge)));
  if (edges.length !== file.edges.length || edges[0]?.[0] !== file.entry) throw issue('edge','存在重复或不支持的连线，或缺少该入口必需的连接。');
  // Recognise the shipped predecessor by its whole validated definition. Custom flows keep their scope.
  if (file.entry === 'level-two-request' && file.id === 'level-two-consent' && file.name === '二级闸门判定信息流') {
    return {schema,id:file.id,name:'一/二级闸门判断信息流',entry:'gate-request',edges:[['gate-request','action-context'],...structuredClone(edges.slice(1))]};
  }
  return {schema:schema,id:file.id,name:file.name.trim(),entry:file.entry,edges:structuredClone(edges)};
}
export function flowBranches(definition) { return definition.edges.filter(([from]) => from === 'analysis').map(([,to]) => to); }
export function flowLabels() { return {...labels}; }
export function openFlowLibrary(dir) {
  const store = () => createStore({dir});
  function saved() {
    if (!existsSync(dir)) return [];
    const row = store().readJsonChecked('flows');
    if (row.reason === 'missing') return [];
    if (!row.ok || !Array.isArray(row.value)) throw issue('storage','无法读取已保存的信息流。');
    const seen = new Set();
    return row.value.map(item => {
      const flow = validate(item);
      if (seen.has(flow.id)) throw issue('storage','目录存在重复的流程标识。');
      seen.add(flow.id); return flow;
    });
  }
  function list() { return saved(); }
  function resolve(id = 'information-purpose') {
    const flow = list().find(item => item.id === id);
    if (!flow) throw issue('unknown','所选信息流不存在，请核对已导入的流程标识。');
    return flow;
  }
  function add(file) {
    const flow = validate(file), writer = store();
    if (!writer.acquireLock().ok) throw issue('busy','信息流目录正在保存，请重试。');
    try {
      const items = saved(), prior = items.find(item => item.id === flow.id);
      if (prior) {
        if (JSON.stringify(flow) !== JSON.stringify(prior)) throw issue('conflict','该标识已用于另一份流程，请在文件中换一个标识。');
        return {id:flow.id,reused:true};
      }
      writer.writeJson('flows',[...items,flow]);
      return {id:flow.id,reused:false};
    } finally { writer.releaseLock(); }
  }
  function hasGateFlow(level) {
    return [1,2].includes(level) && list().some(flow => flow.entry === 'gate-request' || (level === 2 && flow.entry === 'level-two-request'));
  }
  return {list,resolve,add,hasGateFlow,hasLevelTwoFlow:()=>hasGateFlow(2)};
}
