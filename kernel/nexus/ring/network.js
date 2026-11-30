// All keys describe facts or affordances selected by the host, never executable tools.
const key = value => typeof value === 'string' && /^[a-z][a-z0-9_.-]{0,99}$/i.test(value);
export function plan(facts, target, capabilities, budget = 512) {
  if (facts.has(target)) return [];
  const todo = [{ facts, route: [], cost: 0 }];
  const best = new Map();
  while (todo.length && budget-- > 0) {
    todo.sort((a,b) => a.cost-b.cost);
    const current = todo.shift();
    if (current.facts.has(target)) return current.route;
    const fingerprint = JSON.stringify([...current.facts].sort());
    if ((best.get(fingerprint) ?? Infinity) <= current.cost) continue;
    best.set(fingerprint,current.cost);
    if (current.route.length >= 6) continue;
    for (const action of capabilities) {
      if (current.facts.has(action.effect) || !action.needs.every(k => current.facts.has(k))) continue;
      todo.push({facts:new Set([...current.facts,action.effect]),route:[...current.route,action],cost:current.cost+action.cost});
    }
  }
  return null;
}
export function catalogue(items) {
  if (!Array.isArray(items) || items.length>512) throw Error('invalid catalogue');
  const ids=new Set();
  for (const a of items) {
    if (!key(a.id)||ids.has(a.id)||!key(a.effect)||!Array.isArray(a.needs)||!a.needs.every(key)||!Number.isFinite(a.cost)||a.cost<=0||![1,2,3].includes(a.level)) throw Error('invalid affordance');
    if (a.retryOnEffect !== undefined && !key(a.retryOnEffect)) throw Error('invalid retry effect');
    ids.add(a.id);
  }
  return structuredClone(items);
}
export function rank({observations,values,ideals,capabilities,commitments,feedback,blocked}) {
  const current=new Map(observations.map(o=>[o.fact,o]));
  const facts=new Set([...current.values()].filter(o=>o.present && o.routable !== false).map(o=>o.fact));
  const actions=capabilities.filter(a=>!blocked.includes(a.id));
  const choices=[];
  for(const ideal of ideals){
    const basis=current.get(ideal.when);
    if (!basis?.present || facts.has(ideal.target) || !key(ideal.target) || !Object.hasOwn(values,ideal.value)) continue;
    const route=plan(facts,ideal.target,actions);
    const effort=route?.reduce((total,a)=>total+a.cost,0) ?? 0;
    const weight=values[ideal.value];
    const score=(weight+(commitments.includes(ideal.target)?1:0)+(feedback[ideal.target]??0)) * basis.confidence - effort*0.04;
    choices.push({target:ideal.target,value:ideal.value,basis:basis.id,reason:ideal.reason,score,route:route?.map(a=>a.id)??null});
  }
  return choices.sort((a,b)=>b.score-a.score || a.target.localeCompare(b.target));
}
