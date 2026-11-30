# SurfCore

SurfCore 是 DSH 的人格内核插件。主程序提供内置内核、冻结的大适配器和常驻管家。平台模块另行安装，每个模块提供自己的小适配器和业务实现。

## 初次使用

安装运行 ZIP 后，在 DSH 中打开 SurfCore。大脑页列出 11 张官方会话卡。可以编辑固定提示词、输入模板和会话模型。进入「自主意识 → 信息流 → 导入信息流」，选择所需的官方 JSON。人格卡、运行许可和会话模型分别由用户配置。

「信息——目的生成信息流」的文件名是 `information-purpose.flow.json`。「一/二级闸门判断信息流」的文件名是 `level-two-consent.flow.json`。两份范本都在本源码的 `official-presets` 目录。管家手册「使用 → 获取资源」列出本地模型和向量运行时的下载入口。「表达 → 语音 → 服务商模型」可以打开随包音色样本的目录，供用户选择上传。

## 版本号与手动更新

`X.Y.Z` 表示这批改动要交付的正式版本。`X` 用于不兼容的公开接口或数据格式变更，`Y` 用于向后兼容的新能力，`Z` 用于向后兼容的修复。升 `X` 时将 `Y` 和 `Z` 归零，升 `Y` 时将 `Z` 归零。这里的版本号属于 SurfCore 整包。内核、大适配器和 UI 的版本在管家中分项显示。

| 分支 | 对象 | 整包版本 | 发包时机 |
| --- | --- | --- | --- |
| `dev` | 仅供站长高频测试，请所有用户勿选 | `X.Y.Z-dev.N` | 每次发布站长测试包，递增该目标版本的开发序号 |
| `pre-release` | 开发者或测试用户 | `X.Y.Z-pre-release.N` | 选定 `dev` 的改动合入后发包，递增该目标版本的先行序号 |
| `main` | 正式用户 | `X.Y.Z` | 先行版验收通过，合入 `main` 并发布正式包 |

例如，`0.8.10-dev.9` → `0.8.10-dev.10` → `0.8.10-pre-release.1` → `0.8.10`。两个通道的 `N` 各自从 1 开始，按数值比较（`pre-release.9` 早于 `pre-release.10`），只有发包才占用序号。若先行测试发现问题，可以在 `dev` 修复后发布 `0.8.10-pre-release.2`。正式版发布后，兼容修复开 `0.8.11-dev.1`，兼容新功能开 `0.9.0-dev.1`。已经公开的标签和 ZIP 始终对应原来的内容。

管家「关于 → 检查更新」默认选中当前安装包所属通道。点击检查时，先行版同时查询 `pre-release` 和 `main`。当前体验的版本转正时，管家优先显示正式版发行页。如果下一期先行版也已发布，可以继续体验。较旧的正式版仅展示版本信息。正式版和站长测试版分别查询 `main` 和 `dev`。切换查询通道只在本次查看时生效。需要更新时，打开发行页，手动下载对应 ZIP，核对显示的 SHA-256。备份现有安装和用户数据，退出 DSH，将干净 ZIP 解压到新的主程序目录，让 DSH 加载该目录并重启。用户配置、会话和记忆继续使用原有数据目录。

### 维护者发布

1. 发行仓库为 `Mieksido/surfcore`，由源码 `package.json` 的 `surfcoreReleaseRepository` 指定。在目标分支提交对应的整包 `version`，完成构建及验收。
2. 在已验收的源码提交上打 `v<version>` 标签。发布同名 GitHub Release，上传 `surfcore-clean-<version>.zip`，核对其 SHA-256。`dev` 和 `pre-release` 的 Release 勾选预发布，`main` 的 Release 选正式发布。
3. 回到同一分支运行 `node scripts/record-channel-release.mjs`，提交生成的 `.github/surfcore-channels/<分支>.json`。这条记录指向用户可下载的发行包。开发者可以继续提交和合并，直到下一次发包再移动记录。

## 构建运行 ZIP

准备 Node.js 22.13 或更高版本及 Python 3。从本源码根目录在 PowerShell 运行以下命令。输出目录必须已存在，脚本会拒绝替换同名 ZIP。

```powershell
New-Item -ItemType Directory -Path dist
python scripts/build-clean-release.py dist
```

打包脚本生成客户端，读取 `tools/core-release-files.json`，并在 ZIP 中写入 `surfcore-release.json` 及每个载荷的 SHA-256。设置 `SOURCE_DATE_EPOCH` 可固定构建时间。要从源码直接加载插件，先运行 `node ui/build.mjs --root .` 生成客户端。

## 外接模块

管家手册「开发 → 开发者公约」可下载 Markdown 原文。源码中的原文在 `docs/persona-core/外接模块开发者公约.md`。React 与 React DOM 的许可原文位于 `ui/art/octivia-paper`。项目许可证见根目录 `LICENSE`。
