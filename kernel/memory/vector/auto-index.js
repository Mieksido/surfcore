/** 内核记忆自动补齐。后台串行、失败退避；不依赖任何页面或外部渠道。 */
export function createAutomaticIndexing({ getKernel, models, jobs, submit, intervalMs = 2000,
  setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now } = {}) {
  let active = false;
  let timer = null;
  let flight = null;
  let generation = 0;
  let failures = 0;
  let retryAt = 0;
  let error = null;
  function schedule(token) {
    if (!active || token !== generation) return;
    timer = setTimer(async () => {
      timer = null;
      if (!active || token !== generation) return;
      await tick();
      schedule(token);
    }, Math.max(intervalMs, retryAt - now()));
    timer?.unref?.();
  }
  function tick() {
    if (flight) return flight;
    const token = generation;
    flight = (async () => {
      if (!active || jobs.busy || !jobs.accepting || now() < retryAt) return;
      const kernel = getKernel();
      const memory = kernel?.memory;
      if (!memory || kernel.degraded || !memory.vectorConfig().enabled) return;
      try {
        const config = memory.vectorConfig();
        const existing = Object.entries(memory.vectorStatus().spaces).filter(([, counts]) => counts.indexed > 0).map(([space]) => space);
        const targets = [...new Set([config.modelSpace, ...(config.autoIndexSpaces ?? []), ...existing])]
          .filter((space) => models.has(space))
          .filter((space) => { const s = memory.vectorStatus(space); return s.pending + s.failed > 0; });
        if (!targets.length) { error = null; failures = 0; retryAt = 0; return; }
        const accepted = submit(targets);
        if (!accepted.ok) {
          if (/busy/.test(accepted.error?.code)) return;
          throw accepted;
        }
        await jobs.wait();
        if (!active || token !== generation) return;
        const result = jobs.get(accepted.data.jobId).data;
        if (result?.state !== 'done') throw { error: result?.error };
        error = null; failures = 0; retryAt = 0;
      } catch (cause) {
        if (!active || token !== generation) return;
        error = cause?.error ?? { code: 'memory.index.auto-failed', message: '自动索引暂未完成', hint: '检查模型和状态目录，后台会稍后重试', retryable: true };
        failures += 1;
        retryAt = now() + Math.min(300000, 30000 * 2 ** Math.min(failures - 1, 4));
      }
    })().finally(() => { flight = null; });
    return flight;
  }
  return {
    start() { if (active) return; active = true; schedule(++generation); },
    stop() { active = false; generation += 1; if (timer !== null) clearTimer(timer); timer = null; },
    tick,
    status() { return { enabled: active, retryAt: retryAt || null, error }; },
  };
}
