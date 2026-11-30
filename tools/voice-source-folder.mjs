import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const bundledSample = new URL('../resources/voice/age12/all.wav', import.meta.url);

function launchFolder(directory) {
  const executable = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'explorer.exe')
    : process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [directory], { shell: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

// Only the packaged sample can be requested through the UI. Arguments are test ports.
export async function openVoiceSourceFolder(sample = bundledSample, launch = launchFolder) {
  const filename = fileURLToPath(sample);
  try {
    if (!(await stat(filename)).isFile()) throw new Error('not a file');
  } catch {
    return {ok:false, error:{code:'voice.source.missing', message:'安装包中找不到音色源文件 all.wav', hint:'请核对安装包中的 resources/voice/age12/all.wav，或重新安装完整包。', retryable:false}};
  }
  try {
    await launch(path.dirname(filename));
    return {ok:true};
  } catch {
    return {ok:false, error:{code:'voice.source.open-failed', message:'系统未能打开音色目录', hint:`可以手动前往 ${path.dirname(filename)}`, retryable:true}};
  }
}
