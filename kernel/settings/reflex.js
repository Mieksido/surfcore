/** 条件反射的可调参数；规则本身仍归目的、注意力、限频和收尾。 */
export const REFLEX_DEFAULTS = Object.freeze({
  purpose: Object.freeze({ enabled: true, quietStart: '23:30', quietEnd: '08:30', maxPerDay: 4, minGapMs: 3600000, firstDelayMs: 1800000 }),
  attention: Object.freeze({ questions: true, names: true, keywords: true, ambient: true, largeThreshold: 200 }),
  turnGuard: Object.freeze({ windowMs: 60000, maxPerWindow: 6, minGapMs: 0 }),
  closure: Object.freeze({ idleMs: 1200000, maxTurns: 30 }),
});
const ranges = {
  'purpose.maxPerDay': [0, 100], 'purpose.minGapMs': [0, 604800000], 'purpose.firstDelayMs': [0, 604800000],
  'attention.largeThreshold': [1, 1000000], 'turnGuard.windowMs': [1000, 86400000], 'turnGuard.maxPerWindow': [1, 10000],
  'turnGuard.minGapMs': [0, 86400000], 'closure.idleMs': [1000, 604800000], 'closure.maxTurns': [1, 10000],
};
export const reflexFailure = (code, message, hint, retryable = true) => ({ ok: false, error: { code: 'reflex.' + code, message, hint, retryable } });
export function validateReflexConfig(input) {
  const bad = () => reflexFailure('config.invalid', '条件反射设置格式或范围无效', '核对时间、整数范围与完整设置后重新保存；已有设置不变', false);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 4) return bad();
  const out = {};
  for (const [section, defaults] of Object.entries(REFLEX_DEFAULTS)) {
    const part = input[section];
    if (!part || typeof part !== 'object' || Array.isArray(part) || Object.keys(part).length !== Object.keys(defaults).length) return bad();
    out[section] = {};
    for (const [key, def] of Object.entries(defaults)) {
      const value = part[key];
      if (typeof value !== typeof def) return bad();
      if (typeof def === 'number') {
        const [min, max] = ranges[section + '.' + key];
        if (!Number.isSafeInteger(value) || value < min || value > max) return bad();
      } else if (typeof def === 'string' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return bad();
      out[section][key] = value;
    }
  }
  if (out.turnGuard.minGapMs > out.turnGuard.windowMs) return bad();
  return { ok: true, config: out };
}
