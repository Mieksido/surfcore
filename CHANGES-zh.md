# SurfCore 本地改动说明（相对 v0.8.11-pre-release.1）

这份仓库不是 SurfCore 的官方源码，而是「我在本地对 SurfCore 做的全部修改」的留档，
方便审阅、回滚，以及作者更新后重新打补丁。

- 基线：`Mieksido/surfcore` tag `v0.8.11-pre-release.1` 的源码包
- 基线不含 `ui/art/` 下的二进制美术资源（与代码无关，且该源码包内部分 PNG 已损坏）
- `client.js` 是私有构建产物（91 MB，源码仓库里没有它，也没有 `ui/build.mjs`），
  所以它的改动以「可重复执行的补丁脚本」形式给出，见 `patches/`

一共 9 个代码文件被修改、2 个文件新增。下面按提交顺序说明。

---

## 1. `fix(memory)` 向量线改用 SQLite 独立落盘

**问题**：装上约 9500 条记忆后，DSH 一次崩溃，日志是
`FATAL ERROR: CALL_AND_RETRY_LAST Allocation failed - JavaScript heap out of memory`，堆 1.4 GB。

**根因**：向量（2560 维 Float64，base64 后每条约 42 KB）和记忆正文一起存在
`kernel-state.json` 里，而且存了两份（`vector` 镜像 + `vectors`）。每次保存都全量
`JSON.stringify` 一个 272 MB 的对象，必然把堆打穿。

**改法**：
- 新增 `kernel/memory/vector/sqlite-store.js`：`entries(idx INTEGER PRIMARY KEY, entry TEXT)`
  + `meta` 表，用 `node:sqlite`。`loadAll()` 用 `iterate()` 流式读，不用 `.all()`
  ——后者会一次性把 500 MB 拉进内存，等于换了个地方继续 OOM。
- `kernel/index.js`：`vectorDb` 能打开就把 `vector` 从 JSON 里摘掉（`vector: undefined`）；
  加载时优先读 `vectors.db`，库为空才把旧的 `r.value.vector` 一次性迁移过来。
- 保存顺序：主状态先落盘，成功后再写向量，避免「向量新、状态旧」。
- **保存防护**：内存里的条数少于库中已有条数时，绝不按内存边界删库。
  加这条是因为它真的发生过——外部导入用稀疏索引写库，内核按「内存里有 3141 条」
  去 `DELETE WHERE idx >= 3141`，一次抹掉 9513 条记忆。

**效果**：`kernel-state.json` 272 MB → 1.7 MB；`vectors.db` 520 MB；启动索引 9500+ 条约 2.3 秒。

---

## 2. `fix(expression)` 模型超时不再直接空回

**问题**：用户第一句话经常等 60 秒，然后什么都没收到——界面上就是「点了没反应」。

**根因**：`kernel/index.js` 里模型超时后，`replyOnly` 分支在 fallback 之前就 `return` 了，
`expression/fallback.js` 的兜底台词（「我这边卡了一下，等我一会儿。」）永远走不到。

**改法**：
- 新增 `TRANSIENT_CODES`（`model.timeout` / `model.network` / `model.empty`）与
  `RETRY_WINDOW_MS = 15000`。
- 单次 `expression.respond` 收进 `askBrain()` 闭包，token 计费用 `bookUsage()` 统一记账。
- **快速失败**（15 秒内失败）自动重试一次；已经耗满超时的**不重试**——否则用户要等两分钟，
  比直接说一句更糟。
- fallback 分支：能说话就说兜底台词，不能说话才安静返回，并保留 `modelError` 原因。

---

## 3. `fix(recall)` 召回时排除当前这句话

当前这句话和自身的相似度恒为 1，会固定占掉一个召回名额，把真正相关的旧记忆挤掉。
`memory.read()` 传 `exclude: record`。

---

## 4. `fix(conversation)` 上下文窗口被摘要挤爆

**问题**：用户原话「她只能回复单条对话，对上一句话不记得」。她自己也说
「看不到原话。只有摘要，大概说了什么，一字一句的没了。」

**根因**：`kernel/conversation/index.js` 的 `render()` 先截摘要、再算轮次预算，而
`DEFAULT_SUMMARY.maxChars`(600) 等于 `DEFAULT_WINDOW.maxChars`(600)，
再加上摘要块前缀 `【更早的对话摘要】\n` 的 10 个字，轮次预算恒为 0：

