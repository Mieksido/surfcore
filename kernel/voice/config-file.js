/** 语音小配置文件的耐久替换；保留上一版，不回显文件内容或系统异常。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function writeVoiceConfig(file, text) {
  const target = path.resolve(file); fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = target + '.' + randomUUID() + '.tmp';
  const backup = temporary + '.bak';
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', mode: 0o600, flush: true });
    if (fs.existsSync(target)) {
      fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL); fs.chmodSync(backup, 0o600);
      const fd = fs.openSync(backup, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(backup, target + '.bak');
    }
    fs.renameSync(temporary, target);
  } finally { for (const own of [temporary, backup]) { try { fs.unlinkSync(own); } catch {} } }
}
export function voiceConfigFailure(prefix, kind = 'read') {
  const error = { code: `${prefix}.${kind === 'read' ? 'bad-config' : 'save-failed'}`,
    message: kind === 'read' ? '语音配置无法读取或格式损坏，原文件已保留' : '语音配置未能保存，旧配置已保留',
    hint: kind === 'read' ? '先保留原文件，再检查权限或从确认有效的备份恢复；不要用空配置覆盖' : '检查配置目录权限和磁盘空间，再重试保存', retryable: true };
  return { ok: false, code: error.code, error, hint: error.hint, retryable: true };
}
