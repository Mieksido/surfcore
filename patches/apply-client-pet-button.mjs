#!/usr/bin/env node
/*
 * 给已构建的 surfcore/client.js 打「桌宠启动按钮」补丁。
 *
 * 为什么用脚本而不是 .patch 文件：
 *   client.js 是私有构建流水线产物（91 MB，源码仓库里没有它，也没有 ui/build.mjs），
 *   拿不到未修改的原始文件做严格 diff。这个脚本靠文本锚点定位，可重复执行。
 *
 * 用法：
 *   node patches/apply-client-pet-button.mjs <path/to/surfcore/client.js>
 *   node patches/apply-client-pet-button.mjs <client.js> --revert
 *
 * 做了两件事：
 *   1. 在 `function ModelResourceEntry() {` 之前插入 PetLaunchButton 组件
 *      （(patches/pet-launch-button.jsx 的内容原样插入）。
 *   2. 把内核页原来的 `h(ButlerPanelAnchor, {frameRef}, h(VersionNotice), ...)`
 *      换成 `... view === 'kernel' && !shift && h(PetLaunchButton), ...`。
 *
 * 注意：第 2 步之后 VersionNotice 组件仍然定义着，但不再渲染。如果你还想保留
 * 更新提示，把替换文本改成：
 *   h(ButlerPanelAnchor, {frameRef}, view === 'kernel' && !shift
 *     && h(React.Fragment, null, h(VersionNotice), h(PetLaunchButton)), h(ButlerShell, {
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [target, flag] = process.argv.slice(2);
const revert = flag === '--revert';

if (!target) {
  console.error('用法: node apply-client-pet-button.mjs <path/to/client.js> [--revert]');
  process.exit(2);
}

const file = path.resolve(target);
if (!fs.existsSync(file)) {
  console.error(`找不到文件：${file}`);
  process.exit(2);
}

// 块文件以 "}\n\n" 结尾：末尾那个空行是 PetLaunchButton 与 ModelResourceEntry
// 之间的分隔行，必须原样保留，否则插进去会和下一个函数贴在一起。
const block = fs.readFileSync(path.join(here, 'pet-launch-button.jsx'), 'utf8');
const original = fs.readFileSync(file, 'utf8');

// 构建产物是 CRLF
const eol = original.includes('\r\n') ? '\r\n' : '\n';
const blockC = block.split(/\r?\n/).join(eol);
const anchor = `    function ModelResourceEntry() {`;

const RENDER_NEW = `h(ButlerPanelAnchor, {frameRef}, view === 'kernel' && !shift && h(PetLaunchButton), h(ButlerShell, {`;
const RENDER_OLD = `h(ButlerPanelAnchor, {frameRef}, h(VersionNotice), h(ButlerShell, {`;

if (revert) {
  if (!original.includes('function PetLaunchButton')) {
    console.log('已经是原始状态，无需回退。');
    process.exit(0);
  }
  let out = original
    .replace(blockC, '')
    .replace(RENDER_NEW, RENDER_OLD);
  fs.writeFileSync(file, out);
  console.log('已回退：桌宠按钮移除，VersionNotice 渲染恢复。');
  process.exit(0);
}

if (original.includes('function PetLaunchButton')) {
  console.log('补丁已存在，跳过。');
  process.exit(0);
}

const anchorCount = original.split(anchor).length - 1;
if (anchorCount !== 1) {
  console.error(`锚点 "${anchor.trim()}" 出现 ${anchorCount} 次，期望 1 次。` +
    'client.js 版本可能已变化，请先确认再打补丁。');
  process.exit(1);
}
if (!original.includes(RENDER_OLD)) {
  console.error('没找到内核页的 ButlerPanelAnchor 渲染行，client.js 版本可能已变化。');
  console.error('期望存在：' + RENDER_OLD);
  process.exit(1);
}

let out = original
  .replace(anchor, blockC + anchor)
  .replace(RENDER_OLD, RENDER_NEW);

fs.writeFileSync(file, out);
console.log('已打补丁：');
console.log('  + 插入 PetLaunchButton（56 行）');
console.log('  + 内核页渲染替换为桌宠按钮');
console.log('重启 DSH 后生效。');
