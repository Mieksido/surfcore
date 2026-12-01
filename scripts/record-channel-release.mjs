import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseReleaseVersion, compareReleases} from '../tools/core-updates.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const branch = execFileSync('git', ['branch', '--show-current'], {cwd:root, encoding:'utf8'}).trim();
const {version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (parseReleaseVersion(version)?.channel !== branch) throw new Error(`当前分支 ${branch} 与 ${version} 不匹配`);
const dir = path.join(root, '.github', 'surfcore-channels');
const target = path.join(dir, `${branch}.json`);
if (fs.existsSync(target)) {
  const previous = JSON.parse(fs.readFileSync(target, 'utf8'));
  if (previous.channel !== branch || parseReleaseVersion(previous.version)?.channel !== branch || compareReleases(version, previous.version) < 0) throw new Error('请核对该分支上一份公开发行记录');
}
fs.mkdirSync(dir, {recursive:true});
fs.writeFileSync(target, JSON.stringify({channel:branch, version}, null, 2)+'\n');
console.log(`${branch}  v${version}  surfcore-clean-${version}.zip`);
