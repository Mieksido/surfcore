/** 条件反射管理事务；不启动模型、不发送消息、不代替自主意识作判断。 */
import { createHash } from 'node:crypto';
import { reflexFailure, validateReflexConfig } from './reflex.js';
const revisionOf = config => createHash('sha256').update(JSON.stringify(config)).digest('hex');
export function createReflexControl({ getKernel }) {
  function status() {
    const k = getKernel();
    const state = k?.reflex.status();
    return { ok: true, data: { mode: 'reflex', state: !k ? 'stopped' : k.degraded || state.error ? 'blocked' : 'running',
      consciousnessAvailable: false, writable: !!k && !k.degraded && !state.error,
      config: state?.error ? null : state?.config ?? null, revision: state?.error || !k ? null : revisionOf(state.config),
      purpose: state?.error ? null : state?.purpose ?? null, error: state?.error ?? (k?.degraded ? reflexFailure('readonly', '内核处于写保护', '先恢复可用状态并重启内核，再刷新').error : null) } };
  }
  return {
    status,
    configure(body) {
      const k = getKernel();
      if (!k) return reflexFailure('kernel.stopped', '条件反射尚未运行', '返回内核页，勾选启动记忆并启动内核，再回来刷新');
      const current = status().data;
      if (!current.writable) return reflexFailure('readonly', '条件反射设置暂不可写', '处理内核状态或设置文件错误，再重新启动并刷新');
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['revision', 'config'].includes(key)))
        return reflexFailure('request', '设置请求无效', '刷新设置后重试', false);
      if (body.revision !== current.revision) return reflexFailure('changed', '设置已被修改，本次未覆盖', '刷新并核对最新设置，再重新修改');
      const checked = validateReflexConfig(body.config); if (!checked.ok) return checked;
      const before = k.reflex.checkpoint(), changed = k.reflex.configure(checked.config);
      if (!changed.ok) return changed;
      try {
        const saved = k.save({ incremental: true });
        if (!saved || saved.ok === false || k.degraded) throw Error('save');
      } catch {
        k.reflex.rollback(before);
        return reflexFailure('save.failed', '设置未能保存，运行规则已恢复', '检查磁盘、写锁和内核状态；刷新核对后重试');
      }
      return status();
    },
  };
}
