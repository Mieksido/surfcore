/** 条件反射只解释有限数据；模块补丁代码不进入内核、不调用模型。 */
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const keys = (v, names) => obj(v) && Object.keys(v).sort().join(',') === [...names].sort().join(',');
const id = v => typeof v === 'string' && /^[a-z][a-z0-9._-]{0,95}$/.test(v);
const scalar = v => typeof v === 'boolean' || typeof v === 'string' && v.length <= 2000 || typeof v === 'number' && Number.isFinite(v) && !Object.is(v, -0);
function conditions(list) {
  return Array.isArray(list) && list.length <= 32 && list.every(c => {
    if (!obj(c) || !Array.isArray(c.path) || c.path.length < 2 || c.path.length > 10 || !['scope', 'parameters'].includes(c.path[0])
      || c.path.some(k => typeof k !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(k) || ['constructor', 'prototype', '__proto__'].includes(k))) return false;
    if (c.op === 'eq') return keys(c, ['path', 'op', 'value']) && scalar(c.value);
    if (c.op === 'in') return keys(c, ['path', 'op', 'values']) && Array.isArray(c.values) && c.values.length > 0 && c.values.length <= 64 && c.values.every(scalar);
    return c.op === 'range' && keys(c, ['path', 'op', 'min', 'max']) && typeof c.min === 'number' && typeof c.max === 'number'
      && Number.isFinite(c.min) && Number.isFinite(c.max) && c.min <= c.max;
  });
}
export function validReflexPolicy(p) {
  if (!keys(p, ['schema', 'arcs', 'otherwise']) || p.schema !== 'surfcore.reflex-policy/1' || p.otherwise !== 'deny'
    || !Array.isArray(p.arcs) || !p.arcs.length || p.arcs.length > 32) return false;
  const ids = new Set();
  return p.arcs.every(a => {
    if (!keys(a, ['id', 'scope', 'when', 'decision']) || !id(a.id) || ids.has(a.id) || !conditions(a.scope) || !conditions(a.when)
      || !['allow', 'deny'].includes(a.decision)) return false;
    ids.add(a.id); return true;
  });
}
function matches(list, request) {
  let unknown = false;
  for (const c of list) {
    let value = request;
    for (const k of c.path) {
      const d = obj(value) ? Object.getOwnPropertyDescriptor(value, k) : null;
      value = d && Object.hasOwn(d, 'value') ? d.value : undefined;
    }
    if (value === undefined) { unknown = true; continue; }
    const yes = c.op === 'eq' ? value === c.value : c.op === 'in' ? c.values.some(v => v === value)
      : typeof value === 'number' && Number.isFinite(value) && value >= c.min && value <= c.max;
    if (!yes) return false;
  }
  return unknown ? null : true;
}
export function evaluateReflexPolicy(context) {
  const policy = context?.capability?.gate?.reflex;
  if (context?.capability?.gate?.level !== 2.5 || !validReflexPolicy(policy)) return { decision: 'fault', code: 'reflex.policy.invalid' };
  for (const arc of policy.arcs) {
    const scope = matches(arc.scope, context.request);
    if (scope === false) continue;
    if (scope === null) return { decision: 'fault', code: 'reflex.context.missing', checks: [arc.id] };
    const when = matches(arc.when, context.request);
    if (when === null) return { decision: 'fault', code: 'reflex.context.missing', checks: [arc.id] };
    if (when) return { decision: arc.decision, code: 'reflex.matched', checks: [arc.id] };
  }
  return { decision: 'deny', code: 'reflex.unmatched', checks: [] };
}
