/** 模型工件属于内核记忆。仅校验并关联目录，不执行代码、不复制大权重。 */
import fs from 'node:fs';
import { memoryModelError, validateMemoryModel } from './model-config.js';
import { memoryArtifactPath, digestMemoryFile, readMemoryManifest, verifyMemoryFiles } from './artifact-files.js';
import { inspectLegacyMemoryArtifact } from './legacy-artifact.js';

export async function inspectMemoryArtifact(sourceDir, { kind, signal, progress } = {}) {
  if (!sourceDir || /\.zip$/i.test(sourceDir)) return memoryModelError('memory.model.directory-required',
    '本次挂载需要已经解压的模型目录', '选择含 embedding-model.json 的目录；源文件会原样保留');
  try {
    const root = fs.realpathSync(sourceDir);
    if (!fs.existsSync(`${root}/embedding-model.json`)) return inspectLegacyMemoryArtifact(root, kind, { signal, progress });
    if (kind === 'runtime') return memoryModelError('memory.model.kind', '所选目录是模型而不是独立运行时', '从本地模型入口关联此目录');
    const raw = readMemoryManifest(root, 'embedding-model.json');
    const normalized = validateMemoryModel({ ...raw, kind: 'local', artifactDir: root, apiKey: '' });
    if (!normalized.ok) return normalized;
    const verified = await verifyMemoryFiles(root, raw.files, { signal, progress });
    let runtime = null;
    if (raw.runtime) {
      const rt = raw.runtime;
      const interpreter = ['node', 'node.exe', 'python', 'python.exe', 'python3', 'py'].includes(rt.command);
      const executable = interpreter ? rt.entry : rt.command;
      memoryArtifactPath(root, executable);
      const entry = raw.files.find((item) => item.path === executable);
      if (!entry) throw new Error('runtime-unhashed');
      if (!Array.isArray(rt.args ?? []) || (rt.args ?? []).some((a) => typeof a !== 'string' || a.includes('\0'))) throw new Error('runtime-args');
      if (rt.shell === true || (interpreter && (rt.args ?? []).some((a) => /^(-[ce]|--eval|--import|--require|--loader|-r)(=|$)/.test(a)))) throw new Error('runtime-shell');
      runtime = { command: rt.command, entry: interpreter ? rt.entry : '', args: rt.args ?? [], sha256: entry.sha256.toLowerCase() };
    }
    return { ok: true, model: { ...normalized.value, runtime, ...verified } };
  } catch (error) {
    if (error.code === 'memory.model.hash') return memoryModelError(error.code, '模型文件校验失败', '重新取得完整模型目录，不要跳过校验');
    return memoryModelError('memory.model.artifact', '模型目录或清单无效', '检查 embedding-model.json、文件路径与 SHA256；运行入口必须在目录内且列入校验清单');
  }
}

export async function memoryLaunchSpec(model) {
  const rt = model.runtime;
  if (!rt?.command) return memoryModelError('memory.runtime.external', '该模型由外部服务运行', '先启动已有服务，再执行测试；插件不会猜测启动命令');
  try {
    if (rt.entry && !['node', 'node.exe', 'python', 'python.exe', 'python3', 'py'].includes(rt.command)) throw new Error('interpreter');
    const file = memoryArtifactPath(model.artifactDir, rt.entry || rt.command);
    if (await digestMemoryFile(file) !== rt.sha256) throw new Error('changed');
    return { ok: true, command: rt.entry ? rt.command : file,
      args: rt.entry ? [file, ...rt.args] : [...rt.args], cwd: fs.realpathSync(model.artifactDir) };
  } catch {
    return memoryModelError('memory.runtime.changed', '运行入口已丢失或被修改', '重新校验并挂载模型目录后再启动');
  }
}
