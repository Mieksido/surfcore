import {defaultVisionPrompt} from '../kernel/senses/transport.js';
import {codingWorkspaceInstruction} from './practice-coding.mjs';
import {buildPrompt} from '../kernel/expression/prompt.js';
import {buildSummaryPrompt} from '../kernel/conversation/summary.js';
import {butlerProtocol} from '../kernel/butler/model-session.js';
import {practiceInstruction} from '../kernel/nexus/ring/practice-session.js';

// The fixed excerpts come from the prompt builders. Never run a model to display them.
const excerpts = {
  expression:buildPrompt().system.trim(), butler:butlerProtocol, practice:practiceInstruction,
  conversation:buildSummaryPrompt().system, coding:codingWorkspaceInstruction('〈目录容量上限〉'), senses:defaultVisionPrompt,
};

import {presetDefinition} from '../kernel/brain/user-sessions.js';
import {flowModelRoles} from '../kernel/brain/config.js';
const definitions = [
      {id:'expression',name:'大脑表达',purpose:'结合当前人格、相关记忆和对话现场组织回复。',fixed:['怎么说话的固定规则','身份和偏好在前，表达规则在后','无法确定时说明，必要时输出沉默标记'],variable:['人格简报','召回的相关记忆','词汇表','当前对话历史','图像或声音摘要','当前接收者与输入']},
      {id:'butler',name:'管家判定（一级闸门）',purpose:'按主人设置与当前闸门判断是否允许本次能力调用。',fixed:['管家判断指令','允许、拒绝、未知的固定回执格式','主人为能力补充的固定说明'],variable:['能力来源、包编号和能力编号','本次获准提供的历史与条件字段']},
      {id:'practice',name:'实践',purpose:'检查获准步骤能否执行，执行结果另由工具回执确认。',fixed:['只核对已确定步骤','不得把准备判断当成实践结果'],variable:['人格卡、目的与步骤','实践提示词、执行条件和验收证据']},
      {id:'coding',name:'编码会话决策',purpose:'将自主意识提出的编码申请交主人决定后，再由所选编码会话执行。',fixed:['主人审批后才可续接','在主人指定目录编写和检查工具','写入目录上限和完全权限提醒'],variable:['已批准的用途、要求与验收方法','阶段方法和验收证据','实践目录容量上限','续接时获准带入的上轮状态和文件名']},
      {id:'conversation',name:'当前对话上下文',purpose:'按会话保留短期对话窗口并为后续摘要提供素材。',fixed:['各会话窗口独立轮转','摘要只压缩确实发生的内容'],variable:['当前窗口待摘要的发言和说话者','已有摘要与长度上限']},
      {id:'senses',name:'图像与声音识别任务',purpose:'执行用户提交的图像或声音识别任务，并保存其处理状态。',fixed:['图像使用用户的识别要求，留空时使用下方默认提示词','声音转录直接提交音频文件'],variable:['图像、抽帧时间或音频原件','图像识别要求和所选模型']},
    ];

// Project only what the owner panel displays. Keep source records and conversation IDs at their owners.
export function describeBrainSessions({brain, gate, senses, senseJobs, roles, bound, conversation, plans}) {
  const lanes = new Map((roles ?? []).map(row => [row.role, row]));
  const runningPlans = new Set(['dispatching', 'created', 'submitted']);
  const byId = new Map(definitions.map(row => [row.id,row]));
  const tasks = {analysis:'整合识别结果与召回的相关记忆。','worldview-training':'根据新信息检查世界观规律。','value-training':'根据新信息检查价值观条目。','ideal-training':'根据新信息检查理想条目。',behavior:'从当前与理想状态的差异判断是否形成目的。'};
  return ['butler',...Object.keys(flowModelRoles)].map(id => {
    const template = byId.get(id) ?? {id,name:flowModelRoles[id],purpose:tasks[id],fixed:[],variable:[]};
    const item = {...template, ...presetDefinition(id,brain.config?.presetEdits), custom:false, fixedExcerpt:excerpts[template.id]};
    switch (item.id) {
      case 'expression':
        return {...item, state:brain.pending > 0 ? 'busy' : brain.state === 'ready' ? 'idle' : brain.state ?? 'unknown', pending:brain.pending ?? null, model:brain.selected?.model ?? null};
      case 'butler': {
        const session = gate.modelSession;
        return {...item, state:gate.state === 'stopped' ? 'stopped' : session?.state ?? 'unknown', pending:gate.pending, session:session ? {state:session.state, generation:session.generation} : null};
      }
      case 'coding': {
        const items = plans?.items?.map(({engine,state,generation}) => ({engine, state, generation}));
        const state = !plans ? 'unknown' : !plans.available ? 'unmounted' : items?.some(row => runningPlans.has(row.state)) ? 'busy' : items?.length ? 'tracked' : 'unused';
        return {...item, state, items:items ?? []};
      }
      case 'conversation':
        return {...item, state:conversation ? (conversation.channels ? 'tracked' : 'unused') : 'unmounted', snapshot:conversation};
      case 'senses': {
        const jobs = senseJobs?.ok ? senseJobs.data.items.filter(job => job.active || job.state === 'unknown')
          .map(({kind,model,state}) => ({kind,model,state})) : null;
        const active = senseJobs?.ok && senseJobs.data.items.some(job => job.active);
        // The service can also be busy changing models or closing, without any recognition running.
        const verifiedIdle = senses?.ok && !senses.data.busy && jobs?.length === 0;
        return {...item, state:active ? 'busy' : verifiedIdle ? 'idle' : 'unknown', jobs};
      }
      default: {
        const lane = lanes.get(item.id);
        return {...item, state:lane?.state ?? (bound ? 'unknown' : 'unmounted'), rotation:Number.isInteger(lane?.turn) ? {generation:lane.generation, turn:lane.turn, lastNode:lane.lastNode ?? null} : null};
      }
    }
  }).concat((brain.config?.userSessions ?? []).map(session => ({
    ...session, custom:true, purpose:session.prompt.split('\n')[0].slice(0,120) || '处理上一个节点传来的文字。',
    state:'configured', fixed:[], variable:['本次节点输入的文字'],
  })));
}

