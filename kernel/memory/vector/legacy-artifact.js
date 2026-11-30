/** 旧模型资产兼容：只解释清单，旧脚本不执行、源目录不修改。 */
import fs from 'node:fs';
import { memoryModelError, validateMemoryModel } from './model-config.js';
import { memoryArtifactPath, readMemoryManifest, verifyMemoryFiles } from './artifact-files.js';

export async function inspectLegacyMemoryArtifact(sourceDir, expectedKind, options = {}) {
  try {
    const root = fs.realpathSync(sourceDir);
    const raw = readMemoryManifest(root, 'pack.json');
    if (raw.schema !== 1 || !['runtime', 'model'].includes(raw.kind)) return memoryModelError('memory.model.legacy-kind',
      '这个旧包不是本地模型或运行时', '云端模型请在服务商配置里填写地址和密钥');
    if (expectedKind && expectedKind !== (raw.kind === 'model' ? 'local-model' : 'runtime')) return memoryModelError('memory.model.kind',
      '所选目录与入口类型不符', '模型目录用本地模型入口，运行时目录用运行时入口');
    const verified = await verifyMemoryFiles(root, raw.files, options);
    if (raw.kind === 'runtime') {
      const command = 'lib/ollama/llama-server.exe';
      if (!raw.files.some((f) => f.path === command)) throw new Error('runtime-entry');
      memoryArtifactPath(root, command);
      return { ok: true, runtimeAsset: { kind: 'native-embedding', artifactDir: root, command,
        version: String(raw.version ?? ''), files: raw.files, ...verified } };
    }
    const weights = raw.files.filter((f) => /\.gguf$/i.test(f.path));
    if (weights.length !== 1 || !Number.isInteger(raw.dimension) || raw.dimension < 1) throw new Error('weights');
    // 推理实现不同，分配新索引；不会把旧实现产生的向量当作兼容。
    const normalized = validateMemoryModel({ ...raw, kind: 'local', dimensions: raw.dimension,
      modelSpace: `${raw.modelSpace}:native-v1`, endpoint: 'http://127.0.0.1:0/v1/embeddings', artifactDir: root });
    if (!normalized.ok) return normalized;
    return { ok: true, model: { ...normalized.value, ...verified, files: raw.files,
      legacyModelSpace: raw.modelSpace, weights: weights[0].path, runtime: { kind: 'native-embedding' } } };
  } catch (error) {
    return memoryModelError(error.code === 'memory.model.hash' ? error.code : 'memory.model.artifact',
      '旧模型包未通过校验', '选择解压后含 pack.json 的目录，确认文件大小和 SHA256 与清单一致');
  }
}
