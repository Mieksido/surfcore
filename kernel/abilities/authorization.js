import {createPersonaConsentReader,askPersonaConsent} from '../gates/persona-consent.js';

// The grant describes what may be disclosed for this individual kernel call.
export function createAbilityAuthorization(readBinding) {
  const read = createPersonaConsentReader(() => {
    const binding = readBinding();
    if (!binding) return null;
    const options = binding.options;
    return {source:binding.source,options:{...options,levelOneConsent:options.kernelAbilityConsent}};
  });
  return async (request, callerCurrent) => {
    const view = read();
    if (!view) return {decision:'unknown'};
    const signal = AbortSignal.any([view.signal,AbortSignal.timeout(45000)]);
    const isCurrent = () => !signal.aborted && callerCurrent() && read() === view;
    try {
      const result = await askPersonaConsent(view,{request},{signal},isCurrent);
      return {decision:result.decision,isCurrent,signal};
    } catch { return {decision:'unknown'}; }
  };
}
