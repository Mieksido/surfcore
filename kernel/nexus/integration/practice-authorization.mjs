function verifiedPracticeStatus(readPracticeStatus,identity,scope) {
  if (typeof readPracticeStatus !== 'function') return null;
  try {
    const status = readPracticeStatus();
    if (status?.state !== 'verified' || status.execution !== 'host' || status.authorized !== true
      || status.dispatchReady !== true || status.identity !== identity || status.scope !== scope
      || !Array.isArray(status.capabilityIds)) return null;
    return {status,capabilityIds:new Set(status.capabilityIds.filter(id => typeof id === 'string'))};
  } catch {
    return null;
  }
}

export function verifiedPracticeCapabilities({readPracticeStatus,identity,scope,capabilities}) {
  const verified = verifiedPracticeStatus(readPracticeStatus,identity,scope);
  if (!verified) return null;
  if (verified.status.capabilityIds.length === 0) return [];
  const ready = (capabilities ?? []).filter(capability => [1,2,3].includes(capability?.level)
    && typeof capability.id === 'string' && verified.capabilityIds.has(capability.id));
  return ready.length ? ready : null;
}

// Preserve the exact prompt shown to the session in the ordinary conversation archive.
// The first user message contains the persona and node data; correction turns follow it.
export function withPracticeContext(messages,practice,inventory) {
  const firstUser = messages.findIndex(message => message.role === 'user');
  if (firstUser < 0) throw Error('missing Nexus judgment context');
  const guidance = '当前工具授权由宿主按本次判断读取。工具说明中的编号可用于构想计划。把立即执行的步骤限定在已核验清单内；工具未知或尚待授权时可保留自己的目的，并在计划中写明等待条件。目标是否达成要依据实际回执与现状。';
  return messages.map((message,index) => {
    if (index === 0 && message.role === 'system') return {...message,content:message.content+'\n'+guidance};
    if (index !== firstUser) return message;
    const data = JSON.parse(message.content);
    return {...message,content:JSON.stringify({...data,...(inventory && {当前个人与环境清单:inventory}),当前工具授权:practice})};
  });
}

export function hasCapability(readPracticeStatus,identity,scope,capabilities,ability,level) {
  const verified = verifiedPracticeStatus(readPracticeStatus,identity,scope);
  if (!verified) return false;
  return (capabilities ?? []).some(capability => capability?.id === ability
    && capability.level === level && verified.capabilityIds.has(ability));
}

export function createAuthorizedPracticeDelivery({deliver,readPracticeStatus,identity,scope,capabilities}) {
  if (typeof deliver !== 'function') throw Error('configure scoped Nexus delivery');
  return async (step,context) => {
    if (step?.scope !== scope || context?.signal?.aborted) return {decision:'denied'};
    const deniedBeforeDispatch = {decision:'denied', beforeDispatchAuthorizationDenied:true};
    if (!hasCapability(readPracticeStatus,identity,scope,capabilities,step.ability,step.level)) return deniedBeforeDispatch;
    const {onAuthorizationLost, ...deliveryContext} = context ?? {};
    let authorizationLost = false;
    let entered = false;
    const isAuthorized = () => {
      if (authorizationLost || context?.signal?.aborted) return false;
      if ((!context?.isAuthorized || context.isAuthorized() === true) && step.scope === scope && hasCapability(readPracticeStatus,identity,scope,capabilities,step.ability,step.level)) return true;
      // A restored grant applies to future actions, not this interrupted dispatch.
      authorizationLost = true;
      if (entered) onAuthorizationLost?.();
      return false;
    };
    if (!isAuthorized()) return deniedBeforeDispatch;
    entered = true;
    const receipt = await deliver(step, {
      ...deliveryContext,
      isAuthorized,
      observe: observation => isAuthorized() && context?.observe?.(observation) === true,
    });
    if (!isAuthorized()) return {status:'unknown'};
    // Only this wrapper can attest that deliver was never entered.
    if (receipt?.beforeDispatchAuthorizationDenied) return {...receipt,beforeDispatchAuthorizationDenied:false};
    return receipt;
  };
}
