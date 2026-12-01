// A perceived opportunity describes reality. The same facts can yield several incompatible priorities.
// The appraisal uses effect meanings supplied by the host catalogue, independent of action names.
export function appraise(nexus, facts, affordances, interests) {
  for(const fact of facts){
    if(!fact.present)continue;
    for(const action of affordances){
      for(const meaning of action.meanings??[]){
        if(!meaning.context.some(tag=>fact.tags?.includes(tag)))continue;
        if(!Object.hasOwn(interests,meaning.value))continue;
        nexus.consider({when:fact.fact,target:action.effect,value:meaning.value,
          reason:`${fact.text??fact.fact}；${meaning.description}`});
      }
    }
  }
  return nexus.choices();
}
