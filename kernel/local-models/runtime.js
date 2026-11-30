/** 本地模型前台进程：只有句柄所有者可停止；健康检查不生成图片。 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { modelRequest, modelJson } from '../expression/request.js';
import { localPackageFailure } from './errors.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
export function localPortOpen(port, timeoutMs = 250) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port }); let finished = false;
    const done = value => { if (finished) return; finished = true; socket.destroy(); resolve(value); };
    socket.once('connect', () => done(true)); socket.once('error', () => done(false)); socket.setTimeout(timeoutMs, () => done(true));
  });
}
export async function localFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
export function createLocalModelRuntime(spec, { spawnImpl = spawn, fetchImpl = globalThis.fetch, stopMs = 5000, pollMs = 150, portOpen = localPortOpen } = {}) {
  const failure = localPackageFailure(spec), owned = new Map();
  const spawnProblem = error => error?.code === 'ENOENT' ? 'missing' : ['EACCES', 'EPERM'].includes(error?.code) ? 'permission' : error?.code === 'ENOEXEC' ? 'executable' : 'spawn';
  // 只归纳已观察到的阶段，不转发第三方响应/异常原文，不猜测具体缺失依赖。
  const diagnostics = {
    platform: ['模型包不适合当前系统或处理器', '选择与本机操作系统和处理器架构匹配的完整模型包，再重新导入'],
    missing: ['模型程序或其运行依赖无法找到', '请模型包提供者核对启动程序、脚本及必需依赖；插件不会自动安装依赖'],
    permission: ['操作系统拒绝执行模型程序', '检查模型程序的执行权限和系统拦截记录；确认来源后修复，不要反复点击启动'],
    executable: ['模型程序格式不受本机支持', '核对系统、处理器和可执行程序格式，使用适合本机的完整包'],
    spawn: ['模型程序未能正常启动', '请模型包提供者检查运行程序和依赖，修复后重新导入；不会显示程序私有日志'],
    exit: ['模型程序在就绪前退出', '核对包的运行依赖、硬件要求和前台启动方式；尚不能确定具体缺少哪个依赖'],
    identity: ['模型健康检查返回过不匹配的身份', '请模型包提供者核对健康接口返回的模型、实例和能力；仅端口打开不能确认就绪'],
    invalid: ['模型健康检查响应格式无效', '健康接口须返回约定的JSON与布尔ready字段；请模型包提供者修复'],
    http: ['模型健康检查接口未成功响应', '核对包内健康接口路径及服务状态；健康检查不应触发模型任务'],
    waiting: ['模型超过等待时间仍未就绪', '模型仍在报告加载中；核对硬件与包的启动等待设置，确认停止后再重试'],
    unreachable: ['等待结束仍未连接到模型健康接口', '核对包内程序是否前台监听指定本机端口、路径是否正确，以及运行依赖是否齐全'],
    interrupted: ['模型启动期间状态发生变化', '先刷新核对停止结果，确认原实例退出后再启动'],
  };
  const canCheck = (id, r) => owned.get(id) === r && !r.exited && !r.stopping && !r.uncertain;
  const healthy = async (record, signal, timeoutMs = 1000) => {
    try {
      return await modelRequest(async bounded => {
        const response = await fetchImpl(`http://127.0.0.1:${record.lease.port}${record.healthPath}`, { signal: bounded, redirect: 'error' });
        if (!response.ok) { void response.body?.cancel().catch(() => {}); return 'http'; }
        let value; try { value = await modelJson(response, 8192); } catch { return 'invalid'; }
        if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.ready !== 'boolean') return 'invalid';
        if (!value.ready) return 'waiting';
        return value.model === record.model && value.instanceId === record.lease.instance && Object.entries(spec.healthIdentity).every(([key, expected]) => value[key] === expected) ? 'ready' : 'identity';
      }, { signal, timeoutMs });
    } catch { return 'unreachable'; }
  };
  const api = {
    owns: id => owned.has(id),
    ids: () => [...owned.keys()],
    state(id) { const r = owned.get(id); return !r ? null : r.stopping ? 'stopping' : r.uncertain ? 'unknown' : r.exited ? 'failed' : r.ready ? 'running' : 'starting'; },
    async start({ id, root, work, manifest, lease, onSpawn, signal }) {
      if (owned.has(id)) return failure('model.process-exists', '已有本实例创建的模型进程', '先停止原进程再启动', true);
      const r = { lease, model: manifest.model, healthPath: manifest.runtime.healthPath, ready: false, exited: false, stopping: false, child: null, problem: 'spawn' };
      owned.set(id, r);
      try {
        const rt = manifest.runtime;
        if (rt.platform !== process.platform || rt.arch !== process.arch) { r.problem = 'platform'; throw Error('platform'); }
        signal?.throwIfAborted(); fs.mkdirSync(work, { recursive: true });
        const replace = value => value.replaceAll('{port}', String(lease.port)).replaceAll('{root}', root).replaceAll('{work}', work);
        const command = rt.kind === 'node' ? process.execPath : path.join(root, rt.command);
        const args = [...(rt.entry ? [path.join(root, rt.entry)] : []), ...rt.args.map(replace)];
        const env = { ...process.env, ...(rt.kind === 'node' ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
          [spec.envPrefix + '_HOST']: '127.0.0.1', [spec.envPrefix + '_PORT']: String(lease.port), [spec.envPrefix + '_INSTANCE']: lease.instance,
          [spec.envPrefix + '_API_KEY']: lease.apiKey, PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1',
          HF_HOME: path.join(work, 'cache', 'hf'), TORCH_HOME: path.join(work, 'cache', 'torch'), CUDA_CACHE_PATH: path.join(work, 'cache', 'cuda') };
        const child = spawnImpl(command, args, { cwd: root, shell: false, windowsHide: true, stdio: 'ignore', env }); r.child = child;
        child.on('error', error => {
          r.problem = spawnProblem(error);
          if (!child.pid) r.exited = true; else r.uncertain = true; r.ready = false;
        });
        child.once('exit', () => { if (!r.stopping) r.problem = 'exit'; r.exited = true; r.ready = false; });
        onSpawn(child.pid || null);
        const deadline = Date.now() + rt.startupMs;
        while (Date.now() < deadline && canCheck(id, r)) {
          signal?.throwIfAborted();
          const observed = await healthy(r, signal, Math.max(1, Math.min(1000, deadline - Date.now())));
          signal?.throwIfAborted();
          if (!canCheck(id, r)) break;
          if (observed === 'ready') { r.ready = true; return { ok: true }; }
          // 截止前最后一次连接可能被剩余几毫秒截断，不能抹掉此前收到的具体失败证据。
          if (observed !== 'unreachable' || r.problem === 'spawn') r.problem = observed;
          if (Date.now() < deadline) await pause(Math.min(pollMs, deadline - Date.now()));
        }
      } catch (error) { if (!r.child) { r.exited = true; if (r.problem !== 'platform') r.problem = spawnProblem(error); } }
      const reason = r.stopping || r.uncertain && r.problem === 'spawn' ? 'interrupted' : r.problem;
      const [message, hint] = diagnostics[reason] || diagnostics.spawn;
      // 若等待期间已被停止并释放，不能再触碰同编号的新实例。
      const stopped = owned.get(id) === r ? await api.stop(id) : { ok: true };
      return failure(signal?.aborted ? 'model.cancelled' : 'model.start', signal?.aborted ? '模型启动已取消' : message,
        stopped.ok ? (signal?.aborted ? '需要时重新启动；未提交模型任务' : hint + '；未提交模型任务') : '停止进程也未确认，请刷新核对，不要重复启动', true);
    },
    async verify(id, signal) {
      const r = owned.get(id); return Boolean(r && canCheck(id, r) && r.ready && !signal?.aborted
        && await healthy(r, signal) === 'ready' && canCheck(id, r) && r.ready && !signal?.aborted);
    },
    async stop(id) {
      const r = owned.get(id);
      if (!r) return failure('model.not-owned', '本实例没有这个模型的进程句柄', '在原启动程序中停止；插件不会根据旧PID终止其他程序');
      r.stopping = true; r.ready = false;
      if (!r.exited && r.child) { try { r.child.kill(); } catch { /* 以退出事件为准。 */ } }
      const deadline = Date.now() + stopMs;
      while (!r.exited && Date.now() < deadline) await pause(25);
      let serviceStopped = false;
      try { serviceStopped = r.exited && !(await portOpen(r.lease.port)); } catch { /* 无法检查不等于服务已退出。 */ }
      if (!serviceStopped) { r.stopping = false; r.uncertain = true; return failure('model.stop', '尚未确认模型进程及服务已停止', '刷新后重试停止；检查模型是否转入后台或保留了子服务，不要重复启动', true); }
      owned.delete(id); return { ok: true };
    },
  };
  return api;
}
