import {practiceIssue,samePracticeRoot} from './practice-workspace.mjs';

export const sourceToolName='surfcore_write_source';
const sourceTool={type:'function',name:sourceToolName,description:'在主人指定的实践目录内新建 UTF-8 源文件。file 为相对路径。',
  inputSchema:{type:'object',additionalProperties:false,required:['file','content'],properties:{file:{type:'string'},content:{type:'string'}}}};
const disabled=['hooks','view_image','goals','image_generation','apps','plugins','browser_use','computer_use','code_mode','code_mode_host','multi_agent','multi_agent_v2','shell_tool','unified_exec','skill_mcp_dependency_install'];
export const serverArgs=['app-server','--listen','stdio://',...disabled.flatMap(feature=>['--disable',feature])];
export const codexBoundary=()=>practiceIssue('boundary','Codex 未确认受限写入环境，请核对宿主能力或选择 DSH');

export async function prepareCodingThread(rpc,{cwd,assertCurrent,record}) {
  const settings=await rpc('config/read',{cwd,includeLayers:false});
  if (!settings?.config || typeof settings.config!=='object') throw codexBoundary();
  const config={web_search:'disabled'};
  for (const name of Object.keys(settings.config.mcp_servers ?? {})) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw codexBoundary();
    config['mcp_servers.'+name+'.enabled']=false;
  }
  const scope={cwd,environments:[],selectedCapabilityRoots:[],runtimeWorkspaceRoots:[],config};
  // Read the working thread's effective policy before disclosing its plan.
  // Environment-backed tools have no executor. Source writes go through the owner's scoped host tool.
  const work = await rpc('thread/start', {...scope, approvalPolicy:'never', dynamicTools:[sourceTool]});
  assertCurrent();
  const id = work?.thread?.id;
  if (!samePracticeRoot(cwd, work?.cwd)) throw codexBoundary();
  if (work.sandbox?.type !== 'dangerFullAccess') { record('permission'); return null; }
  if (typeof id !== 'string' || !id || id.length > 256 || work.approvalPolicy !== 'never' ||
      !Array.isArray(work.thread.environments) || work.thread.environments.length) throw codexBoundary();
  const mcp=await rpc('mcpServerStatus/list',{threadId:id,limit:1});
  if (!Array.isArray(mcp?.data) || mcp.data.length || mcp.nextCursor!=null) throw codexBoundary();
  return id;
}
