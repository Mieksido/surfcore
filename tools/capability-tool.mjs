/** Host-side inspection of a capability tool for one verified module. No imports from the tool. */
import fs from 'node:fs';
import path from 'node:path';
import { validButlerPolicy } from '../kernel/butler/policy.js';
import { inspectButlerManifest } from '../kernel/butler/manifest.js';
import { scanPaths } from '../runtime/pack-rules.mjs';
import { extensionFailure } from './extension-inspect.mjs';

const descriptor = 'capability-tool.json';
const fail = (code, message, hint) => extensionFailure('tool.' + code, message, hint);
const fields = (value, names) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === names.length && names.every(key => Object.hasOwn(value, key));

// Paths returned by the shared ZIP inspector are already normalized and collision checked.
export function toolLayout(entries) {
  const files = entries.filter(e => !e.directory);
  const manifest = files.filter(e => e.name === descriptor || e.name.endsWith('/' + descriptor));
  if (manifest.length === 0) {
    const names = new Set(files.map(file => file.name));
    const moduleManifest = files.some(file => /^(?:[^/]+\/)?pack\.json$/.test(file.name)
      && names.has(file.name.slice(0, -'pack.json'.length) + 'capabilities.json'));
    if (moduleManifest) return fail('descriptor', '找到了模块扩展清单，缺少能力工具清单 capability-tool.json', '请点「返回扩展」，在「扩展」标题旁点「导入」，选择这个 ZIP');
  }
  if (manifest.length !== 1 || manifest[0].name.split('/').length > 2)
    return fail('descriptor', '找不到唯一的能力工具清单', '把 capability-tool.json 放在 ZIP 根目录或同一层包目录中');
  const prefix = manifest[0].name.slice(0, -descriptor.length);
  if (manifest[0].bytes > 128 * 1024 || entries.some(e => e.name && e.name !== prefix.slice(0,-1) && !e.name.startsWith(prefix)))
    return fail('layout', '工具清单过大，或 ZIP 内存在包目录以外的文件');
  const names = files.map(e => e.name.slice(prefix.length));
  if (!scanPaths(names).ok || names.some(name => name !== descriptor && !/^LICENSE(?:\.txt|\.md)?$/.test(name) && !name.startsWith('code/')))
    return fail('layout', '能力工具文件布局不符', '实现与配套资源放在 code/ 中，移除凭据、依赖目录和启动脚本');
  return {ok:true,prefix,names};
}

export function inspectTool(stage, layout, module, descriptorBytes) {
  let tool;
  try { tool = JSON.parse((descriptorBytes??fs.readFileSync(path.join(stage, layout.prefix, descriptor))).toString('utf8').replace(/^\uFEFF/,'')); }
  catch { return fail('json', '能力工具清单不是有效 JSON'); }
  if (!fields(tool,['schema','target','tools']) || tool.schema !== 'surfcore.capability-tool/1'
    || !fields(tool.target,['packId','version']) || !Array.isArray(tool.tools) || !tool.tools.length)
    return fail('format', '能力工具清单缺少目标模块或能力条目');
  if (tool.target.packId !== module.packId || tool.target.version !== module.identity.version)
    return fail('target', '工具声明的模块或版本与当前行星不一致', '请到对应模块页导入，或使用适配当前版本的工具');
  const caps = module.manifest.capabilities, ids = new Set(caps.map(c=>c.id));
  const entries = new Set(caps.flatMap(c=>c.entries));
  for (const item of tool.tools) {
    const hasPolicy = item != null && Object.hasOwn(item, 'levelOnePolicy');
    const names = hasPolicy ? ['capability','implementation','levelOnePolicy'] : ['capability','implementation'];
    if (!fields(item,names) || !item.capability || !Array.isArray(item.capability.entries))
      return fail('format', '每项工具都需要完整的能力声明和实现入口');
    if (!layout.names.includes(item.implementation) || !/^code\/.+\.mjs$/.test(item.implementation))
      return fail('implementation', '找不到声明的能力实现文件', '请核对 code/ 下的 .mjs 相对路径');
    const cap = item.capability;
    if (hasPolicy && (cap.gate?.level === 1 || !validButlerPolicy(item.levelOnePolicy)))
      return fail('policy', `请核对 ${cap.id} 的一级监管条件`, '初始一级的能力使用 gate.policy，其他等级可用 levelOnePolicy 预置有效条件');
    if (ids.has(cap.id)) return fail('id-conflict', '能力编号重复：' + cap.id, '为新增能力设置唯一编号');
    ids.add(cap.id);
    for (const entry of cap.entries) {
      if (entries.has(entry)) return fail('entry-conflict', '调用入口重复：' + entry, '为新增能力设置唯一入口');
      entries.add(entry);
    }
  }
  const added = tool.tools.map(item => item.capability);
  const checked = inspectButlerManifest({...module.manifest,capabilities:[...caps,...added]},module.identity);
  if (!checked.ok) return fail('manifest', '能力声明未通过目标模块的清单校验', checked.error.hint);
  return {ok:true,state:'checked',packId:module.packId,digest:module.digest,version:module.identity.version,
    capabilities:added.map(({id,title,description,gate})=>({id,title,description,level:gate.level})),executesCode:false};
}
