import {isOwnerMemoryViewer} from '../kernel/memory/identity.js';
import {bindingError} from '../kernel/nexus/integration/binding-issue.mjs';
import {createDshModelSession} from './dsh-model-session.mjs';

const nonblank = text => typeof text === 'string' && Boolean(text.trim());

// Register the returned object as nexusBinding. The desktop owns the grant and
// must publish a new snapshot before notifying listeners of any authorization change.
export function createDshNexusBinding(modelPort, {readGrant, subscribe, readSessionPrompt}) {
  if (typeof readGrant !== 'function' || typeof subscribe !== 'function') {
    throw new TypeError('configure the host-owned Nexus grant source');
  }
  return Object.freeze({
    subscribe(changed) { return subscribe(changed); },
    resolve(kernel, hostPorts) {
      const grant = readGrant();
      if (!grant) return null;
      const result = grant.resolve(kernel, hostPorts);
      if (!result) return null;
      const isCurrent = () => {
        try { return readGrant() === grant; }
        catch { return false; }
      };
      if (!isCurrent()) throw bindingError('nexus.binding.unavailable');
      const {sessionOptions: options, readPracticeStatus} = result;
      if (!nonblank(options?.identity) || !nonblank(options.profile?.card)) throw bindingError('nexus.persona.unavailable');
      if (!nonblank(options.scope) || (!isOwnerMemoryViewer(options.viewer) && !['private', 'group'].includes(options.viewer?.kind))) throw bindingError('nexus.memory.scope.unknown');
      if (typeof options.allowModel !== 'function') throw bindingError('nexus.memory.permission.unknown');
      function readWhileCurrent(read) {
        if (!isCurrent()) return null;
        const value = read();
        return isCurrent() ? value : null;
      }
      const activeSession = createDshModelSession(modelPort, {
        readSessionPrompt,
        deferRouteCheck: typeof grant.isRuntimeCurrent === 'function',
        resolveCloudSelection: role => readWhileCurrent(() => grant.readCloudSelection(role)),
      });
      return {
        ...result,
        isGrantCurrent() {
          try {
            if (grant.isRuntimeCurrent) return readWhileCurrent(grant.isRuntimeCurrent) === true;
            return readWhileCurrent(() => grant.readCloudSelection())?.verified === true;
          }
          catch { return false; }
        },
        readPracticeStatus: () => readWhileCurrent(() => readPracticeStatus?.()),
        sessionOptions: {
          ...options,
          activeSession,
          allowModel: record => readWhileCurrent(() => options.allowModel(record)) === true,
        },
      };
    },
  });
}
