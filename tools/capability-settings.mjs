/** Build the gate used by the installed generation from the author's gate and the owner's choice. */
import {isDeepStrictEqual} from 'node:util';
import {validButlerPolicy} from '../kernel/butler/policy.js';

export const profileProtocol = 'surfcore.capability-settings/1';
export function validAuthorDefaults(pack, manifest) {
  if (!Object.hasOwn(pack, 'capabilityDefaultDisabled')) return true;
  const ids = pack.capabilityDefaultDisabled;
  if (!Array.isArray(ids)) return false;
  const declared = new Set(manifest.capabilities.map(cap => cap.id));
  return new Set(ids).size === ids.length && ids.every(id => declared.has(id));
}

export function disabledCapabilities(pack, settings) {
  const disabled = new Set(pack.capabilityDefaultDisabled ?? []);
  for (const [id, {enabled}] of Object.entries(settings)) {
    if (enabled) disabled.delete(id);
    else disabled.add(id);
  }
  return disabled;
}

export function applySettings(manifest, settings) {
  const declared = new Map(manifest.capabilities.map(cap => [cap.id,cap]));
  for (const [id,setting] of Object.entries(settings)) {
    const cap = declared.get(id);
    if (!cap || typeof setting?.enabled !== 'boolean' || (![1,2,3].includes(setting.level) && !(setting.level === 2.5 && cap.gate.level === 2.5)))
      return {ok:false, code:'settings.invalid', message:'能力或设置与当前清单不匹配'};
    if (setting.level === cap.gate.level) {
      if (setting.level === 1 && setting.policy !== undefined && !isDeepStrictEqual(setting.policy, cap.gate.policy)) {
        return {ok:false, code:'settings.policy-conflict', message:`${id} 保存的一级监管条件与模块声明不同。已保留当前设置。`, hint:'如决定采用作者条件，可在模块行星页应用「开发者默认」后重试。此操作会恢复整组能力设置。'};
      }
      continue;
    }
    const gate = {level:setting.level,reason:'用户在模块能力设置中选择的等级'};
    if (gate.level === 1) {
      if (!validButlerPolicy(setting.policy)) return {ok:false, code:'settings.policy', message:`${id} 缺少有效的一级监管条件。当前设置已保留，请在能力栏填写一级监管条件后重试。`};
      gate.policy = structuredClone(setting.policy);
    }
    cap.gate = gate;
  }
  return {ok:true};
}
