import {hasSourceQuote} from './source-excerpts.js';

export function validateBelief(world, observations) {
  if (world.世界观处置 === '只记忆') {
    if (world.采信来源编号 !== '无' || world.采信原文 !== '无') throw Error('只记忆时采信来源编号和采信原文应填无');
    return;
  }
  if (['低','未知'].includes(world.可信度)) throw Error('采信需要可靠依据');
  if (world.信息价值判断 !== '有新增价值') throw Error('采信需要有新增价值');
  if (!world.依据.includes(world.采信来源编号)) throw Error('采信来源须在本轮选定的依据内');
  const source = observations.find(item => item.id === world.采信来源编号);
  if (world.采信原文 === '无' || !hasSourceQuote(source, world.采信原文)) throw Error('采信原文必须逐字来自所选资料');
}

// Accepted thoughts are append-only. Rebuild the belief timeline from them so that
// opening an old snapshot never attributes a confidence score to an earlier model.
export function beliefRows(thoughts = []) {
  const beliefs = new Map();
  for (const {basis, state, recordedAt} of thoughts) {
    if (!state || state.世界观处置 !== '采信') continue;
    const previous = beliefs.get(state.取代认识);
    if (previous?.条目状态 === '当前') {
      Object.assign(previous, {条目状态:'已过期',结束时间:recordedAt,取代依据:basis});
    }
    beliefs.set(basis, {编号:basis,依据:basis,记录时间:recordedAt,条目状态:'当前',认识:state.世界观,
      可信度:state.可信度,可靠性依据:state.可靠性依据,信息价值判断:state.信息价值判断,信息价值:state.信息价值,来源:state.依据,
      ...(state.采信来源编号 ? {采信来源编号:state.采信来源编号,采信原文:state.采信原文} : {})});
  }
  return [...beliefs.values()];
}
