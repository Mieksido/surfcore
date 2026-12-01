/** 管家自己的声明登记，不保存许可，不把磁盘声明当作安装身份。 */
import fs from 'node:fs';
import path from 'node:path';
import { acquireWriterLease } from '../store/writer-lease.js';
import { createHash } from 'node:crypto';
import { plainDirectory } from '../store/snapshot-files.js';
import { butlerCanonical, butlerFailure, inspectButlerManifest } from './manifest.js';

import { validDutyRows } from './duties.js';

const checksum = text => createHash('sha256').update(text).digest('hex');
const limit = 16 * 1024 * 1024;
const copy = value => structuredClone(value);
const failure = kind => butlerFailure('registry.' + kind,
  kind === 'locked' ? '能力登记目录已有写入者或遗留写锁' : '能力登记无法安全读取或保存，闸门暂不可用',
  kind === 'locked' ? '确认旧插件已完全退出；异常退出留下的锁须核对后隔离，不要删除活跃锁'
    : '保留登记、备份与中断文件，检查权限和磁盘；核对已安装模块后恢复，不要用空清单覆盖', true);

function directory(dir) {
  const missing = []; let p = dir;
  while (!fs.existsSync(p)) { missing.push(p); p = path.dirname(p); }
  plainDirectory(p);
  for (const item of missing.reverse()) { fs.mkdirSync(item,{recursive:true}); plainDirectory(item); }
}
function regular(file) {
  plainDirectory(path.dirname(file)); const st = fs.lstatSync(file);
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > limit) throw Error('invalid registry file');
}
function read(file) { regular(file); return fs.readFileSync(file, 'utf8'); }
function decode(text) {
  const value = JSON.parse(text), { checksum: digest, ...body } = value;
  const legacy = body.schema === 'surfcore.butler-registry/1';
  if (Object.keys(body).sort().join(',') !== (legacy ? 'manifests,revision,schema' : 'duties,manifests,revision,schema')
    || !legacy && (body.schema !== 'surfcore.butler-registry/2' || !validDutyRows(body.duties))
    || !Number.isSafeInteger(body.revision) || body.revision < 1 || !Array.isArray(body.manifests)
    || body.manifests.length > 256 || checksum(JSON.stringify(body)) !== digest) throw Error('invalid registry');
  const seen = new Set();
  for (const m of body.manifests) {
    const checked = inspectButlerManifest(m, m.identity), id = m.identity?.publisher + '/' + m.identity?.name;
    if (!checked.ok || seen.has(id)) throw Error('invalid registry manifest'); seen.add(id);
  }
  return body;
}

/** 离线维护复用同一份声明校验；只读，不获取写锁、不激活声明。 */
export function inspectButlerRegistry(text) {
  try { return { ok: true, ...decode(text) }; }
  catch { return failure('invalid'); }
}

