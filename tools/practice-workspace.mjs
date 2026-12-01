import * as fs from 'node:fs/promises';
import path from 'node:path';

function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
export function practiceIssue(code, message) {
  return Object.assign(new Error(message), {code:'practice.' + code});
}
function isLocalAbsolute(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /^[/\\]{2}/.test(value) || value.includes('\0')) return false;
  return process.platform !== 'win32' || /^[a-z]:[/\\]/i.test(value);
}
export function samePracticeRoot(expected, reported) {
  return isLocalAbsolute(expected) && isLocalAbsolute(reported) && path.relative(expected, reported) === '';
}
export async function resolvePracticeRoot(input, protectedRoots) {
  if (!isLocalAbsolute(input)) throw practiceIssue('root','请填写已存在的本机实践目录的绝对路径');
  const root = await fs.realpath(input);
  if (!path.relative(root,path.resolve(input)) && root !== path.parse(root).root && (await fs.stat(root)).isDirectory() &&
      !protectedRoots.some(other => inside(other, root) || inside(root, other))) return root;
  throw practiceIssue('root','请选择独立的本机目录，避开工程、状态目录和目录链接');
}
export async function measurePracticeRoot(root, limitBytes) {
  const queue = [root];
  let usedBytes = 0;
  while (queue.length) {
    const dir = queue.pop();
    if (path.relative(dir,await fs.realpath(dir)) || !(await fs.lstat(dir)).isDirectory()) throw practiceIssue('linked','实践目录发生变化，请核对');
    const entries = await fs.readdir(dir,{withFileTypes:true});
    for (let offset=0; offset<entries.length; offset+=16) {
      const sizes = await Promise.all(entries.slice(offset,offset+16).map(async item => {
        const file = path.join(dir,item.name);
        if (item.isDirectory()) { queue.push(file); return 0; }
        if (item.isFile()) {
          const stat = await fs.lstat(file);
          if (stat.isFile() && stat.nlink === 1) return stat.size;
        }
        throw practiceIssue('linked','实践目录包含链接或特殊文件，请选择独立目录');
      }));
      for (const size of sizes) usedBytes += size;
      if (usedBytes >= limitBytes) throw practiceIssue('quota','实践目录已达到容量上限');
    }
  }
  return usedBytes;
}