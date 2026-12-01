/** 宿主安装前机械盘查；不 import 包代码，不修改冻结运输层。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileDigest } from '../kernel/store/snapshots.js';
import { createHash } from 'node:crypto';
import { validateManifest } from '../runtime/host.js';
import { scanPaths } from '../runtime/pack-rules.mjs';
import { inspectButlerManifest } from '../kernel/butler/manifest.js';
import { plainDirectory } from '../kernel/store/snapshot-files.js';
import { localModelPath } from '../kernel/local-models/artifact.js';
import { validExtensionEntry } from './extension-entry-contract.mjs';
import { validAuthorDefaults } from './capability-settings.mjs';
import { inspectReflexBundle, REFLEX_BUNDLE_FILE } from './reflex-bundle-contract.mjs';

export const extensionFailure = (code, message, hint = '保留源包和旧版本，修正清单或目录后重新体检') =>
  ({ ok: false, error: { code: 'extension.' + code, message, hint, retryable: false } });
const hash = value => createHash('sha256').update(value).digest('hex');
const stamp = s => [s.size, s.mtimeMs, s.ctimeMs, s.ino, s.dev].join(':');
export const EXTENSION_LIMITS = Object.freeze({ maxBytes: Infinity, maxEntries: 5000 });

export function inspectExtensionDirectory(root) {
  try {
    root = path.resolve(root); plainDirectory(root);
    const files = [], names = new Set(); let bytes = 0, entries = 0;
    function walk(dir, prefix = '', depth = 0) {
      if (depth > 24) throw Error('depth');
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix + e.name, key = rel.normalize('NFC').toLowerCase(), file = path.join(dir, e.name);
        if (++entries > EXTENSION_LIMITS.maxEntries || !localModelPath(rel) || names.has(key)) throw Error('path');
        names.add(key);
        if (e.isDirectory()) { walk(file, rel + '/', depth + 1); continue; }
        const before = fs.lstatSync(file);
        if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw Error('file type');
        bytes += before.size;
        const sha256 = fileDigest(file);
        if (stamp(before) !== stamp(fs.lstatSync(file))) throw Error('changed');
        files.push({ path: rel, size: before.size, sha256 });
      }
    }
    walk(root); files.sort((a,b) => a.path.localeCompare(b.path));
    const content = scanPaths([...names]);
    if (!content.ok) return extensionFailure('content', '包含禁止分发的文件：' + content.hits.map(x => x.id).filter((x,i,a) => a.indexOf(x) === i).join('、'));
    // 运输协议只来自宿主；包内不能私带内核或另一份 runtime。
    if (files.some(f => /(^|\/)(kernel|runtime)\//i.test(f.path) || /(^|\/)_(origin|policy)\.json$/i.test(f.path)))
      return extensionFailure('bundled-core', '扩展不能夹带内核、大适配器或宿主身份文件');
    const json = (name, max) => {
      const row = files.find(f => f.path === name); if (!row || row.size > max) throw Error('manifest');
      const data = fs.readFileSync(path.join(root, name)); if (hash(data) !== row.sha256) throw Error('changed');
      return JSON.parse(data.toString('utf8').replace(/^\uFEFF/, ''));
    };
    const pack = json('pack.json', 128 * 1024), basic = validateManifest(pack);
    if (!basic.ok || !localModelPath(pack.entry) || !/\.(m?js)$/.test(pack.entry)
      || !files.some(f => f.path === pack.entry)) return extensionFailure('pack.invalid', 'pack.json身份、协议或入口不合法');
    const identity = { publisher: pack.publisher, name: pack.name, version: pack.version };
    const gates = inspectButlerManifest(json('capabilities.json', 128 * 1024), identity);
    if (!gates.ok) return gates;
    if (!validAuthorDefaults(pack, gates.manifest))
      return extensionFailure('settings.defaults', '请仅填写已声明且不重复的默认禁用能力 ID');
    if (files.some(f => f.path === 'package.json')) {
      const pkg = json('package.json', 128 * 1024);
      if (pkg.type !== 'module' || Object.keys(pkg.scripts ?? {}).length || Object.keys(pkg.dependencies ?? {}).length
        || Object.keys(pkg.optionalDependencies ?? {}).length) return extensionFailure('package.invalid', '扩展需使用ES模块，禁止安装脚本及随包依赖');
    } else if (!pack.entry.endsWith('.mjs')) return extensionFailure('package.required', '使用.js入口时需提供type为module的package.json');
    if (!files.some(f => /^LICENSE(?:\.[a-z]+)?$/i.test(f.path))) return extensionFailure('license.missing', '缺少包自身的LICENSE文件');
    const hasAssembly = files.some(f => f.path === 'assembly.json');
    const assembly = hasAssembly ? json('assembly.json', 4096) : null;
    if (hasAssembly && (!validExtensionEntry(assembly) || assembly.nativeEntries?.some(id => !gates.manifest.capabilities.some(c => c.id === id))))
      return extensionFailure('assembly.invalid', '自动装配声明不符合受支持的版本或入口约定');
    const hasBundle = files.some(f => f.path === REFLEX_BUNDLE_FILE);
    if (pack.reflexBundle !== undefined && pack.reflexBundle !== REFLEX_BUNDLE_FILE
      || pack.reflexBundle === REFLEX_BUNDLE_FILE && !hasBundle)
      return extensionFailure('reflex-bundle.missing', '扩展声明了反射弧包，但没有提供有效的 reflex.json');
    if (files.some(f => f.path.toLowerCase() === REFLEX_BUNDLE_FILE && f.path !== REFLEX_BUNDLE_FILE))
      return extensionFailure('reflex-bundle.name', '反射弧包文件名必须为 reflex.json');
    let reflexBundle;
    if (hasBundle) {
      if(files.some(f=>f.path.toLowerCase()==='reflex-config.json'))
        return extensionFailure('reflex-bundle.reserved','reflex-config.json 由宿主生成，不能随反射弧包提交');
      if (gates.manifest.schema !== 'surfcore.capabilities/2')
        return extensionFailure('reflex-bundle.manifest', '新版反射弧包需使用 v2 能力清单（可含一级、二级、三级）');
      reflexBundle = inspectReflexBundle(json(REFLEX_BUNDLE_FILE, 128 * 1024),
        {identity,manifest:gates.manifest,files,entry:pack.entry});
      if (!reflexBundle.ok) return reflexBundle;
    }
    return { ok: true, identity, packId: basic.id, pack, manifest: gates.manifest,
      ...(reflexBundle ? {reflexBundle} : {}),
      manifestDigest: gates.digest, counts: gates.counts, routes: gates.routes, assembly,
      digest: hash(JSON.stringify(files)), files, bytes, executionCoverage: 'requires-module-tests', executesCode: false };
  } catch { return extensionFailure('artifact.invalid', '包缺少有效清单，或存在超限、链接、路径冲突、读取失败或变动'); }
}
