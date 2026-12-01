// Stages are opt-in for old plans. An explicit user response is a terminal stage.
export function stagedPlan(plan) {
  return plan.phases?.[0]?.execution != null;
}

export function checkStages(plan, effects, feedbackEffects = [], audited = false) {
  const phases = plan.phases ?? [];
  if (!phases.some(phase => phase.execution != null)) return;
  if (!plan.target || phases[0].execution?.effect !== plan.target) throw Error('first phase must match target');
  for (const [index, phase] of phases.entries()) {
    const action = phase.execution;
    if (action === null) {
      // A conditional tail stays in the plan without granting permission to dispatch.
      if (phases.slice(index).some(later => later.execution !== null)) throw Error('条件待定阶段之后的动作应在条件明确时重新审核');
      break;
    }
    if (!action || !Number.isSafeInteger(action.afterMinutes) || action.afterMinutes < 0 || action.afterMinutes > 525600 ||
        (index === 0 && action.afterMinutes !== 0)) throw Error('invalid phase delay');
    if (action.kind === '用户反馈') {
      if (index === 0 || index !== phases.length - 1 || action.effect !== null ||
          !feedbackEffects.includes(phases[index-1].execution?.effect)) throw Error('user feedback must follow a registered feedback request and be the last phase');
    } else if (action.kind !== '行动' || !effects.includes(action.effect) || (audited && phase.actionReview?.selected !== action.effect)) {
      throw Error('invalid or unaudited phase effect');
    }
  }
}