```js
if (summary.length > cap) summary = summary.slice(0, cap);          // 截到 600
const budget = Math.max(0, cap - (summary ? summary.length + 1 : 0)); // 600 - 601 = 0
if (used + line.length > budget) break;                              // 立即 break
```

而且总预算远没用满：`context-budget.js` 给提示词约 2488 token（≈4000 中文字），
对话窗口却只占 600 字。

**改法**：
- `DEFAULT_WINDOW`：`maxTurns` 8 → 12，`maxChars` 600 → 1200。
- `render()` 重写为「最近轮次优先」：从最新一条往前装，装不下就停；摘要只能吃剩下的
  空间，且最多占一半（剩余不足 80 字就不放摘要）。
- `DEFAULT_SUMMARY.maxChars` 600 → 300，保证摘要明显小于对话窗口。
- `mergeSummary` 重写：模型已经合并过就不要再拼一遍旧内容。原先提示词要求「合并旧摘要、
  不要丢掉旧事实」，模型把旧内容原样写回，代码再拼一次旧摘要，同一段事实会重复 2–3 遍。

**效果**：8 轮对话 + 摘要的渲染从「0 条轮次」变成 428 字含最近 9 轮；
跨轮追问「我刚才说我买了什么」从答不出变成准确答出，延迟 62.8 s → 2.9 s。

---

## 5. `fix(persona)` 人格卡进入表达层

**问题**：问「你叫什么名字」答「名字你没有给我定过」；问「你现在是睦还是 Mortis」答
「我分不清」。人格卡明明在，nexus 行为环的请求里也有完整卡文，但她说话那层完全没拿到。

**根因**：表达层的身份来自 `createIdentity({ persona })`，而宿主启动内核时**根本没传
`persona`** → `core` 恒为空 → `personaLayers()` 返回 `[]` → system 提示词里没有卡。
（`kernel/support/index.js:94`）

**改法**：
- `createIdentity` 增加 `setCore()` / `setName()` / `hasCore()`，支持运行中热更新。
- 宿主启动内核时把卡正文作为 `persona.core` 传进去；读不到就按空人格启动，不阻塞启动。
- 换卡后立即 `setCore()` 生效，不必重启内核。

---

## 6. `feat(host)` 桌宠启动器、聊天接口、内核自启

0.8.11 只有网页界面，没有桌宠能力，也没有对外的聊天接口。补一层宿主集成。

**新增 HTTP 接口**：
- `POST /surfcore-api/chat`：桌宠桥接的对话入口。走
  `kernel.respond(event, viewer, { replyOnly: true })`，只取 `kind === 'say'` 的回复，
  不触发主动行为。
- `GET /surfcore-api/pet/status`、`POST /surfcore-api/pet/launch`、
  `POST /surfcore-api/pet/stop`：读 `pet-config.json` 并起停桌宠。
- 变更检查白名单加入 `/surfcore-api/chat`，否则每次对话都会触发一次「配置已变更」审计噪音。

**内核自启**：
- 新增 `kernel-autostart.json` 记录开关；启动 / 手动停止内核会同步写这个文件。
- `mountSurfCore` 末尾延迟 8 秒自动拉起内核（给启动动画留时间），失败只记警告。
- 8 秒的原因：DSH 刚起来时 `webServer` 和配置文件还不稳定，立刻拉会读到空配置。

**人格卡注入**（配合第 5 条）：
- 模块级 `readPersonaForKernel()` 从 `nexus/personas` 读当前卡正文，并用
  `/^[ \t]*你是.../` 抽出她的名字一起交给内核。
- `label` 是文件名（`SOUL.md`），不能当名字用。
- 首次运行时 `personaLayers` 可能还是空的，内核创建后再 `setCore/setName` 兜底一次。

**`kernel/pet-launcher.js`（新增）**：起桥接服务和桌宠 Electron 窗口，写 `host.json`
供桌宠读 `baseUrl` + token。**spawn Electron 前必须删掉环境变量
`ELECTRON_RUN_AS_NODE`**，否则 Electron 会以 Node 模式启动并报
`Cannot find module 'electron'`。

---

## 7. `client.js` 的改动（补丁脚本）

