# patches

`client.js` 是 SurfCore 的私有构建产物（91 MB），源码仓库里没有它，也没有
`ui/build.mjs`，因此拿不到未修改的原始文件做严格 diff。它的改动用补丁脚本表达。

## 用法

```bash
# 打补丁
node patches/apply-client-pet-button.mjs "C:/Users/<you>/.dsh/profiles/desktop/surfcore/client.js"
# 回退
node patches/apply-client-pet-button.mjs "C:/Users/<you>/.dsh/profiles/desktop/surfcore/client.js" --revert
```

脚本是幂等的：已经有 `PetLaunchButton` 就直接退出。锚点找不到或出现多次会报错，
不会写坏文件。改完需要重启 DSH 才生效（`client.js` 在插件加载时读入）。

## 内容

- `pet-launch-button.jsx`：要插入的 56 行组件，从已打过补丁的 `client.js` 原样抽出。
- `apply-client-pet-button.mjs`：插入组件 + 替换内核页渲染。
