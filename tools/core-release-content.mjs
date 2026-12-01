import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inspectZip, extractCheckedZip } from '../kernel/store/zip.js';

const inventoryName = 'surfcore-release.json';
const knownFiles = JSON.parse(fs.readFileSync(new URL('./core-release-files.json', import.meta.url), 'utf8'));
const freezeBytes = fs.readFileSync(new URL('./runtime-freeze.json', import.meta.url));
const frozen = JSON.parse(freezeBytes).files;
const freezeHash = createHash('sha256').update(freezeBytes).digest('hex');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function reject(reason) { throw Object.assign(new Error(reason), {code:'update.content'}); }
export async function releaseFileHash(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export function ownedReleaseName(name) {
  if (typeof name !== 'string' || !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(name)) return false;
  if (name === 'resources/voice/age12/all.wav') return knownFiles.includes(name);
  if (name.startsWith('official-presets/')) return knownFiles.includes(name);
  if (name.includes('/') && !/^(kernel|runtime|tools|ui)\//.test(name)) return false;
  if (knownFiles.includes(name)) return true;
  // Later releases may add production source inside these component directories.
  return /^(?:kernel\/(?:[a-z0-9-]+\/)*|tools\/)[a-z0-9-]+\.m?js$/.test(name);
}
export async function inspectCoreDirectory(directory, version, expectedManifestHash) {
  const manifestBytes = fs.readFileSync(path.join(directory, inventoryName));
  if (expectedManifestHash !== undefined && createHash('sha256').update(manifestBytes).digest('hex') !== expectedManifestHash) reject('本机发行清单与更新记录不符');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest.schema !== 'surfcore.clean-release/1' || manifest.name !== 'surfcore' || manifest.version !== version || !manifest.files || Array.isArray(manifest.files) || typeof manifest.files !== 'object') reject('主程序发行清单或版本不符');
  for (const name of ['index.js','client.js','cordis.patch.yml','ui/icon.svg','package.json','tools/core-release-files.json','tools/runtime-freeze.json']) {
    if (!Object.hasOwn(manifest.files, name)) reject('发行包缺少 '+name);
  }
  if (manifest.files['tools/runtime-freeze.json'] !== freezeHash) reject('大适配器冻结基线不符');
  const names = Object.keys(manifest.files);
  const declared = readJson(path.join(directory, 'tools/core-release-files.json'));
  if (!Array.isArray(declared) || JSON.stringify([...names].sort()) !== JSON.stringify([...declared].sort())) reject('主程序文件列表不完整');
  const metadata = readJson(path.join(directory, 'package.json'));
  if (metadata.name !== 'surfcore' || metadata.version !== version || metadata.main !== './index.js' || metadata.type !== 'module') reject('主程序入口不匹配');
  for (const [name, digest] of Object.entries(frozen)) {
    if (!name.includes('.test.') && manifest.files['runtime/'+name] !== digest) reject('大适配器冻结校验失败');
  }
  for (const [name, digest] of Object.entries(manifest.files)) {
    if (!ownedReleaseName(name) || !/^[a-f0-9]{64}$/.test(digest)) reject('主程序文件范围或摘要不符');
    const file = path.join(directory,name);
    if (!fs.lstatSync(file).isFile() || fs.realpathSync.native(file).toLowerCase() !== path.resolve(file).toLowerCase() || await releaseFileHash(file) !== digest) reject('主程序文件校验失败 '+name);
  }
  return manifest;
}
export async function stageCoreRelease({archive, destination, version, sha256}) {
  if (await releaseFileHash(archive) !== sha256) reject('下载文件与发行摘要不符');
  const {entries} = inspectZip(archive);
  if (entries.some(item => item.directory || !(item.name === inventoryName || ownedReleaseName(item.name)))) reject('压缩包包含主程序范围外的文件');
  await extractCheckedZip(archive, destination);
  const manifest = await inspectCoreDirectory(destination, version);
  if (entries.length !== Object.keys(manifest.files).length + 1) reject('压缩包包含未登记的文件');
  return manifest;
}
