/** 管家规则端口：仅一级。可信装配注入确定规则，不接模型，不接二级判断。 */
import { evaluateButlerPolicy } from './policy.js';
export function createButlerRuleControl({ judgeRule = evaluateButlerPolicy } = {}) {
  const ready = typeof judgeRule === 'function';
  function judge(context, { signal } = {}) {
    // 即使装配误路由，二级/三级也不能到达管家规则。
    if (!ready || signal?.aborted || context?.capability?.gate?.level !== 1)
      return { decision: 'fault' };
    return judgeRule(structuredClone(context), { signal });
  }
  return { ready, judge };
}
