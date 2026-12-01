/** One OS-held local writer lease. The JSON marker also keeps older writers and backups out. */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { plainDirectory } from './snapshot-files.js';

export const writerLeaseFile = '.writer.lease.sqlite';
const busy = () => Object.assign(Error('writer lock'), {code:'EEXIST'});
function regular(file) {
  const stat = fs.lstatSync(file, {bigint:true});
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n) throw busy();
  return stat;
}
function marker(file) {
  if (regular(file).size > 4096n) throw busy();
  return fs.readFileSync(file, 'utf8');
}
export function acquireWriterLease(root, canRecover = () => true, legacyOwnerExited) {
  plainDirectory(root);
  const file = path.join(root, '.writer.lock'), database = path.join(root, writerLeaseFile);
  if (!legacyOwnerExited && fs.existsSync(file) && !fs.existsSync(database)) throw busy();
  try { fs.closeSync(fs.openSync(database, 'wx', 0o600)); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
  const stat = regular(database);
  const identity = `${stat.dev}/${stat.ino}`;
  const db = new DatabaseSync(database);
  const nonce = randomUUID();
  const text = idle => JSON.stringify({pid:process.pid, nonce, lease:identity, idle});
  let owner = text(0);
  try {
    try { db.exec('BEGIN EXCLUSIVE'); }
    catch (e) { if (e.errcode===5 || e.errcode===6) throw busy(); throw e; }
    if (fs.existsSync(path.join(root,'.recovery.lock'))) throw busy();
    if (fs.existsSync(file)) {
      const before = regular(file);
      let prior, original;
      try { original=marker(file); prior=JSON.parse(original); } catch { throw busy(); }
      const idleLease = stat.ino && prior?.lease === identity && prior.idle === 1;
      const valid = Number.isSafeInteger(prior?.pid) && prior.pid > 0 && typeof prior.nonce === 'string' &&
        /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(prior.nonce);
      const legacy = valid && Object.keys(prior).sort().join(',') === 'nonce,pid';
      if (!valid || !(idleLease || (legacy && legacyOwnerExited?.(root, prior.pid, Number(before.mtimeMs)))) || !canRecover()) throw busy();
      const after = regular(file);
      if (after.ino !== before.ino || after.ctimeNs !== before.ctimeNs || marker(file) !== original) throw busy();
      const archive = path.join(root, 'orphan-locks');
      fs.mkdirSync(archive,{recursive:true}); plainDirectory(archive);
      fs.renameSync(file,path.join(archive,nonce+'.json'));
    }
    fs.writeFileSync(file, owner, {flag:'wx',mode:0o600,flush:true});
  } catch (e) { db.close(); throw e; }
  function owns() {
    const current = regular(database);
    return current.dev === stat.dev && current.ino === stat.ino && marker(file) === owner;
  }
  function checkpoint(idle) {
    const next = text(idle ? 1 : 0);
    if (!owns()) throw busy();
    if (next === owner) return;
    // The two records differ by one digit. Sync the busy bit before exposing a write or binding.
    const fd = fs.openSync(file,'r+');
    try {
      const at = Buffer.byteLength(owner) - 2; // idle is the last, single-digit field.
      if (fs.writeSync(fd, Buffer.from(idle ? '1' : '0'), 0, 1, at) !== 1) throw busy();
      fs.fsyncSync(fd);
      owner = next;
    } finally { fs.closeSync(fd); }
  }
  function release(keepMarker=false) {
    try {
      if (!owns()) throw busy();
      if (keepMarker) checkpoint(false);
      else fs.unlinkSync(file);
    } finally { db.close(); }
  }
  return {owns,checkpoint,release};
}
