import {readFileSync} from 'node:fs';
import {uiAsset} from './ui-assets.mjs';
import {goalIsOpen,goalConfirmationEvidence} from '../ring/index.js';

export const ringPages = new Map([
    ['/', 'live.html'], ['/settings', 'settings.html'],
    ...['theme.css','transport.mjs','live.mjs','inspector.mjs','calendar.mjs','tasks.mjs','settings.mjs'].map(name => ['/ui/'+name, name]),
  ].map(([route,name]) => [route, {
    type: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript',
    content: name === 'live.html' ? uiAsset(name).replace('</main>',
      '<section class="panel" id="information-flows" aria-labelledby="flow-title"><h2 id="flow-title">信息流</h2><div id="flow-controls"></div><output role="status">正在读取信息流…</output><div id="flow-list"></div></section></main><script type="module" src="./ui/information-flows.mjs"></script>') : name === 'theme.css' ? uiAsset(name) + '\n' + readFileSync(new URL('./information-flows.css',import.meta.url),'utf8') : uiAsset(name),
  }]));

ringPages.set('/ui/information-flows.mjs',{type:'text/javascript',content:readFileSync(new URL('./information-flows.mjs', import.meta.url),'utf8')});

ringPages.set('/ui/inventory-panel.mjs',{type:'text/javascript',content:readFileSync(new URL('./inventory-panel.mjs', import.meta.url),'utf8')});

ringPages.set('/ui/persona-card-panel.mjs',{type:'text/javascript',content:readFileSync(new URL('./persona-card-panel.mjs', import.meta.url),'utf8')});

export function ringState(driver) {
  const snapshot=driver.nexus.snapshot();
  const receipts=snapshot.goals.flatMap(goal=>{
    if (!goalIsOpen(goal)) return [];
    if (goal.status==='等待用户反馈') {
      const observationId=goal.phaseHistory.at(-1)?.evidence;
      const question=snapshot.inputs.find(item=>item.id===observationId)?.text;
      return observationId ? [{goalId:goal.id,observationId,reply:true,label:question??goal.目的}] : [];
    }
    return goalConfirmationEvidence(goal).map(r=>({goalId:goal.id,observationId:r.observation,label:goal.目的+' · '+r.effect+' · '+r.observation}));
  });
  const nodes=driver.ring();
  const unavailable=new Set(nodes.目的.filter(row=>['暂不可用','未知'].includes(row.规划依据可用性)).map(row=>row.编号));
  return {nodes,settings:driver.settings(),valuePolicy:snapshot.valuePolicy.settings,memoryReview:snapshot.review.settings,receipts,planningRetries:snapshot.goals.filter(goal=>goalIsOpen(goal) && !unavailable.has(goal.id) && goal.planFailure?.retryAt===null).map(goal=>({id:goal.id,label:goal.目的})),judgmentRetry:snapshot.judgmentRetry,
    unknownStep:snapshot.pending?.status==='unknown' ? {id:snapshot.pending.id,ability:snapshot.pending.ability} : null};
}

export const mutationPaths = ['/settings','/confirm','/reply','/retry-judgment','/retry-planning','/memory-review','/value-policy','/verify-non-execution'];
export async function mutateRing(path,opts,{driver,now=Date.now}) {
  if (!mutationPaths.includes(path)) throw Error('unknown action');
  if(path==='/value-policy'){
    driver.nexus.configureValuePolicy(opts);
  }else if(path==='/memory-review'){
    driver.nexus.configureReview(opts);
  }else if(path==='/retry-judgment'){
    if (!driver.nexus.retryJudgment(opts?.basis)) throw Error('invalid judgment retry');
  }else if(path==='/retry-planning'){
    if (!driver.nexus.retryPlanning(opts?.goalId)) throw Error('invalid planning retry');
  }else if(path==='/verify-non-execution'){
    if (!driver.nexus.verifyNonExecution(opts?.stepId,opts?.evidence)) throw Error('invalid step verification');
  }else if(path==='/reply'){
    if(!driver.nexus.receiveReply(opts.goalId,opts.observationId,opts.note,now(),opts.submissionId))throw Error('invalid reply');
  }else if(path==='/confirm'){if(!driver.nexus.confirmGoal(opts.goalId,opts.observationId,opts.note,now(),opts.submissionId))throw Error('invalid confirmation');}else{if(typeof opts?.enabled!=='boolean')throw Error('invalid settings');
  driver.configureIdle(opts);}
}
