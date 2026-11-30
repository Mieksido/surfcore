/**
 * 落盘：原子写 + 备份 + 只追加
 * ============================================================================
 * 三条铁律（来自旧代码的教训）：
 *   ① **原子写**：先写临时文件再改名，写一半断电不会毁掉旧文件
 *   ② **改前备份**：覆盖前把老的留成 .bak（可回滚）
 *   ③ **单写者**：只有内核写这些文件；别人只读（法则 14）
 *
 * 本文件不认识任何渠道，也不认识任何业务字段——它只会存"一个对象"。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { archiveSnapshot, listSnapshots, pruneSnapshots, flushFile, SNAPSHOT_POLICY } from './snapshots.js';
import { createStateChanges, readStateFile, initializeStateChanges } from './state-changes.js';
import { protectSnapshotFiles } from './snapshot-files.js';

export function createStore({ dir, now = () => Date.now(), filesFor } = {}) {
  if (!dir) throw new Error('store 需要一个目录');
  fs.mkdirSync(dir, { recursive: true });

  const fileOf = (name) => path.join(dir, `${name}.json`);
  const LOCK = path.join(dir, '.writer.lock');
  const changes = createStateChanges(fileOf('kernel-state'));
  const fileCache = new Map();
  const protect = value => filesFor ? protectSnapshotFiles({ dir, name: 'kernel-state', files: filesFor(value), cache: fileCache }) : undefined;

  /** pid 还活着吗；EPERM = 进程存在但没权限探测 → 当成活着（保守判断） */
  function pidAlive(pid) {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) return false;
    try { process.kill(n, 0); return true; }
    catch (error) { return error?.code === 'EPERM'; }
  }

  return {
    dir,

    /**
     * 单写者锁（跨进程）：原子创建 + 记 pid + 陈旧锁回收。
     * 旧代码的教训：**"判断不了"不等于"为真"**——先看 pid，再决定要不要回收。
     */
    acquireLock() {
      const me = process.pid;
      try {
        fs.writeFileSync(LOCK, String(me), { flag: 'wx', mode: 0o600 });
        return { ok: true, pid: me, owner: true };
      } catch (error) {
        if (error?.code !== 'EEXIST') return { ok: false, error: String(error?.message ?? error) };
      }
      let holder = 0;
      try { holder = Number(fs.readFileSync(LOCK, 'utf8').trim()) || 0; } catch {}
      if (!Number.isSafeInteger(holder) || holder <= 0) {
        return { ok: false, error: '写入锁尚未完整写入或无法识别；保留锁文件，稍后重试或人工核对' };
      }
      if (holder && pidAlive(holder)) {
        return { ok: false, pid: holder, error: `已有写入者（pid ${holder}）在跑` };
      }
      try { fs.unlinkSync(LOCK); } catch {}
      try {
        fs.writeFileSync(LOCK, String(me), { flag: 'wx', mode: 0o600 });
        return { ok: true, pid: me, owner: true, stale: true };
      } catch (error) {
        return { ok: false, error: `回收陈旧锁失败：${error?.message ?? error}` };
      }
    },

    /** 只由持有者释放：别人的锁不删（防误删） */
    releaseLock() {
      try {
        const holder = Number(fs.readFileSync(LOCK, 'utf8').trim()) || 0;
        if (holder && holder !== process.pid) return { ok: false, error: `锁属于 pid ${holder}，不释放` };
        fs.unlinkSync(LOCK);
        return { ok: true };
      } catch (error) {
        if (error?.code === 'ENOENT') return { ok: true };
        return { ok: false, error: String(error?.message ?? error) };
      }
    },

    lockHolder() {
      try { return Number(fs.readFileSync(LOCK, 'utf8').trim()) || null; } catch { return null; }
    },

    readJson(name, fallback = null) {
      try {
        if (fs.existsSync(fileOf(name) + '.restore-pending')) throw Error('restore-incomplete');
        if (name === 'kernel-state') return readStateFile(fileOf(name)).value;
        const raw = fs.readFileSync(fileOf(name), 'utf8').replace(/^\uFEFF/, '');
        return JSON.parse(raw);
      } catch { return fallback; }
    },

    /**
     * 读盘并**报告健康状况**（旧代码的教训：读坏必须只读降级，不许假装正常）。
     * @returns {{ok:boolean, value:any, reason:'ok'|'missing'|'corrupt'}}
     */
    readJsonChecked(name) {
      const file = fileOf(name);
      if (fs.existsSync(file + '.restore-pending')) return { ok: false, value: null, reason: 'corrupt' };
      if (!fs.existsSync(file)) return { ok: false, value: null, reason: 'missing' };
      try {
        if (name === 'kernel-state') return { ok: true, value: readStateFile(file).value, reason: 'ok' };
        const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
        return { ok: true, value: JSON.parse(raw), reason: 'ok' };
      } catch {
        return { ok: false, value: null, reason: 'corrupt' };
      }
    },

    /** 原子写：tmp → rename；覆盖前留 .bak */
    writeJson(name, value, { backupLabel, incremental = false } = {}) {
      const target = fileOf(name);
      if (fs.existsSync(target + '.restore-pending')) throw Object.assign(Error('restore-incomplete'), { code: 'store.restore.incomplete' });
      const latest = name === 'kernel-state' ? listSnapshots(dir, name)[0] : null;
      const snapshotDue = name === 'kernel-state' && (backupLabel || !latest || now() - latest.at >= SNAPSHOT_POLICY.intervalMs);
      const files = name === 'kernel-state' ? protect(value) : undefined;
      if (name === 'kernel-state' && incremental && !snapshotDue && changes.append(value)) return target;
      // 完整合并之前也核对旧增量，不能用内存状态掩盖磁盘损坏。
      let previousState;
      if (name === 'kernel-state' && fs.existsSync(target)) previousState = readStateFile(target).value;
      const tmp = `${target}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
      // 大状态采用紧凑JSON，避免向量缩进造成额外磁盘写入；数据形状不变。
      const payload = name === 'kernel-state' ? { ...value, _checkpointId: randomUUID() } : value;
      const text = JSON.stringify(payload, null, name.startsWith('kernel-state') ? 0 : 2);
      const bakTmp = `${tmp}.bak`;
      try {
        fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx', flush: true });
        if (name === 'kernel-state') initializeStateChanges(target, payload._checkpointId);
        if (name === 'kernel-state') {
          // 首次升级到多代备份时，先独立留存原有成果，不能只靠下一次会覆盖的.bak。
          if (!latest && fs.existsSync(target)) {
            const previousFile = tmp + '.previous';
            try {
              fs.writeFileSync(previousFile, JSON.stringify(previousState), { flag: 'wx', mode: 0o600, flush: true });
              archiveSnapshot({ dir, name, source: previousFile, label: 'periodic', now: now() - 1, files: protect(previousState) });
            } finally { try { fs.unlinkSync(previousFile); } catch {} }
          }
          if (snapshotDue) {
            archiveSnapshot({ dir, name, source: tmp, label: backupLabel || 'periodic', now: now(), files });
          }
        }
        if (fs.existsSync(target)) {
          if (name === 'kernel-state') {
            // 合并时上一版也必须包含已提交增量，不能留下依赖散落批次的半份备份。
            const { _checkpointId: ignored, ...completePrevious } = previousState;
            fs.writeFileSync(bakTmp, JSON.stringify(completePrevious), { flag: 'wx', mode: 0o600, flush: true });
          } else {
            try { fs.linkSync(target, bakTmp); } catch { fs.copyFileSync(target, bakTmp); }
          }
          fs.chmodSync(bakTmp, 0o600); flushFile(bakTmp);
          fs.renameSync(bakTmp, `${target}.bak`);
        }
        fs.renameSync(tmp, target);
        changes.invalidate();
      } catch (error) {
        for (const file of [tmp, bakTmp]) { try { fs.unlinkSync(file); } catch {} }
        throw error;
      }
      // 正式状态已经成功；轮转失败不得被误报成保存失败导致调用者回退已提交内存。
      if (name === 'kernel-state') { try { pruneSnapshots(dir, name); } catch { /* 保留更多备份，不影响已保存数据。 */ } }
      return target;
    },

    /** 只追加：日志类用它（坏一行不毁全部） */
    appendJsonl(name, row) {
      const target = path.join(dir, `${name}.jsonl`);
      fs.appendFileSync(target, `${JSON.stringify(row)}\n`);
      return target;
    },

    exists(name) { return fs.existsSync(fileOf(name)); },
    list() { try { return fs.readdirSync(dir); } catch { return []; } },
  };
}
