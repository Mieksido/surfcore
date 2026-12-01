/** 后台线程只解压/校验独立模型材料；主线程独占登记与进程生命周期。 */
import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { extractCheckedZip } from '../store/zip.js';
import { createModelArtifact } from './artifact.js';
import { localPackageFailure } from './errors.js';

if (parentPort && workerData?.control) {
  const spec = workerData.spec, failure = localPackageFailure(spec), { inspect, plainPath, normalizeManifest } = createModelArtifact(spec);
  const control = new Int32Array(workerData.control); let last = 0, previous = '';
  const check = () => { if (Atomics.load(control, 0) === 1) throw Object.assign(Error('cancelled'), { result: failure('model.cancelled', '模型操作已取消，旧模型保留', '源ZIP和隔离材料保留；需要时重新提交', true) }); };
  const progress = (done, total, stage) => {
    if (stage !== previous || Date.now() - last > 200 || done === total) { previous = stage; last = Date.now(); parentPort.postMessage({ progress: { done, total, stage } }); }
  };
  function preflight(entries, readEntry) {
    const manifests = entries.filter(e => !e.directory && e.name.split('/').length <= 2 && e.name.split('/').pop() === spec.manifestFile);
    const reject = result => { throw Object.assign(Error(result.error.code), { result }); };
    if (manifests.length !== 1) reject(failure('model.manifest', '所选 ZIP 缺少唯一的' + spec.label + '模型说明', '请选择带有 ' + spec.manifestFile + ' 的' + spec.label + '模型包。'));
    let raw;
    try { raw = JSON.parse(readEntry(manifests[0]).toString('utf8').replace(/^\uFEFF/, '')); }
    catch { reject(failure('model.manifest', '模型说明无法读取', '请重新下载完整的' + spec.label + '模型包。')); }
    if (raw?.format === spec.format && spec.capabilityLabels && Object.hasOwn(spec.capabilityLabels, raw.capability) && raw.capability !== spec.required.capability) {
      const label = spec.capabilityLabels[raw.capability];
      reject(failure('model.wrong-kind', '这是' + label + '模型包', '请到「' + label + '」页导入，或重新选择' + spec.label + '模型包。'));
    }
    const parsed = normalizeManifest(raw);
    if (!parsed.ok) reject(parsed);
    if (workerData.installed?.some(m => m.packageId === parsed.value.id && m.version === parsed.value.version)) {
      reject(failure('model.already-installed', '这个版本的' + spec.label + '模型已经导入', '请使用下方已有模型，或选择其他版本。'));
    }
  }
  let result;
  try {
    check(); let root = workerData.root;
    if (workerData.kind === 'import') {
      plainPath(workerData.sourceZip);
      plainPath(workerData.workspace);
      const assets = path.join(workerData.workspace, 'assets');
      await extractCheckedZip(workerData.sourceZip, assets, { check, preflight, maxBytes: 64 * 1024 ** 3, maxEntries: 200000,
        progress: (done, total) => progress(done, total, 'extracting') });
      const has = dir => fs.existsSync(path.join(dir, spec.manifestFile));
      const roots = has(assets) ? [assets] : fs.readdirSync(assets, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => path.join(assets, e.name)).filter(has);
      if (roots.length !== 1) throw Object.assign(Error('manifest'), { result: failure('model.manifest', 'ZIP内没有唯一' + spec.label + '模型说明', spec.manifestFile + '应位于ZIP根目录或唯一一层模型目录，不能将多个模型混装') });
      root = roots[0];
    }
    result = await inspect(root, { check, progress });
    if (result.ok) result.root = root;
  } catch (error) {
    result = error.result || failure(error.code === 'archive.space' ? 'model.space' : 'model.import', '模型包解压或校验未完成，旧模型保留', '检查ZIP、磁盘空间、路径和权限；源包与隔离材料保留，不会启动模型', true);
  }
  parentPort.postMessage({ result }); parentPort.close();
}
