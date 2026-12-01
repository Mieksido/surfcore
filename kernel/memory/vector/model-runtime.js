/** 记忆模型进程生命周期：只停止自己创建的进程，等待退出后才报告停止。 */
import { spawn } from 'node:child_process';
import { memoryLaunchSpec } from './model-store.js';
import { memoryModelError } from './model-config.js';

export function createMemoryModelRuntime({ spawnImpl = spawn, probe, prepare = memoryLaunchSpec, startupMs = 60000, stopMs = 5000 } = {}) {
  const owned = new Map();
  const flights = new Map();
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  function once(id, enabled, action) {
    if (flights.has(id)) return flights.get(id).enabled === enabled ? flights.get(id).flight
      : Promise.resolve(memoryModelError('memory.runtime.busy', '模型正在执行另一项启停操作', '等待操作结束再重试', true));
    const flight = action().finally(() => flights.delete(id));
    flights.set(id, { enabled, flight });
    return flight;
  }
  async function stop(model) {
    const running = owned.get(model.id);
    if (!running) return memoryModelError('memory.runtime.not-owned', '这个服务不是本插件启动的', '请在启动它的程序中停止；插件不会终止其他进程');
    if (!running.exited) {
      try { running.child.kill(); } catch { /* 下方仍核对退出事实 */ }
      const deadline = Date.now() + stopMs;
      while (!running.exited && Date.now() < deadline) await pause(20);
    }
    if (!running.exited) return memoryModelError('memory.runtime.stop-timeout', '尚未确认模型进程退出', '稍后刷新或在进程管理器中检查该模型进程', true);
    owned.delete(model.id);
    return { ok: true, state: 'stopped', status: 'installed' };
  }
  async function start(model) {
    const existing = owned.get(model.id);
    if (existing?.ready && !existing.exited) {
      const checked = await probe({ ...model, ...existing.connection });
      if (checked.ok && !existing.exited) return { ok: true, state: 'running', status: 'running', owned: true };
      existing.ready = false;
    }
    if (model.runtime?.kind !== 'native-embedding') {
      const checked = await probe(model);
      if (checked.ok) return { ok: true, state: 'running', status: 'running', owned: owned.has(model.id) };
    }
    if (owned.has(model.id) && !owned.get(model.id).exited) return memoryModelError('memory.runtime.unhealthy', '模型进程存在但尚未可用', '先停止该模型，再检查目录或重新启动', true);
    const spec = await prepare(model);
    if (!spec.ok) return spec;
    let child;
    const running = { child: null, exited: false, error: false, ready: false, connection: spec.connection ?? null };
    try {
      child = spawnImpl(spec.command, spec.args, { cwd: spec.cwd, ...(spec.env ? { env: spec.env } : {}), stdio: 'ignore', shell: false, windowsHide: true });
      running.child = child;
      child.once('error', () => { running.error = true; running.exited = true; });
      child.once('exit', () => { running.exited = true; });
      owned.set(model.id, running);
    } catch { return memoryModelError('memory.runtime.spawn', '模型进程启动失败', '检查解释器和模型入口文件'); }
    const deadline = Date.now() + startupMs;
    while (Date.now() < deadline) {
      await pause(100);
      if (running.exited) break;
      const result = await probe({ ...model, ...spec.connection });
      if (result.ok && !running.exited) { running.ready = true; return { ok: true, state: 'running', status: 'running', owned: true }; }
    }
    if (!running.exited) await stop(model);
    return memoryModelError('memory.runtime.start-failed', '模型启动后未通过真实编码检查', '检查模型依赖、端口和启动入口，修复后重试', true);
  }
  return {
    enable(model, enabled) { return once(model.id, enabled, () => enabled ? start(model) : stop(model)); },
    owns(id) { return owned.has(id); },
    connection(id) { const r = owned.get(id); return r?.ready && !r.exited ? r.connection : null; },
    state(id) {
      const flight = flights.get(id);
      if (flight) return flight.enabled ? 'starting' : 'stopping';
      const r = owned.get(id);
      return !r ? null : r.exited ? 'failed' : r.ready ? 'running' : 'unknown';
    },
    isBusy(id) { return flights.has(id); },
    async close() {
      await Promise.allSettled([...flights.values()].map((x) => x.flight));
      const results = [];
      for (const id of owned.keys()) results.push(await stop({ id }));
      return results.find((r) => !r.ok) ?? { ok: true };
    },
  };
}
