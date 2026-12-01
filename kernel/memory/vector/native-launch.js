/** 已校验的原生推理程序启动参数；临时端口/凭据只存在于进程内。 */
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { memoryArtifactPath, verifyMemoryFiles } from './artifact-files.js';
import { memoryModelError } from './model-config.js';

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
  return port;
}

export async function prepareNativeMemoryLaunch(model, runtimeAsset) {
  if (!runtimeAsset) return memoryModelError('memory.runtime.missing', '尚未关联本地运行时', '先选择解压后的运行时目录，再启动当前模型');
  try {
    const weights = await verifyMemoryFiles(model.artifactDir, model.files);
    const runtime = await verifyMemoryFiles(runtimeAsset.artifactDir, runtimeAsset.files);
    if (weights.artifactHash !== model.artifactHash || runtime.artifactHash !== runtimeAsset.artifactHash) throw new Error('changed');
    const command = memoryArtifactPath(runtimeAsset.artifactDir, runtimeAsset.command);
    const file = memoryArtifactPath(model.artifactDir, model.weights);
    const port = await availablePort();
    const apiKey = crypto.randomBytes(32).toString('hex');
    // 不继承会改变模型/监听地址/下载行为的推理环境变量。
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LLAMA_|GGML_|OLLAMA_)/i.test(key)));
    env.LLAMA_API_KEY = apiKey;
    return { ok: true, command, cwd: path.dirname(command), env,
      args: ['--model', file, '--alias', model.model, '--embedding', '--host', '127.0.0.1', '--port', String(port),
        '--parallel', '1', '--ctx-size', '2048', '--batch-size', '2048', '--ubatch-size', '2048', '--n-gpu-layers', '0', '--no-webui'],
      connection: { endpoint: `http://127.0.0.1:${port}/v1/embeddings`, apiKey } };
  } catch {
    return memoryModelError('memory.runtime.changed', '模型或运行时文件丢失、变化或无法读取', '重新校验并关联两个目录后再启动；不会执行旧启动脚本');
  }
}
