import {practiceInstruction} from '../../session-prompts.js';
export {practiceInstruction};

// The practice conversation reads the approved step. Only the delivery port can perform it.
export async function preparePractice({step, goal, card, complete, signal}) {
  const phase = goal?.plan?.phases?.[step.phaseIndex ?? 0];
  const payload = {人格卡:card,目的:goal?.目的 ?? step.goal,已定步骤:{编号:step.id,能力:step.ability,效果:step.effect},
    实践提示词:goal?.plan?.实践提示词 ?? phase?.method ?? goal?.plan?.method ?? '读取已登记的信息来源。',
    验收证据:phase?.evidence ?? goal?.plan?.milestone ?? step.effect,执行条件:goal?.plan?.condition ?? null};
  const schema = {type:'object',additionalProperties:false,required:['准备结果','步骤编号','依据'],properties:{
    准备结果:{type:'string',enum:['就绪','待补充']},步骤编号:{type:'string',enum:[step.id]},依据:{type:'string',minLength:1,maxLength:400}}};
  const answer = await complete({schema,tools:[],signal,trace:{role:'practice',node:'准备实践',basis:goal?.basis,goalId:step.goalId,stepId:step.id},messages:[
    {role:'system',content:practiceInstruction},
    {role:'user',content:JSON.stringify(payload)}]});
  signal?.throwIfAborted();
  if (typeof answer?.text !== 'string' || answer.text.length > 2400) throw Error('实践会话回执格式无效');
  const value = JSON.parse(answer.text);
  if (value?.步骤编号 !== step.id || !['就绪','待补充'].includes(value.准备结果) || typeof value.依据 !== 'string' || !value.依据.trim() || value.依据.length > 400) throw Error('实践会话回执与当前步骤不符');
  return value;
}
