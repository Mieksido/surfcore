# 2026-12-21 · state/ 很大时 ACL 收紧超时，文件 DACL 被清空、QQ 桥接起不来

## 现象

- Windows 上的 SurfCore 0.8.9 运行一段时间后，DSH 重启，QQ 桥接的自动拉起每 2 分钟都报
  「启动后 30 秒仍未监听控制台端口」。
- SnowLuma 账号在线，OneBot 的 3000 / 3001 正常；桥接控制台 3100 没有监听。
- `bridge.log` 事故前已有 `未能收紧 state/ 目录权限` / `原因：spawnSync icacls ETIMEDOUT`。
- 事故后 `state/bridge.lock` 仍是上一进程的 PID；进程退出后 lock 还在，新进程读它直接
  `EPERM`。`state/` 下多个文件的 Windows DACL 为空（0 条 ACE），连所有者都读不了。

## 环境

| 项 | 值 |
| --- | --- |
| 系统 | Windows 11 |
| SurfCore | 0.8.9（`archive/legacy-main-20261201` 分支） |
| 安装方式 | zip / 升级包 |
| 数据规模 | `state/` 约 5.9 万项（含语音包等子目录） |

## 根因

- 代码位置：`src/state-acl.mjs` 的 `hardenDir()`。
- 原步骤是先 `icacls DIR /inheritance:r`，再 `/remove:g`，第三句才 `/grant ... /T`；
  每步固定 `icacls(..., 3000)`，3 秒超时就由 `spawnSync` 杀掉 `icacls`。
- `/inheritance:r` 会从目录传播到整棵子树并移除继承 ACE，在 5.9 万项上它本身就要超过 3 秒。
  `icacls` 在继承已清空、显式授权还没写入的中间态被中断，子文件只剩空 DACL。NTFS 的
  owner 不自动拥有读数据权限，所以桥接读不了自己的 `bridge.lock`，在监听端口前就退出；
  插件只看到「30 秒未监听」，重试也不会恢复。
- 之前没发现：2026-11-06 为缩短启动等待把超时从 30 秒压到 3 秒，测试只断言了这个字面值，
  没有覆盖「大目录 + 中途超时」；且当时只观察到启动变慢，没有验证过被中断后的权限状态。

## 完整逻辑（给用户看的那一遍）

- **链路**：桥接进程启动时读 `state/bridge.lock` 等状态 → 插件每 2 分钟检查 3100 并拉起桥接；
  同一份 `hardenDir()` 也被 `scripts/harden-state-acl.mjs`（start.bat）调用。
- **机制**：权限收紧是「先破坏、后恢复」的顺序，而执行它的进程在 3 秒时被杀；这不是
  网络问题，SnowLuma / QQ 正常，是本地文件访问权限在中间态被留在半成品。
- **爆炸半径**：`state/` 下被清空 DACL 的条目对整个账户不可读，桥接无法启动，记忆与会话状态
  暂时读不了；进程和定时任务不丢数据，改回权限即可恢复。未涉及外发或密钥泄漏。
- **取舍**：A. 先给每个条目加显式授权（只增不减），再移除继承，并把整树步骤超时放宽到
  300 秒，已收紧则跳过；B. 改成异步分片执行。B 改动大、要改调用方的同步契约；先选 A，
  它在超时中断时也只会留下「权限暂时没收紧」，不会再锁死 owner。
- **生效与重启**：桥接下次启动时重新加载 `src/state-acl.mjs`；插件已启动的旧进程需重启桥接。

## 修法

- `hardenDir()` 先 `isHardened(dir)` 直接返回；
- 步骤改为：对全部条目显式 `/grant`（只加）→ `/inheritance:r` → `/remove:g` → 根目录可继承授权；
- `/T` 每步超时从 3 秒改为 300 秒；`manualDirCommand()` 的手工命令也改成先授权再摘继承；
- 回归断言更新到新顺序 / 新超时 / 已收紧跳过。

回滚：还原 `src/state-acl.mjs`、`scripts/test-session-rollover.mjs` 与本文档即可。

## 验证

- 自动化：见下方「验证记录」。
- 手工：修复前 `Get-Acl state\bridge.lock` 为 0 条 ACE，Node 读取为 `EPERM`；修复并完整收紧后
  `isHardened(state) === true`，`/api/status` 返回 `dshReady:true`、
  `snowluma.connected:true`、`accountOnline:true`，`/api/security.stateDir.hardened:true`；
  重启桥接后 3100 / 3000 / 3001 均监听，日志不再出现 `ETIMEDOUT`。
- 未验证：只在单台 Windows + 5.9 万项上实测；其他磁盘规模 / 系统语言下的耗时未做基准。

## 验证记录

- `node scripts/test-session-rollover.mjs`：198 项全过（新增 3 条 ACL 断言）。
- `npm run test:audit`：153/153 scripts passed。
- `npm run test:regressions`：全部通过。
- 临时目录（10 个文件 + 嵌套子目录）实测：`hardenDir()` 返回 `ok:true`，之后 `isHardened()` 为 true、
  嵌套文件可读；第二次调用 45ms 返回 `{ok:true, detail:'已收紧'}`。
- 用户现场：恢复权限并完整收紧后 `isHardened(state) === true`，重启桥接后
  `/api/status` 为 `dshReady:true` / `snowluma.connected:true` / `accountOnline:true`，
  `/api/security.stateDir.hardened:true`，3100 恢复监听。
