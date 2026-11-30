/** 后台导入的协作取消与字节进度；不负责模型策略或登记。 */
import fs from 'node:fs';
import path from 'node:path';

export function createImportExecution(control, report) {
  let stage = 'checking', progress = 0, total = 0, last = 0;
  const cancelled = { ok: false, code: 'voice-model.import-cancelled', error: '模型导入已取消', hint: '旧模型与源包保留；需要时重新提交导入', retryable: true };
  function check() { if (Atomics.load(control, 0) === 1) throw Object.assign(Error('cancelled'), { result: cancelled }); }
  function emit(force = false) { if (force || Date.now() - last > 200) { last = Date.now(); report({ stage, progress, total, cancellable: Atomics.load(control, 0) !== 2 }); } }
  function scan(root, files = [], directories = []) {
    check();
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      check(); const file = path.join(root, entry.name);
      if (entry.isSymbolicLink()) throw Error('link');
      if (entry.isDirectory()) { directories.push(file); scan(file, files, directories); }
      else if (entry.isFile()) files.push({ file, size: fs.statSync(file).size });
      else throw Error('file-type');
    }
    return files;
  }
  const api = {
    check,
    stage(value) { stage = value; progress = 0; total = 0; emit(true); },
    bytes(n) { progress += n; emit(); },
    commit() { if (Atomics.compareExchange(control, 0, 0, 2) === 1) check(); api.stage('committing'); },
    copy(source, target) {
      api.stage('copying'); const directories = []; const files = scan(source, [], directories); total = files.reduce((n, f) => n + f.size, 0); emit(true);
      fs.mkdirSync(target); const buffer = Buffer.alloc(1024 * 1024);
      for (const dir of directories) { check(); fs.mkdirSync(path.join(target, path.relative(source, dir)), { recursive: true }); }
      for (const item of files) {
        check(); const dest = path.join(target, path.relative(source, item.file)); fs.mkdirSync(path.dirname(dest), { recursive: true });
        const read = fs.openSync(item.file, 'r'); let write;
        try {
          write = fs.openSync(dest, 'wx', fs.statSync(item.file).mode & 0o777);
          let n; while ((n = fs.readSync(read, buffer, 0, buffer.length, null))) {
            check(); let off = 0; while (off < n) { const used = fs.writeSync(write, buffer, off, n - off); if (!used) throw Error('short-write'); off += used; }
            api.bytes(n);
          }
        } finally { fs.closeSync(read); if (write !== undefined) fs.closeSync(write); }
      }
      emit(true);
    },
  };
  return api;
}
