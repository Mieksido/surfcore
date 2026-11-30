/** 阻塞式旧调用方的文件解压子进程；与异步调用共用同一校验/解包实现。 */
import { extractCheckedZip } from './zip.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await extractCheckedZip(process.argv[2], process.argv[3], process.argv[4] ? JSON.parse(process.argv[4]) : {}); }
  catch { process.exit(1); }
}
