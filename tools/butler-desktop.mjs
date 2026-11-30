// Host presentation only. The gate remains the single owner of interception decisions and receipts.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const script = fileURLToPath(new URL('../ui/butler-desktop.ps1', import.meta.url));
const maxLineBytes = 1024;

// DSH Desktop starts its own Electron-as-Node host over a private IPC channel.
export function desktopOwnerHint(runtime = process) {
  if (runtime.platform !== 'win32' || runtime.env.ELECTRON_RUN_AS_NODE !== '1' || !runtime.connected) return null;
  if (!runtime.execArgv.includes('--expose-internals')) return null;
  const entry = runtime.argv[1]?.replaceAll('\\', '/');
  if (!entry?.toLowerCase().endsWith('/@deepseek-ai/dsh-desktop-host/lib/index.js')) return null;
  return {hostPid: runtime.pid, ownerPid: runtime.ppid, executable: runtime.execPath};
}

export function launchDesktopCard() {
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-File', script], {
    windowsHide:true, stdio:['pipe','pipe','ignore'],
    env:{...process.env, SURFCORE_DESKTOP_OWNER:JSON.stringify(desktopOwnerHint())},
  });
}

// A view receipt only confirms navigation. It cannot change a gate decision.
export function createButlerDetailNavigation() {
  const readers = new Set();
  let pending;
  function finish(delivered) {
    if (!pending) return;
    pending.signal?.removeEventListener('abort', pending.cancel);
    pending.resolve(delivered);
    pending = undefined;
  }
  function open(id, signal) {
    if (signal?.aborted) return Promise.resolve(false);
    if (pending?.id === id) return pending.promise;
    finish(false);
    const {promise,resolve} = Promise.withResolvers();
    // Only the card that requested this handoff owns its lifetime. A watch timeout is just a heartbeat.
    const cancel = () => finish(false);
    pending = {id, token:randomUUID(), promise, resolve, signal, cancel};
    signal?.addEventListener('abort', cancel, {once:true});
    for (const wake of readers) wake();
    return promise;
  }
  async function watch(after,signal) {
    if ((!pending || pending.token === after) && !signal.aborted) await new Promise(resolve=>{
      function wake() { clearTimeout(timer); readers.delete(wake); signal.removeEventListener('abort',wake); resolve(); }
      const timer=setTimeout(wake,20000); readers.add(wake); signal.addEventListener('abort',wake,{once:true});
    });
    return {ok:true,target:pending && pending.token!==after ? {id:pending.id,token:pending.token} : null};
  }
  function seen(body) {
    const matches = Boolean(pending && pending.id===body?.id && pending.token===body?.token);
    if (matches) finish(true);
    return {ok:matches};
  }
  function close() { finish(false); for (const wake of readers) wake(); }
  return {open,watch,seen,close};
}

export function startButlerDesktop({gate, navigation, launch = launchDesktopCard, warn = () => {}}) {
  const controller = new AbortController();
  let current, ids = new Set(), retryAt = 0, warned = false, retryTimer;
  const folded = new Set();

  function retryLater() {
    if (controller.signal.aborted) return;
    if (!warned) warn('SurfCore 桌面管家提醒暂不可用，请在应用内查看。');
    warned = true;
    retryAt = Date.now() + 30000;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(present, 30100);
    retryTimer.unref?.();
  }

  function present() {
    if (current || controller.signal.aborted || Date.now() < retryAt) return;
    let id;
    for (const candidate of ids) if (!folded.has(candidate)) { id = candidate; break; }
    if (!id) return;
    let child;
    try { child = launch(); } catch { retryLater(); return; }
    const handoff = new AbortController();
    const card = current = {child, id, handoff, ready:false, folding:false, available:true, unknown:false};
    let buffer = '';
    function stopChild() { child.kill(); }
    function finished() {
      if (current !== card) return;
      clearTimeout(card.startup);
      handoff.abort();
      current = undefined;
      if (controller.signal.aborted) return;
      if (card.folding || !ids.has(id)) {
        if (card.folding && (card.unknown || ids.has(id))) folded.add(id);
        present();
      } else retryLater();
    }
    child.once('error', finished);
    child.once('close', finished);
    child.stdin.on('error', stopChild);
    child.stdout.on('error', stopChild);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (controller.signal.aborted || current !== card) return;
      buffer += chunk;
      let end;
      try {
        while ((end = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0,end);
          buffer = buffer.slice(end+1);
          if (Buffer.byteLength(line) > maxLineBytes) return stopChild();
          const msg = JSON.parse(line);
          if (msg.type === 'ready') {
            clearTimeout(card.startup); card.ready = true; warned = false;
            continue;
          }
          if (msg.type === 'fold') {
            card.folding = true;
            handoff.abort();
            continue;
          }
          if (msg.type !== 'details') return stopChild();
          if (card.opening || card.folding) continue;
          if (!card.ready || !card.available || card.unknown) {
            send(card,{type:'opened',delivered:false});
            continue;
          }
          card.opening = true;
          void navigation.open(id, handoff.signal).then(delivered=>{
            if (current !== card || controller.signal.aborted || handoff.signal.aborted || card.folding) return;
            card.opening = false;
            card.folding = delivered;
            send(card,{type:'opened',delivered});
          });
        }
        if (Buffer.byteLength(buffer) > maxLineBytes) stopChild();
      } catch { stopChild(); }
    });
    card.startup = setTimeout(stopChild,15000);
    card.startup.unref?.();
    send(card,{type:'show'});
  }
  function send(card,data) {
    if (card.child.stdin.writable) card.child.stdin.write(JSON.stringify(data)+'\n','utf8');
  }
  function update(snapshot) {
    if (snapshot.unchanged) return;
    ids = new Set(snapshot.ok ? snapshot.ids : []);
    if (snapshot.ok) for (const id of folded) if (!ids.has(id)) folded.delete(id);
    if (current) {
      const available = ids.has(current.id);
      if (available !== current.available || current.unknown !== !snapshot.ok) {
        // A handled event may disappear before the native window processes its close message.
        if (snapshot.ok && !available) current.handoff.abort();
        Object.assign(current,{available,unknown:!snapshot.ok});
        send(current,{type:'state',present:available,unknown:!snapshot.ok});
      }
    }
    present();
  }
  const work = (async () => {
    let cursor;
    while (!controller.signal.aborted) {
      let snapshot;
      try { snapshot = await gate.watchInterceptions(cursor,controller.signal,{idsOnly:true}); }
      catch { snapshot = {ok:false}; }
      if (controller.signal.aborted) return;
      update(snapshot);
      cursor = snapshot.ok ? snapshot.cursor : undefined;
      if (!snapshot.ok) await delay(3000,undefined,{signal:controller.signal,ref:false}).catch(()=>{});
    }
  })();
  return async function closeDesktop() {
    controller.abort(); navigation.close(); clearTimeout(retryTimer);
    if (current) {
      clearTimeout(current.startup);
      const child = current.child;
      child.stdin.end();
      if (child.exitCode === null && !child.signalCode) child.kill();
    }
    await work;
  };
}