`client.js` 是 91 MB 的构建产物，源码仓库里没有它。改动有两处：

1. 在 `function ModelResourceEntry() {` 之前插入 `PetLaunchButton` 组件（56 行，
   见 `patches/pet-launch-button.jsx`）。
2. 内核页把原来的 `h(VersionNotice)` 换成
   `view === 'kernel' && !shift && h(PetLaunchButton)`。

用法：

```bash
node patches/apply-client-pet-button.mjs <path/to/surfcore/client.js>
node patches/apply-client-pet-button.mjs <path/to/surfcore/client.js> --revert
```

**已知取舍**：替换之后 `VersionNotice`（版本更新提示）不再渲染，组件定义还在。
如果想两者都保留，把替换文本改成
`h(React.Fragment, null, h(VersionNotice), h(PetLaunchButton))`，脚本头部注释里有说明。

---

## 8. 运行配置（不在本仓库里，属于用户数据目录）

`<SurfCore user-data>/state/persona-core/` 下：

| 文件 | 作用 | 关键内容 |
| --- | --- | --- |
| `butler-model.json` + `butler-selection/selection.json` | 管家模型 | `khala / deepseek-v4.1-flash-1017` |
| `voice-models.json` | 语音模型 | `artifactDir` 指向本机 GPT-SoVITS 安装目录，`runtime.command` = `runtime\python.exe`，`args` 指向服务配置，`ref_audio_path` 指向本机授权音色样本 |
| `memory-models/models.json` | 记忆嵌入 | `qwen3-embedding-4b` → `text-embedding-qwen3-embedding-4b`，本地 OpenAI-compatible embeddings endpoint，2560 维 |
| `kernel-autostart.json` | 内核自启开关 | `{"enabled": true}` |
| `nexus/personas/current-card.json` | 人格卡 | `label: "SOUL.md"` |

语音能随 DSH 自启的关键：`voice-models.json` 里必须有 `artifactDir` 和
`runtime.command`。只填 `endpoint` 不填 `command` 时，SurfCore 只做「连」不做「拉」，
9880 没人监听就报 `voice-model.service-down`。`command` 用相对路径 `runtime\python.exe`
——裸 `python.exe` 会走 PATH 找到系统 python，缺依赖。

---

## 9. 辅助脚本（`extras/`）

- `extras/import-openclaw.mjs`：把 openclaw 的 `memory_index_chunks`（`memory` 源）
  导入 SurfCore 的 `vectors.db`。要点：
  - openclaw 的 `embedding` 列是 20480 字节 = `Float64Array[2560]`，与 SurfCore 的
    `text-embedding-qwen3-embedding-4b` 同模型、L2 模长 1.000000，可直接复用。
  - 导入前先把已有条目压成连续索引 `0..n-1`，再用 `COUNT(*)` 起算，否则稀疏索引会
    触发上面第 1 条的删除防护（或者更糟，被删掉）。
  - 每条必须补 `to.audiences = [{adapter:'pet', channel:'pet', kind:'private'}]`，
    否则 `allowed()` 返回 false，永远召不回来。

---

## 验证记录

| 项目 | 结果 |
| --- | --- |
| 上下文 | 8 轮 + 摘要渲染 428 字含最近 9 轮；跨轮追问 2.9 s 答对 |
| 记忆 | 9524 条，`indexed=9516 pending=0 failed=0`；问「QQ 消息长度限制」答「大概 500 字，超过会截断」 |
| 人格 | 问「你现在是睦还是 Mortis」答「睦。话少、回得短的这个，就是睦。」 |
| 语音 | `POST /voice/models/synthesize` 返回 247 KB / 3.86 s 音频 |
| 自启 | DSH 起来约 8 秒后内核 running，9880 由 DSH 子进程托管，DSH 退出不留残留端口 |
| 离线挂载 | `mountSurfCore` 成功，138 条路由 |

## 打补丁前请先做离线挂载检查

改完 `index.js` 一定要跑一次离线挂载，否则一个作用域错误会让插件**静默半死**
（只有第一条路由挂上，其余全 404）：

```bash
cd <surfcore 目录> && ELECTRON_RUN_AS_NODE=1 "<DSH 安装目录>/DeepSeek Harness.exe" /tmp/probe-apply.mjs
# 期望输出：mountSurfCore 成功，注册路由数: 138
```
