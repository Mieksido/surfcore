/** 记忆模型ZIP暂存：每次独立目录，校验与登记由模型模块决定，不覆盖旧工件。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { extractCheckedZip } from '../../store/zip.js';
import { memoryModelError } from './model-config.js';

export async function importMemoryArchive({ sourceZip, dir, inspect, register, signal, progress = () => {} }) {
  let workspace, committed = false, result;
  function record(state, code) {
    const file = path.join(workspace, 'import.json'), tmp = file + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, state, code, at: Date.now() }), { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(tmp, file);
  }
  try {
    if (typeof sourceZip !== 'string' || !/\.zip$/i.test(sourceZip)) return memoryModelError('memory.import.source', '请选择ZIP模型包', '源包将保留；导入不启动模型、不切换当前使用的模型');
    signal?.throwIfAborted(); const source = fs.realpathSync(sourceZip);
    const parent = path.join(path.resolve(dir), 'model-imports'); fs.mkdirSync(parent, { recursive: true });
    workspace = fs.mkdtempSync(path.join(parent, 'import-')); record('preparing');
    const assets = path.join(workspace, 'assets');
    await extractCheckedZip(source, assets, { signal, progress: (done, total) => progress(done, total, { stage: 'extracting' }) });
    const hasManifest = (root) => ['embedding-model.json', 'pack.json'].some((name) => fs.existsSync(path.join(root, name)));
    const roots = hasManifest(assets) ? [assets] : fs.readdirSync(assets, { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => path.join(assets, entry.name)).filter(hasManifest);
    if (roots.length !== 1) return result = memoryModelError('memory.import.manifest', '包内未找到唯一模型清单', 'ZIP根目录或一层子目录内应只有一个模型；不要把多个模型打进同一个包');
    record('verifying'); progress(0, 0, { stage: 'verifying' });
    const checked = await inspect(roots[0], { signal, progress });
    signal?.throwIfAborted(); if (!checked.ok) return result = checked;
    record('registering'); progress(0, 1, { stage: 'registering' });
    result = register(checked); if (!result.ok) return result;
    committed = true; record('done'); progress(1, 1, { stage: 'done' });
    return result;
  } catch (error) {
    if (committed) return { ...result, warning: { code: 'memory.import.journal', message: '模型已登记，导入记录未能更新', hint: '刷新模型列表核对；保留model-imports目录，不要重复导入' } };
    return result = memoryModelError(signal?.aborted ? 'memory.import.cancelled' : error.code === 'archive.space' ? 'memory.import.space' : 'memory.import.failed',
      signal?.aborted ? '模型导入已停止，旧模型保留' : '模型包解压或校验未完成，旧模型保留',
      '检查ZIP完整性、格式、磁盘空间和权限；源包及model-imports内的隔离材料保留，修复后重新导入', true);
  } finally {
    if (workspace && !committed) { try { record('not-applied', result?.error?.code || 'memory.import.failed'); } catch { /* 原材料保留，不覆盖原错误。 */ } }
  }
}
