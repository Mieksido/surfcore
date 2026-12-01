import { reflect } from './reflect.js';
import {appraise} from './appraise.js';
// Called by the existing kernel heartbeat or after a visible event. No second scheduler.
export async function deliberate({nexus,profile,capabilities,memory,model,viewer,event,access,signal}){
 const state=nexus.snapshot();
 if(!state.running || state.pending || signal?.aborted)return [];
 if(viewer.channelId!==state.scope)throw Error('viewer mismatch');
 appraise(nexus,state.observations,capabilities,profile.values);
 if(model)await reflect({nexus,profile,memory,model,viewer,event,access,signal});
 return nexus.choices();
}
