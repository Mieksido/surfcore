/** 有限声明式条件；只解释开发者已登记约定，不执行表达式/脚本，不自行分级。 */
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const keys=(v,k)=>object(v)&&Object.keys(v).sort().join(',')===[...k].sort().join(',');
const scalar=v=>typeof v==='boolean'||typeof v==='string'&&v.length<=2000||typeof v==='number'&&Number.isFinite(v)&&!Object.is(v,-0);
export function validPolicyPath(path) {
  return Array.isArray(path) && path.length >= 2 && path.length <= 10 && ['scope','parameters'].includes(path[0])
    && path.every(key => typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key)
      && !['__proto__','prototype','constructor'].includes(key));
}
export function validButlerPolicy(p){
  if(!keys(p,['schema','all'])||p.schema!=='surfcore.butler-policy/1'||!Array.isArray(p.all)||!p.all.length||p.all.length>64)return false;
  const seen=new Set();
  return p.all.every(c=>{
    if(!object(c)||typeof c.id!=='string'||!/^[a-z][a-z0-9._-]{0,95}$/.test(c.id)||seen.has(c.id)
      ||!validPolicyPath(c.path))return false;
    seen.add(c.id);
    if(c.op==='eq')return keys(c,['id','path','op','value'])&&scalar(c.value);
    if(c.op==='in')return keys(c,['id','path','op','values'])&&Array.isArray(c.values)&&c.values.length>0&&c.values.length<=64&&c.values.every(scalar);
    if(c.op==='range')return keys(c,['id','path','op','min','max'])&&typeof c.min==='number'&&typeof c.max==='number'
      &&Number.isFinite(c.min)&&Number.isFinite(c.max)&&c.min<=c.max;
    return false;
  });
}
function readPolicyPath(value, path) {
  for (const key of path) {
    const field = object(value) ? Object.getOwnPropertyDescriptor(value, key) : undefined;
    if (!field || !Object.hasOwn(field, 'value')) return undefined;
    value = field.value;
  }
  return value;
}
export function modelObservations(policy, request, visiblePaths) {
  if (!validButlerPolicy(policy)) return { decision: 'fault', code: 'rule.contract.missing' };
  const conditions = [];
  for (const condition of policy.all) {
    const observed = readPolicyPath(request, condition.path);
    if (!scalar(observed)) return { decision: 'fault', code: 'rule.context.missing', checks: [condition.id] };
    if (!visiblePaths || visiblePaths.has(condition.path.join('.'))) conditions.push({ condition, observed });
  }
  return { conditions };
}
export function evaluateButlerPolicy(context){
  const p=context?.capability?.gate?.policy;
  if(context?.capability?.gate?.level!==1||!validButlerPolicy(p))return {decision:'fault',code:'rule.contract.missing'};
  const failed=[],missing=[];
  for(const c of p.all){
    const v=readPolicyPath(context.request,c.path);
    if(!scalar(v)){missing.push(c.id);continue;}
    const ok=c.op==='eq'?v===c.value:c.op==='in'?c.values.some(x=>x===v):typeof v==='number'&&Number.isFinite(v)&&v>=c.min&&v<=c.max;
    if(!ok)failed.push(c.id);
  }
  // 缺资料是故障；不能把未知判断解释为明确反对，更不能放行。
  return missing.length?{decision:'fault',code:'rule.context.missing',checks:missing}
    :failed.length?{decision:'deny',code:'rule.conditions.denied',checks:failed}
    :{decision:'allow',code:'rule.conditions.allowed',checks:p.all.map(c=>c.id)};
}
