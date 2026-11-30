import fs from 'node:fs';
import path from 'node:path';

// A host operator opts in by creating this directory. One receipt per arming,
// acquired exclusively across mounts. Keep close results and their ordering intact.
export function traceHostDisposal(stateDir, dispose) {
  let fd;
  try {
    fd = fs.openSync(path.join(stateDir, 'host-exit-trace', 'next-exit.jsonl'), 'wx', 0o600);
  } catch {
    return () => dispose((_stage, close) => close());
  }

  function finish() {
    if (fd === undefined) return;
    try { fs.closeSync(fd); } catch { /* Diagnostics are best effort. */ }
    fd = undefined;
  }
  function mark(stage, event) {
    if (fd === undefined) return;
    try {
      const row = { time: new Date().toISOString(), pid: process.pid, stage, event };
      fs.writeFileSync(fd, JSON.stringify(row) + '\n');
    } catch { finish(); }
  }
  async function step(stage, close) {
    mark(stage, 'entered');
    try {
      const result = await close();
      mark(stage, result?.ok === false ? 'unconfirmed' : 'returned');
      return result;
    } catch (error) {
      mark(stage, 'threw');
      throw error;
    }
  }

  mark('host', 'armed');
  return async () => {
    try { return await step('dispose', () => dispose(step)); }
    finally { finish(); }
  };
}
