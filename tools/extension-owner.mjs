/** 可信装配的同包资源归属；共用一次冻结运输，不判断业务、不授予许可。 */
import { extensionFailure as fail } from './extension-inspect.mjs';
import { butlerCanonical } from '../kernel/butler/manifest.js';

export function composeExtensionOwner({ pack, companions = [] }) {
  if (!pack || typeof pack.send !== 'function' || !Array.isArray(companions) || companions.length > 8
    || companions.some(p => !p || ['open', 'send', 'close'].some(k => typeof p[k] !== 'function')))
    throw Error('invalid trusted companion assembly');
  const ports = [pack, ...companions], routes = new Map();
  let closed = false, opened = false, closing;
  const error = (code, message) => fail('owner.' + code, message, '保留原请求与实例；核对接线归属，不重发平台动作');
  function context(ctx, port) {
    return { ...ctx, emit(input) {
      if (closed) return error('closed', '所属扩展已关闭');
      if (input?.type !== 'surfcore.gate.request') return ctx.emit(input);
      let event;
      try { event = JSON.parse(butlerCanonical(input)); } catch { return error('request', '闸门请求不是有限数据'); }
      const g = event.gate, id = g?.correlationId;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,96}$/.test(id) || !['judge', 'consume'].includes(g.operation)
        || routes.has(id) || routes.size >= 256) return error('correlation', '请求编号冲突或等待回包已满');
      const route = { port, operation: g.operation }; routes.set(id, route);
      return Promise.resolve().then(() => {
        if (closed) return error('closed', '所属扩展已关闭');
        return ctx.emit(event);
      }).finally(() => { if (routes.get(id) === route) routes.delete(id); });
    } };
  }
  return { ...pack,
    async open(ctx) {
      if (closed || opened) throw Error('owner not reusable'); opened = true;
      for (const port of ports) {
        if (closed) throw Error('owner closed');
        const result = await port.open?.(context(ctx, port));
        if (result?.ok === false) throw Error('owner open rejected');
      }
    },
    send(intent) {
      if (closed) return { status: 'unconfirmed', ...error('closed', '所属扩展已关闭') };
      if (intent?.action?.type === 'surfcore.gate.result') {
        const gate = intent.action.gate, route = routes.get(gate?.correlationId);
        if (!route || gate.operation !== route.operation) return { status: 'unconfirmed', ...error('route', '判断回包不属于本实例等待') };
        routes.delete(gate.correlationId); return route.port.send(intent);
      }
      return pack.send(intent);
    },
    close() {
      if (!closing) {
        closed = true; routes.clear();
        // 先同步封闭所有入口，再等待各自清理；单边失败不能跳过其它资源。
        closing = Promise.allSettled([...ports].reverse().map(port => {
          try { return Promise.resolve(port.close?.()); } catch (error) { return Promise.reject(error); }
        })).then(results => {
          if (results.some(r => r.status !== 'fulfilled' || r.value?.ok === false)) throw Error('owner cleanup unconfirmed');
          return { ok: true };
        });
      }
      return closing;
    },
  };
}