export function createButlerRegistry({ dir, maintenance = false, legacyOwnerExited, onExternalChange }) {
  const root = path.resolve(dir), file = path.join(root, 'registry.json'), pending = path.join(root, 'registry.pending.json');
  let lease;
  let held = false, closed = false, error = null, revision = 0, manifests = [], duties = [], original = null;
  function fail(kind) { error = failure(kind); return copy(error); }
  const pendingWrites = [pending, ...['audit/pending.json','interception-responses.json.pending',
    'audit-rotate.pending.json','audit-archives.pending.json'].map(name => path.join(root,name))];
  function claim() {
    lease=acquireWriterLease(root,()=>!pendingWrites.some(f=>fs.existsSync(f)),legacyOwnerExited);
    held=true;
  }
  function release(keep=false) { try { lease.release(keep); } finally {held=false;} }
  function readCurrent() {
    if(fs.existsSync(pending))throw Error('pending');
    if(fs.existsSync(file))return read(file);
    if(original!==null || fs.readdirSync(root).some(name=>name.startsWith('registry.')))throw Error('missing registry');
    return null;
  }
  function adopt(text, external) {
    if(text===original)return;
    const value=decode(text);
    if(external && (value.revision<=revision || original!==null && read(path.join(root,'registry.backup-'+revision+'.json'))!==original))throw Error('registry changed');
    original=text; revision=value.revision; manifests=value.manifests; duties=value.duties??[];
    if(external)onExternalChange?.(copy(duties));
  }
  let initialized=false;
  function init() {
    claim();
    try { adopt(readCurrent(),false); initialized=true; }
    finally { if(!maintenance)release(); }
  }
  try { directory(root);init(); } catch(e){if(e.code!=='EEXIST')fail('unavailable');}
  function guard() {
    if(closed)return failure('closed');if(error)return copy(error);
    try {
      if(!initialized){if(held){adopt(readCurrent(),false);initialized=true;}else init();}
      if(held && !lease.owns())throw Error('ownership changed');
      if(!held && fs.existsSync(path.join(root,'.writer.lock')))return failure('locked');
      adopt(readCurrent(),true);return {ok:true};
    } catch(e){return e.code==='EEXIST'||(!held&&fs.existsSync(path.join(root,'.writer.lock')))?failure('locked'):fail('changed');}
  }
  function withWrite(fn) {
    if(closed || error)return guard();
    if(held)return fn();
    try { claim(); } catch(e){return e.code==='EEXIST'?failure('locked'):fail('unavailable');}
    try {
      const g=guard();if(!g.ok)return g;
      return fn();
    } finally { release(!!error); }
  }
  function status() { const g=guard(); if(!g.ok)return {...g,state:closed?'closed':'fault',revision,declaredPacks:manifests.length}; return { ok: !error && !closed, state: closed ? 'closed' : error ? 'fault' : 'ready',
    revision, declaredPacks: manifests.length, ...(error ? { error: copy(error.error) } : {}) }; }
  function list() { const g = guard(); return g.ok ? { ok: true, manifests: copy(manifests) } : g; }
  function save(next, nextDuties = duties) {
    const g = guard(); if (!g.ok) return g;
    if (next.length > 256 || revision >= Number.MAX_SAFE_INTEGER) return failure('capacity');
    if (JSON.stringify(next) === JSON.stringify(manifests) && JSON.stringify(nextDuties) === JSON.stringify(duties)) return { ok: true, revision };
    try {
      const body = { ...(nextDuties.length ? {schema:'surfcore.butler-registry/2', duties:nextDuties} : {schema:'surfcore.butler-registry/1'}), revision: revision + 1, manifests: next };
      const text = JSON.stringify({ ...body, checksum: checksum(JSON.stringify(body)) });
      if (Buffer.byteLength(text) > limit) return failure('capacity');
      lease.checkpoint(false);
      if (original !== null) {
        const backup = path.join(root, 'registry.backup-' + revision + '.json');
        if (fs.existsSync(backup)) { if (read(backup) !== original) throw Error('backup conflict'); }
        else fs.writeFileSync(backup, original, { flag: 'wx', mode: 0o600, flush: true });
      }
      fs.writeFileSync(pending, text, { flag: 'wx', mode: 0o600, flush: true });
      decode(read(pending)); fs.renameSync(pending, file);
      original = text; revision = body.revision; manifests = copy(next); duties = copy(nextDuties);

      return { ok: true, revision };
    } catch { return fail('save-failed'); }
  }
  function put(input, identity, nextDuties = duties) {
    const checked = inspectButlerManifest(input, identity); if (!checked.ok) return checked;
    const m = checked.manifest, id = m.identity.publisher + '/' + m.identity.name;
    const next = manifests.filter(row => row.identity.publisher + '/' + row.identity.name !== id);
    next.push(m); next.sort((a, b) => butlerCanonical(a.identity).localeCompare(butlerCanonical(b.identity)));
    return save(next, nextDuties);
  }
  function remove(id) { return save(manifests.filter(m => m.identity.publisher + '/' + m.identity.name !== id)); }
  function close() {
    closed = true;
    if (held) {
      try { lease.release(); held = false; }
      catch { return fail('unlock-failed'); }
    }
    return { ok: true };
  }
  return { status, guard, withWrite, list, put:(...args)=>withWrite(()=>put(...args)), remove:id=>withWrite(()=>remove(id)), close, dutyRows:() => copy(duties),
    saveDuties:rows => validDutyRows(rows) ? withWrite(()=>save(manifests, rows)) : failure('invalid') };
}
