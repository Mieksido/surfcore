window.__ModuleLoader__.load({
  id: 'surfcore',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useMemo } = React;

    /* 来源映射（src/lib/source.js，构建时内联；UI 唯一平台字典） */
    /* __SOURCE_LIB__ */

    /* 语音控制面 API 层（src/lib/voice-control.js，构建时内联） */
    /* __VOICE_CONTROL_LIB__ */
    /* __LEXICON_LIB__ */
    /* __BRAIN_LIB__ */
    /* __REFLEX_LIB__ */
    /* __PICTURES_LIB__ */
    /* __IMAGE_LIB__ */
    /* __SENSES_LIB__ */
    /* __FLOATING_SHELL__ */
    function ModuleFoldButton({expanded, onToggle, bodyId, title, className, children}) {
      const action = expanded ? '收起' : '展开';
      return h('button', {type:'button', className, onClick:onToggle, 'aria-expanded':expanded,
        'aria-controls':bodyId, 'aria-label':action+' '+title}, children,
        h('span', {className:'sc-module-fold-label', 'aria-hidden':true}, action));
    }
    const modelResourceNote = '听觉、视觉可以导入本地模型，语音的本地模型和服务商模型均需导入，向量记忆有一个运行时 ZIP 和三个可选的本地模型。本地和服务商两种方式都须导入运行时 ZIP，使用本地方式时再选一个模型下载并导入。';
    const modelResourceLinks = [
      ['夸克网盘', 'https://pan.quark.cn/s/85db12754d9f?pwd=655J'],
      ['百度网盘', 'https://pan.baidu.com/s/1MLDj7XfFsC8iCowmsus7bA?pwd=n1x5'],
      ['迅雷网盘', 'https://pan.xunlei.com/s/VP7ZnYqQ_ZDiKpNPYNMrdbU5A1?pwd=pfjs#'],
      ['UC网盘', 'https://drive.uc.cn/s/ce972856d8ce4'],
    ];

    function ModelResourceList() {
      const [feedback, setFeedback] = useState('');
      async function copyLink(name, url, address) {
        try {
          await navigator.clipboard.writeText(url);
          setFeedback(name + '链接已复制');
        } catch {
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(address);
          selection.removeAllRanges();
          selection.addRange(range);
          let copied = false;
          try { copied = document.execCommand('copy'); } catch {}
          if (copied) selection.removeAllRanges();
          setFeedback(copied ? name + '链接已复制' : '已选中链接，请手动复制');
        }
      }
      return h('section', {className:'sc-model-resources'},
        h('p', {className:'sc-resource-note'}, modelResourceNote),
        h('ul', {className:'sc-resource-links'}, modelResourceLinks.map(([name,url]) =>
          h('li', {key:name},
            h('div', {className:'sc-resource-info'}, h('strong', null, name), h('span', {className:'sc-resource-address'}, url)),
            h('div', {className:'sc-resource-actions'},
              h('button', {type:'button',className:'sc-btn ghost',onClick:e=>copyLink(name,url,e.currentTarget.closest('li').querySelector('.sc-resource-address'))}, '复制链接'),
              h('a', {className:'sc-btn',href:url,target:'_blank',rel:'noopener noreferrer'}, '默认浏览器打开'))))),
        h('div', {className:'sc-resource-status',role:'status'}, feedback));
    }

    function VersionNotice() {
      const dialog = useRef(null);
      return h(React.Fragment, null,
        h('button', {type:'button', className:'sc-btn sc-version-trigger', 'aria-haspopup':'dialog',
          onClick:()=>dialog.current.showModal()}, '版本须知（必读）'),
        h('dialog', {ref:dialog, className:'sc-zip-dialog sc-version-notice', 'aria-labelledby':'sc-version-notice-title',
          onKeyDown:event=>{
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              dialog.current.close();
            }
          },
          onContextMenu:event=>{event.preventDefault(); event.stopPropagation(); dialog.current.close();}},
          h('h2', {id:'sc-version-notice-title'}, '您将在默认知悉以下内容的前提下使用当前版本的SurfCore'),
          h('p', null, '当前版本非正式稳定版，而为开发版，完善性正在打磨，部分功能尚不完整。'),
          h('p', null, '如果您只想作为普通正式用户使用SurfCore，则可能不会获得很好的使用体验，还请关注后续上线的正式版。'),
          h('p', null, '如果您想成为开发者之一，可以根据管家系统——开发中的《开发者公约》制作喜欢的外接模块，以供后续正式版的用户使用。'),
          h('footer', null, h('button', {type:'button', className:'sc-btn ghost', onClick:()=>dialog.current.close()}, '关闭'))));
    }

    function ModelResourceEntry() {
      const dialog = useRef(null);
      const [open, setOpen] = useState(false);
      React.useLayoutEffect(() => {
        if (!open) return;
        const node = dialog.current;
        node.showModal();
        return () => node.close();
      }, [open]);
      return h('div', {className:'sc-resource-entry'},
        h('button', {type:'button',className:'sc-btn','aria-haspopup':'dialog',onClick:()=>setOpen(true)}, '获取本地模型资源'),
        open && h('dialog', {className:'sc-zip-dialog sc-resource-dialog',ref:dialog,'aria-label':'获取本地模型资源',
          onCancel:e=>{ e.preventDefault(); setOpen(false); },
          onContextMenu:e=>{ e.preventDefault(); e.stopPropagation(); setOpen(false); }},
          h('header', {className:'sc-resource-header'}, h('h2', null, '获取本地模型资源'),
            h('button', {type:'button',className:'sc-btn ghost',onClick:()=>setOpen(false)}, '关闭')),
          h(ModelResourceList)));
    }
    /* __BUTLER_SHELL__ */

    /* 全局右键返回：输入控件内不触发，交给浏览器原生右键菜单。
       统一收口在这里，以后新增 input/textarea/contenteditable 自动生效。 */
    const NON_TEXT_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'hidden']);
    function isEditableContextTarget(target) {
      let node = target;
      if (node && node.nodeType !== 1 && node.parentElement) node = node.parentElement;
      if (!node || node.nodeType !== 1) return false;
      if (typeof node.closest !== 'function') return false;
      const input = node.closest('input');
      if (input) return !NON_TEXT_INPUT_TYPES.has(String(input.type || 'text').toLowerCase());
      if (node.closest('textarea, select, [role="textbox"]')) return true;
      const editable = node.closest('[contenteditable]');
      if (editable) return String(editable.getAttribute('contenteditable') || '').toLowerCase() !== 'false';
      return false;
    }

    /* ┢�┢� 构建时注入的真数据（壳只陈列，不推断�?┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    /* __MODULE_PLANETS__ */
    /* __KERNEL_ABILITIES__ */
    const KERNEL_DATA = __KERNEL_DATA__;
    const MEMORY = __MEMORY_DATA__;
    const BG_SHIFT = __BG_SHIFT__;
    const BG_VIDEOS = __BG_VIDEOS__;
    const BUILD = __BUILD__;

    /* ┢�┢� 内核区块（照内核目录念） ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    const BLOCKS = [
      { id: 'reflex', name: '条件反射', en: 'REFLEX', note: '目的 · 响应条件 · 限频 · 收尾', hue: 205 },
      { id: 'purpose', name: '目的', en: 'PURPOSE', note: '驱动 · 目标假设 · 观察账本 · 闭环', hue: 268 },
      { id: 'memory', name: '记忆', en: 'MEMORY', note: '写入流水线 · 双卡双线 · 联想 · 分节读', hue: 205 },
      { id: 'attention', name: '时机', en: 'ATTENTION', note: '唤醒分级 · 群分层 · 鱼群 · 合批 · 轮次守卫', hue: 172 },
      { id: 'expression', name: '大脑', en: 'BRAIN', note: '选择模型 · 记忆与人格提示词 · 模型调用', hue: 190 },
      { id: 'voice', name: '语音', en: 'VOICE', note: '语音合成 · 音色 · 试听', hue: 205 },
      { id: 'vision', name: '识图', en: 'VISION', note: '媒体摘要 · 图片/语音的文字稿', hue: 330 },
      { id: 'sense-vision', name: '视觉', en: 'VISION', note: '图片理解 · 独立模型 · 识别记录', hue: 205 },
      { id: 'sense-hearing', name: '听觉', en: 'HEARING', note: '语音转文字 · 独立模型 · 识别记录', hue: 205 },
      { id: 'lexicon', name: '黑话', en: 'LEXICON', note: '候选 · 确认 · 防注入 · 提取提示词', hue: 42 },
      { id: 'sticker', name: '图储', en: 'PICTURE LIBRARY', note: '收藏图片 · 表情素材 · 表达取用', hue: 205 },
      { id: 'image-generation', name: '生图', en: 'IMAGE GENERATION', note: '选择模型 · 生成图片 · 后台任务', hue: 205 },
      { id: 'closure', name: '收尾', en: 'CLOSURE', note: '道别 · 安静 · 聊太久 → 结束点', hue: 240 },
      { id: 'settings', name: '设置', en: 'SETTINGS', note: '声明校验 · 阈值 · 导出导入', hue: 150 },
      { id: 'support', name: '支撑', en: 'SUPPORT', note: '审计 · 预算 · 身份 · 谁是谁 · 我是谁', hue: 220 },
    ];

    const GROUPS = [
      { id: 'consciousness', name: '自主意识', en: 'CONSCIOUSNESS', note: '模式以后台为准', position: 'top', hue: 220, blocks: ['reflex'] },
      { id: 'brain', name: '大脑', en: 'BRAIN', note: '模型 · 思考', position: 'left', hue: 205, blocks: ['expression'] },
      { id: 'memory', name: '记忆', en: 'MEMORY', note: '长期记忆 · 检索', position: 'left', hue: 205, blocks: ['memory'] },
      { id: 'senses', name: '感官', en: 'SENSES', note: '视觉 · 听觉', position: 'right', hue: 205, blocks: ['sense-vision', 'sense-hearing'] },
      { id: 'voice', name: '表达', en: 'EXPRESSION', note: '语音 · 生图与图储', position: 'right', hue: 205, blocks: ['voice'], groups: ['pictures'] },
    ];
    const PICTURES_GROUP = { id: 'pictures', name: '生图与图储', en: 'IMAGES', parent: 'voice',
      note: '生图创建新图片，图储保管值得留下的图片，供表达时取用。', hue: 205, blocks: ['image-generation', 'sticker'] };
    // 保留既有内部路由编号；这里只为未来能力留入口，不映射旧目的/时机等区块。
    const SETTINGS_GROUP = { id: 'settings-tools', name: '内核能力清单', en: 'KERNEL ABILITIES',
      note: '暂无更多能力。', hue: 205, blocks: [] };
    const findGroup = (id) => GROUPS.find((g) => g.id === id) || [SETTINGS_GROUP, PICTURES_GROUP].find((g) => g.id === id) || null;

    const LANES = [
      { r: 150, periodSec: 190, dir: 1, cap: 20 },
      { r: 208, periodSec: 260, dir: -1, cap: 28 },
      { r: 266, periodSec: 340, dir: 1, cap: 36 },
    ];
    const LANE_TOTAL = LANES.reduce((n, l) => n + l.cap, 0);

    const capOf = (blockId) => (KERNEL_DATA.blocks[blockId] || { capabilities: [] }).capabilities;
    const settingsOf = (blockId) => (KERNEL_DATA.settings || []).filter((s) => s.block === blockId);

    const CSS = `
/* __BUTLER_STYLES__ */
.sc-module-fold-label{display:inline-flex;align-items:center;justify-content:center;gap:8px;flex:none;padding:5px 10px;
  border:1px solid var(--fold-edge);border-radius:6px;background:var(--fold-fill);color:var(--fold-ink);font-family:inherit;font-size:13px;font-weight:600;line-height:1.3;white-space:nowrap}
.sc-module-fold-label::after{content:'';width:7px;height:7px;box-sizing:border-box;border:solid currentColor;border-width:0 2px 2px 0;
  transform:rotate(-45deg);transition:transform .16s ease}
[aria-expanded=true]>.sc-module-fold-label::after{transform:rotate(45deg)}
button:active>.sc-module-fold-label{transform:translateY(1px)}
@media(prefers-reduced-motion:reduce){.sc-module-fold-label::after{transition:none}}
/* 主界面以 1120×840 排版。以 2080×1560 物理像素为上限，按宿主留给面板的宽、高等比居中。 */
.sc-root{position:relative;display:flex;width:100%;height:100%;min-width:0;min-height:0;box-sizing:border-box;overflow:clip;border-radius:16px;background:#02050b;
  color:#cfe6ff;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
.sc-root:focus-visible{outline:2px solid #79c8ee;outline-offset:-2px}
.sc-frame-slot{position:relative;flex:0 0 auto;margin:auto;overflow:hidden;border-radius:16px;width:calc(1120px * var(--sc-frame-scale,0));height:calc(840px * var(--sc-frame-scale,0))}
.sc-frame{position:absolute;left:0;top:0;width:1120px;height:840px;
  transform:scale(var(--sc-frame-scale,0));transform-origin:0 0;container-type:size;
  display:flex;flex-direction:column;overflow:hidden;border-radius:16px;
  background:radial-gradient(120% 90% at 50% 8%, #0b1b33 0%, #060d1a 46%, #03060d 100%);
  box-shadow:inset 0 0 90px rgba(29,78,216,.20), inset 0 0 2px rgba(56,189,248,.5)}
.sc-root *{box-sizing:border-box}
/* 背景：三场景 cover 铺满，竖图上移取景，边缘径向淡出 */
.sc-bg{position:absolute;inset:0;z-index:0;pointer-events:none;overflow:hidden;container-type:size;
  mask-image:radial-gradient(78% 86% at 50% 46%, #000 52%, rgba(0,0,0,.55) 78%, transparent 98%);
  -webkit-mask-image:radial-gradient(78% 86% at 50% 46%, #000 52%, rgba(0,0,0,.55) 78%, transparent 98%)}
.sc-bg::after{content:'';position:absolute;inset:0;
  background:linear-gradient(180deg, rgba(4,10,20,.34) 0%, rgba(4,10,20,.06) 48%, rgba(3,8,16,.52) 100%)}
.sc-video-scene{position:absolute;inset:0;background-size:cover;background-position:center;opacity:0;visibility:hidden;filter:saturate(.62)}
.sc-video-scene.active{opacity:.72;visibility:visible}
.sc-background-video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0}
.sc-background-video.ready{opacity:1}

.sc-paths{position:absolute;inset:0;z-index:1;pointer-events:none}

.sc-grid{z-index:1;position:absolute;inset:0;pointer-events:none;opacity:.16;
  background-image:linear-gradient(rgba(56,189,248,.24) 1px,transparent 1px),linear-gradient(90deg,rgba(56,189,248,.24) 1px,transparent 1px);
  background-size:44px 44px;mask-image:radial-gradient(circle at 50% 45%,#000 30%,transparent 78%)}
.sc-scan{position:absolute;left:0;right:0;height:160px;pointer-events:none;z-index:2;
  background:linear-gradient(180deg,transparent,rgba(56,189,248,.06),transparent);animation:sc-scan 7s linear infinite}
@keyframes sc-scan{0%{top:-160px}100%{top:100%}}
.sc-hud{position:relative;z-index:8;display:flex;align-items:center;gap:12px;padding:13px 18px;
  border-bottom:1px solid rgba(56,189,248,.16);background:linear-gradient(180deg,rgba(8,20,38,.9),rgba(8,20,38,0))}
.sc-mark{width:10px;height:10px;border-radius:2px;background:#22d3ee;box-shadow:0 0 12px #22d3ee;animation:sc-blink 2.4s ease-in-out infinite}
@keyframes sc-blink{0%,100%{opacity:1}50%{opacity:.35}}
.sc-title{font-size:13px;letter-spacing:.28em;font-weight:700;color:#e6f4ff}
.sc-badge{font-size:10px;letter-spacing:.18em;padding:3px 8px;border-radius:999px;color:#7dd3fc;
  border:1px solid rgba(56,189,248,.35);background:rgba(14,116,144,.16)}
.sc-crumb{font-size:10.5px;letter-spacing:.2em;color:#67e8f9;cursor:pointer;background:none;border:0;padding:2px 4px}
.sc-crumb:hover{color:#e0f2fe;text-shadow:0 0 10px rgba(56,189,248,.9)}
.sc-spacer{flex:1}
.sc-clock{font-size:11px;letter-spacing:.16em;color:#7dd3fc;opacity:.9}
.sc-build{font-size:9px;letter-spacing:.14em;color:#3f6b92}
.sc-stage{position:relative;flex:1;min-height:0;overflow:hidden}

/* 原速视频位于按钮下方；复用背景暗度与边缘渐隐，不逐帧复制到Canvas。 */
.sc-shift-video{position:absolute;inset:0;z-index:0;pointer-events:none;opacity:0;will-change:opacity;
  mask-image:radial-gradient(78% 86% at 50% 46%,#000 52%,rgba(0,0,0,.55) 78%,transparent 98%)}
.sc-shift-video video{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:contain;visibility:hidden;opacity:.72;filter:saturate(.62)}
.sc-shift-video video[data-active="true"]{visibility:visible}
.sc-shift-video::after{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(4,10,20,.34) 0%,rgba(4,10,20,.06) 48%,rgba(3,8,16,.52) 100%)}
.sc-frame.shift-playing .sc-shift-video{opacity:1}
.sc-frame .sc-bg{will-change:opacity}
.sc-frame.shift-playing .sc-bg{opacity:0}
.sc-frame.shift-fading .sc-bg{opacity:1}
.sc-frame.shift-fading .sc-shift-video{opacity:0}
.sc-shift-error{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);z-index:20;max-width:80%;padding:8px 14px;background:#15263d;color:#e1ecfc;border:1px solid #537a9a;border-radius:8px;font-size:12px}
.sc-frame:not(.shift-go) .sc-stage.shift-leave{opacity:0;transition:opacity .11s linear;pointer-events:none}
/* 点击后1秒直接显示并启用普通控件；只禁止重入视频转场。 */
.sc-frame.shifting .sc-stage :is(.sc-menu,.sc-enter,.sc-kernel-in,.sc-tilt,.sc-disc,.sc-holo-glow){animation-duration:1ms;animation-delay:0s}
.sc-frame:not(.shift-go) .sc-stage.shift-leave *,.sc-frame:not(.shift-go) .sc-stage.shift-leave *::before,.sc-frame:not(.shift-go) .sc-stage.shift-leave *::after{animation-play-state:paused!important}
/* 转场 */
.sc-zoomwrap{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
  transition:transform .58s cubic-bezier(.22,.9,.24,1), opacity .48s ease}
.sc-zoomwrap.in{transform:scale(1.8);opacity:0}
.sc-zoomwrap.out{transform:scale(.3);opacity:0}
.sc-enter{animation:sc-enter .58s cubic-bezier(.2,.9,.2,1) both}
@keyframes sc-enter{from{transform:scale(.62);opacity:0}to{transform:scale(1);opacity:1}}

/* ┢�┢� 外层：内核核 + 外环 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
.sc-kernel{position:relative;width:min(62cqh,470px);height:min(62cqh,470px);min-width:320px;min-height:320px;
  --orb-hue-shift:12deg;filter:hue-rotate(var(--orb-hue-shift))}
.sc-ksvg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.sc-arc-a{animation:sc-spin 16s linear infinite;transform-origin:180px 180px}
.sc-arc-b{animation:sc-spin 10s linear infinite reverse;transform-origin:180px 180px}
.sc-arc-c{animation:sc-spin 26s linear infinite;transform-origin:180px 180px}
@keyframes sc-spin{to{transform:rotate(360deg)}}
.sc-orbit{position:absolute;left:50%;top:50%;width:76%;height:76%;transform:translate(-50%,-50%);border-radius:50%;
  cursor:pointer;transition:transform .24s ease, box-shadow .24s ease, border-color .24s ease;
  border:1px solid rgba(56,189,248,.32)}
.sc-orbit:hover{transform:translate(-50%,-50%) scale(1.035);border-color:rgba(103,232,249,.85);
  box-shadow:0 0 28px rgba(56,189,248,.45), inset 0 0 26px rgba(56,189,248,.18)}
.sc-orbit .hint{position:absolute;left:50%;bottom:-26px;transform:translateX(-50%);white-space:nowrap;
  font-size:10px;letter-spacing:.24em;color:#4f7ea8;opacity:0;transition:opacity .2s}
.sc-orbit:hover .hint{opacity:1;color:#7dd3fc}
.sc-core{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;cursor:pointer;
  background:none;border:0;color:inherit;padding:0;transition:transform .22s ease}
.sc-core:hover{transform:translate(-50%,-50%) scale(1.05)}
.sc-pulse{position:absolute;left:50%;top:50%;width:190px;height:190px;border-radius:50%;transform:translate(-50%,-50%);
  background:radial-gradient(circle,rgba(56,189,248,.30),transparent 70%);animation:sc-pulse 3.4s ease-in-out infinite;pointer-events:none}
@keyframes sc-pulse{0%,100%{opacity:.55;transform:translate(-50%,-50%) scale(.94)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.08)}}
.sc-core-name{font-size:40px;font-weight:800;letter-spacing:.2em;color:#f2faff;
  text-shadow:0 0 26px rgba(56,189,248,.95),0 0 60px rgba(59,130,246,.55)}
.sc-core-en{margin-top:6px;font-size:10px;letter-spacing:.52em;color:#7dd3fc}
.sc-core-toggle{margin-top:14px;font-size:10px;letter-spacing:.26em;color:#4f7ea8}
.sc-core:hover .sc-core-toggle{color:#9fe7ff}
.sc-sweep2{position:absolute;left:50%;top:50%;width:104%;height:104%;transform:translate(-50%,-50%);
  border-radius:50%;pointer-events:none;opacity:.75;
  background:conic-gradient(from 0deg, rgba(56,189,248,.30), transparent 22%, transparent 74%, rgba(167,139,250,.22), transparent 96%);
  mask:radial-gradient(circle, transparent 54%, #000 56%, #000 100%);
  animation:sc-spin 17s linear infinite}
.sc-sat{position:absolute;left:50%;top:50%;width:100%;height:100%;transform:translate(-50%,-50%);
  animation:sc-spin 44s linear infinite;pointer-events:none}
.sc-sat i{position:absolute;width:5px;height:5px;border-radius:50%;background:#a5f3fc;
  box-shadow:0 0 12px #67e8f9,0 0 26px rgba(103,232,249,.7);animation:sc-blink 3.4s ease-in-out infinite}
.sc-hint{position:absolute;bottom:8px;left:50%;transform:translateX(-50%);font-size:10px;letter-spacing:.26em;color:#4f7ea8}

/* ┢�┢� 内层：中央圆�?+ 左右两列菜单（网格布屢�，结构上不重叠） ┢�┢�┢�┢�┢� */
.sc-holo{position:absolute;inset:0;overflow:hidden}
.sc-holo-glow{position:absolute;inset:0;pointer-events:none;opacity:0;animation:sc-bloom-in 1s ease forwards;
  background:radial-gradient(46% 40% at 50% 50%, rgba(56,189,248,.16), transparent 72%)}
@keyframes sc-bloom-in{to{opacity:1}}

/* 三栏：左�?/ 中央圆盘 / 右列；列宽固定，永不越界 */
.sc-layout{position:absolute;inset:0;display:grid;
  grid-template-columns: var(--colw) minmax(0,1fr) var(--colw);
  --colw: clamp(132px, 17.5cqw, 268px);
  gap: clamp(14px, 2cqw, 34px);
  padding: clamp(12px, 2cqh, 26px) clamp(14px, 2cqw, 32px);
  align-items: center}
.sc-col{display:flex;flex-direction:column;justify-content:center;
  gap: clamp(8px, 1.15cqh, 14px); min-height:0; height:100%}
.sc-center{position:relative;display:flex;align-items:center;justify-content:center;min-height:0;min-width:0;height:100%}

/* 中央圆盘：轻微后仰，整个塞在中间栏里 */
.sc-disc{position:relative;aspect-ratio:1;width:min(58cqh, 100%);height:auto;max-height:100%;flex:0 0 auto;
  border-radius:50%;transform:rotateX(34deg);transform-origin:50% 50%;
  background:radial-gradient(circle at 50% 44%, rgba(20,52,92,.38), rgba(6,17,32,.30) 62%, rgba(3,8,16,.44));
  border:1px solid rgba(147,225,255,.42);
  box-shadow:inset 0 0 90px rgba(56,189,248,.12), inset 0 1px 0 rgba(210,246,255,.32),
    0 0 0 1px rgba(56,189,248,.16), 0 0 70px rgba(56,189,248,.18);
  overflow:hidden;animation:sc-disc-in .8s cubic-bezier(.2,.9,.2,1) both}
@keyframes sc-disc-in{from{opacity:0;transform:rotateX(0deg) scale(.9)}to{opacity:1;transform:rotateX(34deg) scale(1)}}
.sc-disc-grid{position:absolute;inset:0;border-radius:50%;pointer-events:none;opacity:.26;
  background-image:
    linear-gradient(rgba(125,211,252,.16) 1px, transparent 1px),
    linear-gradient(90deg, rgba(125,211,252,.16) 1px, transparent 1px);
  background-size:26px 26px;
  mask:radial-gradient(circle, #000 48%, rgba(0,0,0,.4) 76%, transparent 94%)}
.sc-disc-rings{position:absolute;inset:0;border-radius:50%;pointer-events:none;
  background:repeating-radial-gradient(circle at 50% 50%,
    rgba(147,225,255,.08) 0 1px, transparent 1px 34px)}
/* 心跳：硬切换，但收着点（不扎眼）：本�?36%，峰�?.9 */
.sc-heart{position:absolute;left:50%;top:50%;width:23%;aspect-ratio:1;
  transform:translate(-50%,-50%);border-radius:50%;pointer-events:none;
  background:radial-gradient(circle, rgba(220,244,255,.85) 0%, rgba(170,225,250,.55) 24%, rgba(90,185,240,.28) 46%, rgba(56,189,248,.08) 62%, transparent 74%);
  filter:drop-shadow(0 0 5px rgba(150,230,255,.35)) drop-shadow(0 0 14px rgba(56,189,248,.2));
  animation:sc-beat 2s ease-in-out infinite;will-change:opacity,transform;opacity:0}
.sc-heart::after{content:'';position:absolute;inset:0;border-radius:50%;
  border:1px solid rgba(210,240,255,.4);
  animation:sc-beat-ring 2s ease-out infinite;opacity:0}
@keyframes sc-beat{
  0%{opacity:0;transform:translate(-50%,-50%) scale(.86)}
  9%{opacity:.5;transform:translate(-50%,-50%) scale(1.12)}
  15%{opacity:.32;transform:translate(-50%,-50%) scale(1.02)}
  23%{opacity:.44;transform:translate(-50%,-50%) scale(1.08)}
  34%{opacity:0;transform:translate(-50%,-50%) scale(.9)}
  100%{opacity:0;transform:translate(-50%,-50%) scale(.86)}}
@keyframes sc-beat-ring{
  0%{opacity:0;transform:scale(.94)}
  11%{opacity:.32;transform:scale(1.06)}
  26%{opacity:0;transform:scale(1.3)}
  100%{opacity:0;transform:scale(1.3)}}

.sc-disc-core{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;pointer-events:none}
.sc-disc-core .a{font-size:clamp(16px,2cqh,22px);font-weight:900;letter-spacing:.4em;color:#eaf9ff;
  text-shadow:0 0 18px rgba(125,211,252,1)}
.sc-disc-core .b2{margin-top:6px;font-size:9px;letter-spacing:.34em;color:#7dd3fc;opacity:.85}
.sc-sweep{position:absolute;left:50%;top:50%;width:100%;height:100%;transform:translate(-50%,-50%);
  border-radius:50%;pointer-events:none;opacity:.42;
  background:conic-gradient(from 0deg, rgba(56,189,248,.34), transparent 26%, transparent 74%, rgba(56,189,248,.18), transparent 98%);
  mask:radial-gradient(circle, transparent 46%, #000 48%, #000 100%);
  animation:sc-spin 18s linear infinite}

/* 菜单按钮：统丢�高度、统丢�字号，flex 排布 �?不会重合、不会出�?*/
.sc-menu{position:relative;display:flex;align-items:center;justify-content:space-between;gap:10px;
  width:100%;height:clamp(50px, 6.4cqh, 72px);padding:0 clamp(10px,1cqw,16px);
  cursor:pointer;text-align:left;border:0;color:#eaf9ff;
  background:linear-gradient(180deg, rgba(28,66,110,.34), rgba(7,20,38,.40));
  clip-path:polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
  box-shadow:inset 0 0 0 1px rgba(147,225,255,.45), inset 0 0 24px rgba(125,211,252,.18);
  transition:transform .16s ease, box-shadow .18s ease, background .18s ease;
  opacity:0;animation:sc-menu-in .5s ease both;animation-delay:var(--rd, 0s)}
@keyframes sc-menu-in{from{opacity:0;transform:translateX(var(--dir, -8px))}to{opacity:1;transform:none}}
.sc-col.right .sc-menu{--dir: 8px}
.sc-menu:hover{transform:translateX(var(--hx, 6px));
  background:linear-gradient(180deg, rgba(58,120,178,.52), rgba(9,26,48,.58));
  box-shadow:inset 0 0 0 1px rgba(226,248,255,.95), inset 0 0 32px rgba(147,225,255,.34),
    0 0 26px rgba(56,189,248,.65)}
.sc-col.right .sc-menu:hover{--hx: -6px}
.sc-menu .nm{font-size:clamp(16px, 1.9cqh, 22px);font-weight:900;letter-spacing:.1em;
  text-shadow:0 0 12px rgba(190,240,255,.9)}
.sc-menu .ct{font-size:clamp(9px,.95cqh,11px);font-weight:700;color:#a9e2ff;opacity:.9;white-space:nowrap}
.sc-menu .bar{position:absolute;left:0;bottom:0;height:2px;width:38%;
  background:linear-gradient(90deg, rgba(226,248,255,.95), rgba(125,211,252,0))}
.sc-menu .tick{position:absolute;right:8px;top:50%;width:6px;height:6px;transform:translateY(-50%) rotate(45deg);
  border:1px solid rgba(198,240,255,.6)}
/* 指向圆盘的连接线 */
.sc-menu::after{content:'';position:absolute;top:50%;width:14px;height:1px;
  background:linear-gradient(90deg, rgba(198,240,255,.85), rgba(198,240,255,0))}
.sc-col.left .sc-menu::after{right:-14px;transform:scaleX(-1)}
.sc-col.right .sc-menu::after{left:-14px}

/* 五个系统入口：上方自主意识，左右各两张卡。 */
.sc-group{height:clamp(84px, 12cqh, 132px);flex-direction:column;align-items:flex-start;justify-content:center;
  gap:3px;padding:0 clamp(14px,1.3cqw,20px)}
.sc-group .nm{font-size:clamp(22px, 2.9cqh, 34px);letter-spacing:.16em}
.sc-group .g-sub{font-size:clamp(9px,1.05cqh,12px);font-weight:600;color:#9fd8f8;opacity:.9;
  letter-spacing:.04em;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.sc-group .ct{position:absolute;right:clamp(12px,1.1cqw,18px);top:12px}
.sc-group .tick{top:auto;bottom:12px}
.sc-group:disabled{cursor:default;color:#c8ddec;opacity:.8}
.sc-group:disabled:hover{transform:none;background:linear-gradient(180deg,rgba(28,66,110,.34),rgba(7,20,38,.40));box-shadow:inset 0 0 0 1px rgba(147,225,255,.38)}
.sc-group:focus-visible,.sc-kernel-settings:focus-visible{outline:2px solid #a9e2ff;outline-offset:4px}
.sc-autonomy{position:absolute;left:50%;top:clamp(14px,3cqh,36px);transform:translateX(-50%);width:clamp(176px,24cqw,280px);z-index:6}
.sc-autonomy .sc-group{height:clamp(70px,10cqh,108px);align-items:center;text-align:center}
.sc-autonomy .sc-group .nm{font-size:clamp(20px,2.5cqh,30px)}
.sc-autonomy .sc-group::after{display:none}
.sc-reflex-card{perspective:800px;padding:0!important}
.sc-root .sc-reflex-card:not(.is-reflex):not(:disabled){background:linear-gradient(120deg,rgba(7,23,48,.72),rgba(13,64,88,.42));border-color:rgba(94,218,251,.6);cursor:pointer}
.sc-reflex-front .nm{color:#e1f7ff}.sc-reflex-front .g-sub{color:#a9d7eb}
.sc-nexus-frame{position:absolute;inset:0;border:0;width:100%;height:100%;background:transparent;color-scheme:dark}
.sc-reflex-inner{position:relative;display:block;width:100%;height:100%;transform-style:preserve-3d;transition:transform .5s ease}
.sc-reflex-card.is-reflex .sc-reflex-inner{transform:rotateY(180deg)}
.sc-reflex-face{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;backface-visibility:hidden;padding:8px}
.sc-reflex-back{transform:rotateY(180deg)}
.sc-reflex-switch{display:flex;flex-direction:column;align-items:center;gap:4px;margin-top:7px;min-height:30px}
.sc-reflex-switch-btn{display:flex;align-items:center;justify-content:center;width:44px;height:36px;padding:6px;border:0;border-radius:6px;background:transparent;color:#7dd3fc;cursor:pointer}
.sc-reflex-switch-btn:hover{color:#ecfeff;filter:drop-shadow(0 0 5px rgba(103,232,249,.5))}
.sc-reflex-switch-btn:focus-visible{outline:2px solid #a9e2ff;outline-offset:3px}
.sc-reflex-switch-icon{width:30px;height:23px;color:currentColor;flex:none}
@media(prefers-reduced-motion:reduce){.sc-reflex-inner{transition:none}}
.sc-kernel-settings{position:absolute;right:clamp(14px,2cqw,32px);top:clamp(14px,3cqh,36px);z-index:6}
@container (max-width:700px){.sc-group .nm{font-size:22px;letter-spacing:.08em}.sc-group .g-sub{font-size:10px}.sc-layout{gap:8px;padding:12px}.sc-kernel-settings{font-size:10px;padding:7px}.sc-holo-tip{letter-spacing:0;white-space:nowrap;font-size:9px}}
.sc-group.solo{justify-content:center}
.sc-group.solo .nm{font-size:clamp(24px,3.2cqh,38px)}

/* 组页：把这一组的区块再列成卡片；不是第五层，只是同一页的分组 */
.sc-group-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px;margin-top:14px}
.sc-subblock{position:relative;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:4px;
  min-height:clamp(64px,8cqh,92px);padding:10px clamp(12px,1.2cqw,18px);cursor:pointer;text-align:left;border:0;color:#eaf9ff;
  background:linear-gradient(180deg, rgba(28,66,110,.34), rgba(7,20,38,.40));
  clip-path:polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px);
  box-shadow:inset 0 0 0 1px rgba(147,225,255,.38), inset 0 0 18px rgba(125,211,252,.12);
  transition:background .16s ease, box-shadow .18s ease, transform .16s ease}
.sc-subblock:hover{background:linear-gradient(180deg, rgba(58,120,178,.5), rgba(9,26,48,.56));
  box-shadow:inset 0 0 0 1px rgba(226,248,255,.9), inset 0 0 26px rgba(147,225,255,.3), 0 0 20px rgba(56,189,248,.45)}
.sc-subblock .nm{font-size:clamp(16px,2cqh,22px);font-weight:900;letter-spacing:.1em}
.sc-subblock .en{font-size:9px;letter-spacing:.28em;color:#5f8fbb}
.sc-subblock .ct{position:absolute;right:10px;bottom:8px;font-size:10px;color:#a9e2ff}
.sc-group-note{margin-top:8px;font-size:11px;color:#8fb6da;letter-spacing:.06em}
.sc-picture-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:12px}
.sc-picture-preview{display:block;width:100%;height:180px;object-fit:contain;background:rgba(3,10,22,.4);border-radius:8px}
.sc-picture-grid>.sc-sect{min-width:0;overflow-wrap:anywhere}
.sc-picture-page input[type=file]{max-width:100%;color:#cfe6ff}
.sc-picture-page input[type=file]::file-selector-button{border:1px solid rgba(125,211,252,.45);border-radius:6px;padding:6px 10px;background:#10253d;color:#bfe9ff;cursor:pointer}

/* 内层整体：进入后�?/ 逢�出前�?*/
.sc-tiltwrap{position:absolute;inset:0;perspective:1600px;perspective-origin:50% 45%}
.sc-tilt{position:absolute;inset:0;transform-origin:50% 45%;transform:rotateX(16deg);
  animation:sc-lean-in .62s cubic-bezier(.2,.9,.2,1) both}
@keyframes sc-lean-in{
  0%{opacity:0;transform:rotateX(0deg) scale(.965)}
  100%{opacity:1;transform:rotateX(16deg) scale(1)}}
.sc-tilt.out{animation:sc-lean-out .44s cubic-bezier(.4,0,.6,1) both}
@keyframes sc-lean-out{
  0%{opacity:1;transform:rotateX(16deg) scale(1)}
  100%{opacity:0;transform:rotateX(0deg) scale(.965)}}

/* 外层回来：淡�?+ 轻微前��落�?*/
.sc-kernel-in{animation:sc-kernel-in .5s cubic-bezier(.2,.9,.2,1) both}
@keyframes sc-kernel-in{
  0%{opacity:0;transform:rotateX(10deg) scale(.97)}
  100%{opacity:1;transform:rotateX(0deg) scale(1)}}

/* 适配器页：左侧可展开扩展�?+ 星环 */
.sc-adapters{position:absolute;inset:0;display:flex;align-items:stretch}
.sc-rail{position:relative;flex:0 0 auto;width:46px;overflow:hidden;z-index:6;
  transition:width .26s cubic-bezier(.2,.9,.2,1);
  background:linear-gradient(180deg, rgba(10,26,46,.94), rgba(4,10,20,.92));
  border-right:1px solid rgba(56,189,248,.18)}
.sc-rail.open{width:302px}.sc-rail.open .sc-rail-tab{display:none}
.sc-rail-tab{border:0;background:transparent;position:absolute;left:0;top:0;bottom:0;width:46px;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:10px;cursor:pointer;color:#8fd7ff;
  font-size:11px;letter-spacing:.34em;writing-mode:vertical-rl;text-orientation:mixed;
  border-right:1px solid rgba(56,189,248,.12)}
.sc-rail-tab:hover{color:#e0f7ff;background:rgba(56,189,248,.08)}
.sc-rail-tab .n{writing-mode:horizontal-tb;font-size:10px;letter-spacing:.1em;color:#67e8f9;
  border:1px solid rgba(103,232,249,.5);border-radius:999px;padding:0 6px}
.sc-rail-body{width:302px;height:100%;display:flex;flex-direction:column;padding:12px 12px 10px;gap:8px}
.sc-rail-hd{display:flex;align-items:center;gap:8px;padding-bottom:8px;border-bottom:1px solid rgba(56,189,248,.16)}
.sc-rail-hd .t{font-size:12px;font-weight:800;letter-spacing:.22em;color:#eaf9ff}
.sc-zip-trigger{margin-left:auto}
.sc-zip-dialog{box-sizing:border-box;width:min(390px,92vw);max-height:85vh;overflow:auto;overflow-wrap:anywhere;padding:20px;color:#d5ecff;background:#0c1a2c;border:1px solid #365978;border-radius:12px;font:inherit}
.sc-zip-dialog::backdrop{background:rgba(2,8,18,.68)}
.sc-zip-dialog h2{font-size:18px;margin:0}.sc-zip-name{color:#91c9ee}.sc-zip-dialog p:empty{display:none}
.sc-paper-anchor .sc-version-trigger{position:absolute;left:calc(var(--sc-launch-left) + var(--sc-launch-width) + 12px);bottom:var(--sc-launch-bottom);pointer-events:auto;color:#d5ecff;background:#102037;border:1px solid #5889aa;white-space:nowrap}
.sc-paper-anchor:has(.sc-paper-host) .sc-version-trigger{display:none}
.sc-version-trigger:focus-visible{outline:2px solid #7dd3fc;outline-offset:2px}
.sc-version-notice{pointer-events:auto;width:min(560px,92vw);padding:clamp(18px,3vw,28px)}
.sc-version-notice h2{line-height:1.55;text-wrap:balance;color:#eaf7ff;padding-bottom:14px;border-bottom:1px solid #365978}
.sc-version-notice p{margin:14px 0;line-height:1.8;font-size:15px}.sc-version-notice footer{display:flex;justify-content:flex-end}
.sc-resource-entry{margin:10px 0 14px}.sc-resource-dialog{width:min(680px,92vw)}
.sc-resource-header,.sc-resource-actions{display:flex;align-items:center;gap:8px}.sc-resource-header{justify-content:space-between}
.sc-model-resources{min-width:0}.sc-model-resources .sc-resource-note{margin:12px 0 16px;line-height:1.65}
.sc-model-resources .sc-resource-links{padding:0;margin:0;list-style:none}.sc-resource-links li{display:flex;align-items:center;justify-content:space-between;gap:10px 16px;flex-wrap:wrap;padding:12px 0;border-top:1px solid rgba(125,170,200,.3)}
.sc-resource-info{flex:1 1 13rem;min-width:0}.sc-resource-address{display:block;user-select:text;overflow-wrap:anywhere;font-size:.86em;line-height:1.5;opacity:.85}
.sc-resource-actions{flex-wrap:wrap;margin-inline-start:auto}.sc-resource-actions .sc-btn{display:inline-flex;align-items:center;text-decoration:none;white-space:nowrap}.sc-resource-status{min-height:1.5em;font-size:.9em}
.sc-zip-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
.sc-rail-hd .x{border:0;background:transparent;cursor:pointer;color:#7dd3fc;font-size:12px;padding:2px 6px;border-radius:6px}
.sc-rail-hd .x:hover{background:rgba(56,189,248,.16)}
.sc-import{display:flex;align-items:center;justify-content:center;gap:8px;height:34px;border-radius:8px;
  cursor:pointer;font-size:12px;font-weight:700;letter-spacing:.1em;color:#04202c;
  background:linear-gradient(90deg,#7dd3fc,#38bdf8);border:0}
.sc-import:hover{filter:brightness(1.12)}
.sc-rail-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px;padding-right:2px}
.sc-item{display:flex;align-items:center;gap:8px;padding:8px 9px;border-radius:8px;
  border:1px solid rgba(56,189,248,.20);background:rgba(8,22,40,.72)}
.sc-item.off{opacity:.55}
.sc-item .nm{font-size:11.5px;font-weight:700;color:#eaf9ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sc-item .mt{font-size:9px;color:#6fa8cf;letter-spacing:.06em}
.sc-item .col{min-width:0;flex:1}
.sc-item .badge{font-size:8.5px;padding:1px 5px;border-radius:999px;border:1px solid rgba(103,232,249,.45);color:#9fe7ff}
.sc-item .act{flex:none;font-size:10px;padding:4px 8px;border-radius:6px;cursor:pointer;
  border:1px solid rgba(125,211,252,.45);background:transparent;color:#bfe9ff;letter-spacing:.06em}
.sc-item .act:hover{background:rgba(56,189,248,.18);border-color:#9fe7ff}
.sc-item .act.warn{border-color:rgba(248,113,113,.5);color:#fecaca}
.sc-rail-tip{font-size:9.5px;line-height:1.6;color:#4f7ea8;letter-spacing:.04em}
.sc-toast{font-size:10px;color:#7dd3fc;min-height:14px}

/* 全息面向前倾，面的最下面约 15px 落在舞台外被裁掉：这一行要留在裁切线以上（配合 .sc-power 46px、.sc-power-hint 30px，三样互不相压） */
.sc-holo-tip{position:absolute;bottom:16px;left:50%;transform:translateX(-50%);font-size:10px;
  letter-spacing:.26em;color:#5a86ad;z-index:5}
.sc-power{position:absolute;left:50%;bottom:46px;transform:translateX(-50%);width:236px;z-index:7}
.sc-power-btn{position:relative;width:236px;height:56px;padding:0 28px;border:0;cursor:pointer;
  color:#e8fbff;background:linear-gradient(110deg,rgba(8,47,73,.82),rgba(14,116,144,.58) 48%,rgba(8,47,73,.86));
  clip-path:polygon(13% 0,87% 0,100% 50%,87% 100%,13% 100%,0 50%);
  box-shadow:0 0 0 1px rgba(125,211,252,.55) inset,0 0 24px rgba(34,211,238,.28);
  transition:filter .18s ease,transform .18s ease,box-shadow .18s ease;
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px}
.sc-power-btn::after{content:'';position:absolute;inset:5px 8px;border:1px solid rgba(125,211,252,.28);
  clip-path:polygon(12% 0,88% 0,100% 50%,88% 100%,12% 100%,0 50%);pointer-events:none}
.sc-power-btn:hover:not(:disabled){filter:brightness(1.18);transform:translateY(-2px);
  box-shadow:0 0 0 1px rgba(165,243,252,.8) inset,0 0 34px rgba(34,211,238,.5)}
.sc-power-btn:active:not(:disabled){transform:translateY(0) scale(.985)}
.sc-power-btn:disabled{opacity:.55;cursor:wait;filter:saturate(.5)}
.sc-power-btn .k{font-size:8.5px;letter-spacing:.34em;color:#7dd3fc;opacity:.9}
.sc-power-btn .v{font-size:14px;font-weight:800;letter-spacing:.18em;color:#f2fdff;
  text-shadow:0 0 14px rgba(34,211,238,.8)}
.sc-power-btn .s{font-size:9px;letter-spacing:.1em;color:#9bd8f2;opacity:.9}
.sc-power-gear{position:absolute;left:calc(100% + 10px);bottom:11px;width:32px;height:32px;border:1px solid rgba(125,211,252,.5);background:rgba(4,20,34,.72);
  color:#9de7ff;cursor:pointer;font-size:15px;line-height:1;
  clip-path:polygon(30% 0,70% 0,100% 30%,100% 70%,70% 100%,30% 100%,0 70%,0 30%);
  transition:transform .2s ease,background .2s ease,box-shadow .2s ease}
.sc-power-gear:hover{transform:rotate(28deg);background:rgba(14,116,144,.5);box-shadow:0 0 18px rgba(34,211,238,.5)}
.sc-power-hint{position:absolute;left:50%;bottom:30px;transform:translateX(-50%);font-size:9.5px;color:#5f8fbb;letter-spacing:.08em;white-space:nowrap}
.sc-power-refresh{position:absolute;left:clamp(14px,2cqw,32px);top:clamp(14px,3cqh,36px);z-index:9;background:none;border:1px solid rgba(56,189,248,.3);
  border-radius:6px;color:#7dd3fc;font-size:9.5px;padding:3px 7px;cursor:pointer}
.sc-power-refresh:hover{background:rgba(56,189,248,.12)}
.sc-power-refresh:disabled{opacity:.4;cursor:not-allowed}
.sc-power-toast{position:absolute;left:50%;bottom:116px;transform:translateX(-50%);z-index:10;max-width:min(620px,82cqw);pointer-events:none;
  display:flex;align-items:center;gap:10px;padding:7px 11px;border-radius:8px;border:1px solid rgba(248,113,113,.42);
  background:rgba(48,12,18,.92);color:#fecaca;font-size:10px;line-height:1.5;box-shadow:0 8px 30px rgba(0,0,0,.35)}
.sc-power-toast.ok{border-color:rgba(34,211,238,.4);background:rgba(8,40,58,.92);color:#cffafe}
.sc-power-error{position:absolute;left:50%;bottom:76px;transform:translateX(-50%);z-index:9;max-width:min(620px,82cqw);pointer-events:none;
  color:#fca5a5;font-size:9.5px;line-height:1.5;text-align:center;text-shadow:0 1px 5px #000}
.sc-power-toast .sc-btn{height:24px;padding:0 8px;font-size:9px;white-space:nowrap;pointer-events:auto}
.sc-power-dialog{width:min(600px,92cqw);min-width:0;box-sizing:border-box;max-height:86cqh;overflow:hidden;padding:18px 20px;border:1px solid rgba(125,211,252,.5);
  border-radius:2px 18px 2px 18px;background:linear-gradient(160deg,rgba(5,18,32,.97),rgba(2,9,18,.98));
  box-shadow:0 0 44px rgba(34,211,238,.18),0 0 0 1px rgba(125,211,252,.12) inset;display:flex;flex-direction:column;align-items:stretch}
.sc-power-scroll{min-height:0;overflow:auto;padding-right:4px;scrollbar-color:#527690 transparent}.sc-power-dialog>p{margin:5px 0 12px}.sc-power-scroll h4{margin:12px 0 6px}.sc-power-scroll>p{margin:4px 0 8px}.sc-power-dialog .sc-power-actions{flex:none}
.sc-power-parts,.sc-power-part ul{list-style:none;padding:0;margin:6px 0 14px;display:grid;gap:6px}
.sc-power-part{padding:8px 10px;background:rgba(14,36,56,.72);border-left:2px solid #638099;overflow-wrap:anywhere}
.sc-power-part>div{display:flex;justify-content:space-between;gap:12px;color:#cde6f6}.sc-power-part small{display:block;color:#a5bfd4;margin-top:3px}
.sc-power-spinner{display:inline-block;box-sizing:border-box;width:.85em;height:.85em;margin-inline-end:.45em;border:2px solid #416077;border-top-color:#87ddff;border-radius:50%;vertical-align:-.04em;animation:sc-spin .85s linear infinite}
@media(prefers-reduced-motion:reduce){.sc-power-spinner{animation:none}}
.sc-power-part details{margin-top:4px;color:#a5bfd4;font-size:.85em}.sc-power-part summary{cursor:pointer}
.sc-power-part[data-state=running],.sc-power-part[data-state=ready],.sc-power-part[data-state=loaded]{border-color:#6ee7ce}
.sc-power-part[data-state=blocked],.sc-power-part[data-state=unavailable],.sc-power-part[data-state=failed]{border-color:#f6ba70}
.sc-power-part ul{margin:6px 0 0}.sc-power-dialog h3{margin:0 0 4px;font-size:15px;letter-spacing:.16em;color:#eaf9ff}
.sc-power-dialog .sub{font-size:10.5px;line-height:1.7;color:#6f98b8;margin-bottom:12px}
.sc-power-card{margin-top:2px;padding:14px 16px 12px;border:1px solid rgba(56,189,248,.2);background:rgba(6,18,34,.55)}
.sc-power-sec{padding:0 0 12px;margin:0;border:0;border-bottom:1px solid rgba(56,189,248,.16);background:transparent}
.sc-power-sec + .sc-power-sec{padding-top:12px}
.sc-power-sec .hd{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}
.sc-power-sec .hd b{font-size:12px;color:#d6efff;letter-spacing:.08em}
.sc-power-sec label{display:flex;align-items:center;gap:8px;font-size:11px;color:#9bc6e4;cursor:pointer}
.sc-power-sec input[type=checkbox],.sc-power-sec input[type=radio]{accent-color:#22d3ee;cursor:pointer}
.sc-power-sec .opts{display:flex;gap:16px;flex-wrap:wrap;margin-top:9px}
.sc-power-sec .opts label{font-size:10.5px;color:#7fa9c9}
.sc-power-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:4px;padding-top:12px;border-top:1px solid rgba(56,189,248,.16)}
.sc-power-actions .sc-btn{white-space:nowrap}
.sc-power-msg{margin-top:10px;padding:8px 10px;border:1px solid rgba(248,113,113,.45);color:#fecaca;
  background:rgba(60,8,16,.45);font-size:10.5px;line-height:1.6}
.sc-power-msg.ok{border-color:rgba(34,211,238,.45);color:#a5f3fc;background:rgba(8,47,73,.45)}

/* 区块�?*/
.sc-page{position:absolute;inset:0;overflow:auto;padding:22px 28px 28px;z-index:4}
.sc-page .top{display:flex;align-items:baseline;gap:12px;margin-bottom:6px}
.sc-page h2{margin:0;font-size:22px;letter-spacing:.16em;color:#f2faff}
.sc-page .en{font-size:10px;letter-spacing:.34em;color:#5f8fbb}
.sc-page .note{margin-top:6px;font-size:11px;color:#8fb6da;letter-spacing:.06em}
.sc-sect{margin-top:18px}
.sc-sect h3{margin:0 0 8px;font-size:10px;letter-spacing:.28em;color:#5f8fbb;font-weight:600}
.sc-caps{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:8px}
.sc-cap{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:9px;
  border:1px solid rgba(56,189,248,.12);background:rgba(6,16,32,.5);font-size:11px;line-height:1.6;color:#a9cbe8}
.sc-cap .d{width:7px;height:7px;border-radius:50%;margin-top:5px;flex:none;background:#22c55e;box-shadow:0 0 8px #22c55e}
.sc-cap.partial .d{background:#eab308;box-shadow:0 0 8px #eab308}
.sc-cap.missing .d{background:#64748b;box-shadow:none}
.sc-cap .ev{display:block;font-size:9px;color:#5f8fbb;margin-top:2px}
.sc-set{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:10px}
.sc-item{padding:12px 14px;border-radius:11px;border:1px solid rgba(56,189,248,.18);
  background:linear-gradient(168deg, rgba(14,34,60,.75), rgba(4,10,20,.8))}
.sc-item .k{font-size:11.5px;color:#eaf7ff;letter-spacing:.08em}
.sc-item .v{margin-top:6px;font-size:19px;color:#7dd3fc;letter-spacing:.06em}
.sc-item .v small{font-size:10px;color:#5f8fbb;margin-left:6px;letter-spacing:.06em}
.sc-item .c{margin-top:6px;font-size:10px;line-height:1.6;color:#7f9fbd}
.sc-item .o{margin-top:6px;display:flex;gap:6px;flex-wrap:wrap}
.sc-item .o span{font-size:9.5px;padding:1px 7px;border-radius:999px;border:1px solid rgba(56,189,248,.28);color:#8fb6da}
.sc-item .o span.cur{border-color:rgba(103,232,249,.8);color:#e0f2fe;background:rgba(56,189,248,.16)}
.sc-empty{font-size:11px;color:#5f8fbb}
.sc-backlink{margin-top:22px;padding:7px 14px;border-radius:8px;border:1px solid rgba(56,189,248,.35);
  background:transparent;color:#9fd8ff;font-size:11.5px;cursor:pointer;letter-spacing:.1em}
.sc-backlink:hover{background:rgba(56,189,248,.12)}

.sc-brain-session{margin:8px 0;padding:10px 14px;border:1px solid rgba(94,178,225,.3);border-radius:9px;background:rgba(12,31,52,.54);color:#c3def0;overflow-wrap:anywhere}
.sc-brain-session[open],.sc-brain-session:focus-within{border-color:rgba(103,232,249,.68)}
.sc-brain-session summary{cursor:pointer;line-height:1.6}.sc-brain-session summary strong{color:#e5f6ff}.sc-brain-session summary span{margin-inline-start:12px;color:#83dafa;font-size:.86em}.sc-brain-session summary small{display:block;margin-inline-start:1.3em;color:#adc9da}
.sc-brain-session h4{margin:12px 0 4px;color:#b9eafe}.sc-brain-session ul{margin:4px 0 8px;padding-inline-start:1.5em}
/* 记忆页：使用说明 / 读取方式 / 双 tab */
.sc-mem-actions{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0 4px}
.sc-btn{height:34px;padding:0 14px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;letter-spacing:.08em;
  display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;text-decoration:none;
  color:#04202c;border:0;background:linear-gradient(90deg,#7dd3fc,#38bdf8)}
.sc-btn:hover{filter:brightness(1.1)}
.sc-btn.ghost{color:#bfe9ff;background:transparent;border:1px solid rgba(56,189,248,.38)}
.sc-btn.ghost:hover{background:rgba(56,189,248,.12)}
.sc-btn:disabled{opacity:.45;cursor:not-allowed;filter:none}
.sc-mem-tabs{display:flex;gap:8px;margin-top:16px;border-bottom:1px solid rgba(56,189,248,.18)}
.sc-mem-tab{padding:8px 14px;background:transparent;border:0;color:#7fa9c9;font-size:13px;font-weight:800;
  letter-spacing:.1em;cursor:pointer;border-bottom:2px solid transparent}
.sc-mem-tab.on{color:#eaf9ff;border-bottom-color:#22d3ee}
.sc-mem-subtabs{display:flex;gap:8px;margin-top:12px}
.sc-mem-sub{padding:5px 11px;border-radius:999px;border:1px solid rgba(56,189,248,.25);background:transparent;
  color:#8fb6da;font-size:11px;cursor:pointer}
.sc-mem-sub.on{color:#04202c;background:#7dd3fc;border-color:#7dd3fc;font-weight:700}
.sc-mem-card{margin-top:12px;padding:12px 14px;border-radius:12px;border:1px solid rgba(56,189,248,.22);
  background:linear-gradient(180deg,rgba(12,30,54,.72),rgba(5,14,28,.72))}
.sc-mem-card h4{margin:0 0 8px;font-size:12px;letter-spacing:.14em;color:#bfe9ff}
.sc-mem-card .hint{font-size:10.5px;color:#6f98b8;line-height:1.6}
.sc-mem-status{display:flex;gap:18px;flex-wrap:wrap;margin:8px 0}
.sc-mem-status b{display:block;font-size:18px;color:#eaf9ff;letter-spacing:.04em}
.sc-mem-status span{font-size:10px;color:#6f98b8;letter-spacing:.08em}
.sc-mem-list{display:flex;flex-direction:column;gap:7px;margin-top:8px;max-height:360px;overflow:auto;padding-right:2px}
.sc-mem-item{padding:9px 11px;border-radius:9px;border:1px solid rgba(56,189,248,.16);background:rgba(6,18,34,.66)}
.sc-mem-item .txt{font-size:12px;line-height:1.55;color:#d6efff;white-space:pre-wrap;word-break:break-word}
.sc-mem-item .meta{display:flex;gap:10px;flex-wrap:wrap;margin-top:5px;font-size:9.5px;color:#5f8fbb;letter-spacing:.06em}
.sc-mem-item .meta .imp{color:#7dd3fc}
.sc-src{display:inline-flex;align-items:center;gap:4px;font-size:9px;line-height:1.5;letter-spacing:.06em;
  padding:1px 6px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}
.sc-src i{font-style:normal;font-weight:800;font-size:8.5px;min-width:9px;text-align:center;opacity:.95}
.sc-space-tip .sc-src{margin-top:2px}
.sc-mem-empty{padding:18px;border-radius:10px;border:1px dashed rgba(56,189,248,.25);
  color:#6f98b8;font-size:11.5px;text-align:center;margin-top:8px}
.sc-mem-warn{padding:9px 11px;border-radius:9px;border:1px solid rgba(234,179,8,.35);
  background:rgba(66,44,8,.35);color:#fde68a;font-size:10.5px;line-height:1.6;margin-top:8px}
.sc-node-lanes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:12px}.sc-node-lane{min-width:0}.sc-node-row{padding:12px 0;border-top:1px solid rgba(90,169,207,.25);overflow-wrap:anywhere}.sc-node-row p{white-space:pre-wrap}.sc-node-tag{color:#a7d5ea}.sc-node-row button{margin-top:8px}@media(max-width:620px){.sc-node-lanes{grid-template-columns:1fr}}
.sc-state-periods{grid-template-columns:repeat(2,minmax(0,1fr))}.sc-state-periods>section{min-width:0}.sc-state-categories{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,185px),1fr));gap:8px}
.sc-mem-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;margin-top:8px}
.sc-mem-slot{padding:10px;border-radius:9px;border:1px solid rgba(56,189,248,.18);background:rgba(6,18,34,.62)}
.sc-mem-slot .t{font-size:11.5px;font-weight:700;color:#d6efff}
.sc-mem-slot .s{font-size:9.5px;color:#6f98b8;margin-top:3px}
.sc-mem-provider{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.sc-mem-field{display:flex;flex-direction:column;gap:4px;margin-top:8px}
.sc-mem-field label{font-size:10px;color:#6f98b8;letter-spacing:.08em}
.sc-mem-field input{height:30px;border-radius:7px;border:1px solid rgba(56,189,248,.22);
  background:rgba(3,12,24,.72);color:#cfe6ff;font-size:11.5px;padding:0 9px;outline:none}
.sc-mem-field input:disabled{opacity:.45}
.sc-modal-mask{position:fixed;inset:0;z-index:50;background:rgba(2,7,14,.72);display:flex;align-items:center;justify-content:center}
.sc-modal{width:min(460px,90cqw);border-radius:16px;border:1px solid rgba(125,211,252,.45);
  background:linear-gradient(180deg,rgba(14,34,60,.98),rgba(5,14,28,.98));
  box-shadow:0 20px 60px rgba(0,0,0,.55),inset 0 0 0 1px rgba(210,246,255,.08);padding:18px 20px}
.sc-modal h3{margin:0 0 6px;font-size:15px;letter-spacing:.14em;color:#eaf9ff}
.sc-modal .sub{font-size:10.5px;color:#6f98b8;line-height:1.6}
.sc-modal .opt{display:flex;gap:9px;align-items:flex-start;margin-top:10px;padding:9px 10px;border-radius:9px;
  border:1px solid rgba(56,189,248,.2);background:rgba(6,18,34,.6);cursor:pointer}
.sc-modal .opt.on{border-color:#22d3ee;background:rgba(14,116,144,.22)}
.sc-modal .opt .k{font-size:12px;font-weight:700;color:#d6efff}
.sc-modal .opt .d{font-size:10px;color:#6f98b8;line-height:1.5;margin-top:2px}
.sc-modal .actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}

/* 记忆页 v0.26：数据源 / 状态 / 动作 / 作业 / 索引 / 设置 */
.sc-mem-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px}
.sc-mem-toolbar .sc-spacer{flex:1}
.sc-mem-count{font-size:10.5px;letter-spacing:.08em;color:#8fb6da}
.sc-mem-source{display:inline-flex;align-items:center;gap:5px;font-size:9.5px;letter-spacing:.08em;color:#7dd3fc;
  border:1px solid rgba(56,189,248,.28);border-radius:999px;padding:2px 8px;white-space:nowrap}
.sc-mem-source i{width:6px;height:6px;border-radius:50%;background:#22d3ee;box-shadow:0 0 8px #22d3ee}
.sc-mem-source.ok{color:#86efac;border-color:rgba(34,197,94,.4)}
.sc-mem-source.ok i{background:#22c55e;box-shadow:0 0 8px #22c55e}
.sc-mem-source.warn{color:#fde68a;border-color:rgba(234,179,8,.45)}
.sc-mem-source.warn i{background:#eab308;box-shadow:none}
.sc-mem-source.off{color:#9aa9bb;border-color:rgba(148,163,184,.35)}
.sc-mem-source.off i{background:#64748b;box-shadow:none}
.sc-mem-banner{margin-top:10px;padding:8px 11px;border-radius:9px;font-size:10.5px;line-height:1.6;
  border:1px solid rgba(56,189,248,.25);background:rgba(8,30,54,.55);color:#bfe9ff}
.sc-mem-banner.warn{border-color:rgba(234,179,8,.4);background:rgba(66,44,8,.32);color:#fde68a}
.sc-mem-note{margin-top:10px;font-size:10px;line-height:1.7;color:#5f8fbb;letter-spacing:.04em}
.sc-mem-card-hd{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}
.sc-mem-card-hd h4{margin:0}
.sc-mem-card-hd .sc-spacer{flex:1}
.sc-mem-state{margin-top:10px;padding:12px 14px;border-radius:10px;border:1px solid rgba(56,189,248,.25);
  background:rgba(6,18,34,.7);color:#bfe9ff;font-size:11px;line-height:1.7}
.sc-mem-state.loading{display:flex;align-items:center;gap:9px;color:#8fb6da}
.sc-mem-state.err{border-color:rgba(248,113,113,.42);background:rgba(48,10,16,.42)}
.sc-mem-state.unknown{border-color:rgba(234,179,8,.42);background:rgba(56,40,8,.36)}
.sc-mem-state.off{border-color:rgba(148,163,184,.35);background:rgba(20,28,40,.5);color:#a7b6c9}
.sc-mem-state.compact{padding:8px 11px;margin-top:6px}
.sc-mem-state .ttl{font-size:11.5px;font-weight:800;letter-spacing:.1em;color:#fca5a5;margin-bottom:3px}
.sc-mem-state.unknown .ttl{color:#fde68a}
.sc-mem-state.off .ttl{color:#cbd5e1}
.sc-mem-state .msg{color:#e2e8f0}
.sc-mem-state .meta{display:flex;gap:10px;flex-wrap:wrap;margin-top:5px;font-size:9.5px;color:#8fb6da}
.sc-mem-state code{font-family:ui-monospace,"Cascadia Code",monospace;font-size:9.5px;color:#7dd3fc;
  background:rgba(2,10,20,.6);border-radius:4px;padding:1px 5px}
.sc-mem-state .sc-btn{margin-top:8px}
.sc-reflex-mods{margin-top:14px}
.sc-reflex-mod-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sc-reflex-mod-head select,.sc-reflex-mod-file{max-width:100%;padding:7px 9px;border:1px solid rgba(56,189,248,.3);border-radius:8px;background:#071426;color:#cfe6ff}
.sc-reflex-mod-columns{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px}
.sc-reflex-mod-column{min-width:0;border:1px solid rgba(56,189,248,.2);border-radius:10px;padding:10px;background:rgba(5,14,27,.72)}
.sc-reflex-mod-column h4{margin:0 0 8px;color:#cfe6ff}
.sc-reflex-mod-row{padding:9px;border:1px solid rgba(56,189,248,.22);border-radius:8px;margin:6px 0;background:rgba(10,25,45,.72);overflow-wrap:anywhere}
.sc-reflex-mod-row.green{border-color:rgba(74,222,128,.45)}.sc-reflex-mod-row.yellow{border-color:rgba(250,204,21,.5)}.sc-reflex-mod-row.red{border-color:rgba(248,113,113,.55)}
.sc-reflex-mod-row button{margin:4px 4px 0 0}
.sc-reflex-mod-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px}
.sc-reflex-mod-note{color:#8fb6da;font-size:10px;line-height:1.6;overflow-wrap:anywhere}
.sc-reflex-mod-issue{padding:8px 10px;margin-top:6px;border-radius:8px;border:1px solid rgba(250,204,21,.35);background:rgba(54,39,7,.27)}
.sc-reflex-mod-issue.red{border-color:rgba(248,113,113,.5);background:rgba(48,10,16,.34)}
.sc-reflex-mod-confirm{padding:10px;border:1px solid rgba(125,211,252,.42);border-radius:9px;margin-top:8px;background:rgba(5,16,31,.9)}
.sc-spin{width:12px;height:12px;border-radius:50%;border:2px solid rgba(125,211,252,.25);border-top-color:#22d3ee;
  display:inline-block;flex:none;animation:sc-spin .8s linear infinite}
.sc-mem-job{margin-top:10px;padding:9px 11px;border-radius:9px;border:1px solid rgba(56,189,248,.3);
  background:rgba(8,30,54,.6);font-size:10.5px;color:#bfe9ff}
.sc-mem-job .hd{display:flex;align-items:center;gap:10px;justify-content:space-between}
.sc-mem-job .hd b{font-size:11px;letter-spacing:.08em;color:#e0f2fe}
.sc-mem-job .bar{margin-top:7px;height:5px;border-radius:999px;background:rgba(2,12,24,.8);overflow:hidden}
.sc-mem-job .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#22d3ee,#7dd3fc);transition:width .3s ease}
.sc-mem-job .ft{margin-top:6px;font-size:9px;color:#5f8fbb;word-break:break-all}
.sc-mem-job.done{border-color:rgba(34,197,94,.45);color:#bbf7d0}
.sc-mem-job .sc-mem-state{margin-top:0;border:0;background:transparent;padding:0}
@keyframes sc-job-slide{from{margin-left:0}to{margin-left:62%}}
.sc-mem-row{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap;
  padding:9px 0;border-top:1px solid rgba(56,189,248,.1)}
.sc-mem-row .k{font-size:11.5px;font-weight:700;color:#d6efff;letter-spacing:.06em}
.sc-mem-row .hint{margin-top:2px}
.sc-mem-card .sc-current-model{font-size:16px;letter-spacing:.02em;color:#d6efff;line-height:1.5}
.sc-mem-row .sc-mem-actions{margin:0}
.sc-mem-inline{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}
.sc-mem-input{height:30px;min-width:180px;border-radius:7px;border:1px solid rgba(56,189,248,.22);
  background:rgba(3,12,24,.72);color:#cfe6ff;font-size:11.5px;padding:0 9px;outline:none}
.sc-mem-input:focus{border-color:rgba(103,232,249,.75)}
.sc-mem-input:disabled{opacity:.45}
.sc-lexicon-card{overflow-wrap:anywhere}
.sc-lexicon-card .sc-mem-input{width:100%;min-width:0;box-sizing:border-box}
.sc-mem-index{margin-top:8px;border:1px solid rgba(56,189,248,.16);border-radius:9px;overflow:hidden}
.sc-mem-index .tr,.sc-mem-index .hd{display:grid;grid-template-columns:minmax(150px,1fr) 70px 70px 58px 78px;
  gap:8px;align-items:center;padding:7px 10px;font-size:10.5px}
.sc-mem-index .hd{color:#5f8fbb;font-size:9px;letter-spacing:.12em;background:rgba(4,14,26,.7)}
.sc-mem-index .tr{border-top:1px solid rgba(56,189,248,.1);color:#a9c8e6}
.sc-mem-index .tr .nm{color:#d6efff;font-size:11px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.sc-mem-index .tr .nm .sc-model-primary{display:block;font-family:inherit;font-size:10.5px;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-mem-index .tr .nm .sc-model-kind{display:block;font-family:inherit;font-size:9px;line-height:1.35;color:#8fb8d8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-mem-index .tr .nm .sc-model-raw{display:block;font-family:inherit;font-size:8.5px;line-height:1.3;color:#5f8fbb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-mem-index .tr .nm i{font-style:normal;margin-left:6px;font-size:8.5px;color:#67e8f9;
  border:1px solid rgba(103,232,249,.5);border-radius:999px;padding:0 5px}
.sc-mem-index .tr .sc-btn{height:24px;padding:0 9px;font-size:9.5px;justify-self:end}
.sc-mem-confirm{margin-top:8px;padding:9px 11px;border-radius:9px;border:1px solid rgba(234,179,8,.45);
  background:rgba(66,44,8,.32);color:#fde68a;font-size:10.5px;line-height:1.6}
.sc-mem-confirm .sc-mem-actions{margin-top:7px}
.sc-mem-slot-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px}
.sc-mem-slot.occupied{border-color:rgba(103,232,249,.4)}
.sc-mem-pill{font-size:9px;letter-spacing:.08em;border-radius:999px;padding:1px 7px;
  border:1px solid rgba(103,232,249,.4);color:#9fe7ff}
.sc-mem-pill.ok{border-color:rgba(34,197,94,.5);color:#86efac}
.sc-mem-pill.warn{border-color:rgba(234,179,8,.5);color:#fde68a}
.sc-mem-pill.off{border-color:rgba(148,163,184,.4);color:#9aa9bb}
.sc-mem-inline-ok{margin-top:7px;font-size:10px;color:#86efac}
.sc-memory-task-dock{position:absolute;right:18px;bottom:38px;width:340px;max-width:calc(100% - 36px);z-index:70;padding:12px;border:1px solid rgba(103,232,249,.5);border-radius:12px;background:rgba(5,17,34,.97);box-shadow:0 8px 28px rgba(0,0,0,.5);color:#cfe6ff;font-size:11px;max-height:50%;overflow:auto}
.sc-memory-task-dock .sc-mem-card-hd{gap:6px}.sc-memory-task-dock .sc-mem-card-hd>b{flex:1}.sc-memory-task-dock .sc-btn{height:26px;font-size:10px;padding:0 8px}.sc-memory-task-dock .sc-mem-job{margin-top:0}.sc-memory-task-dock .hint{color:#8fb8d8}
/* 画框固定后右下角只有这一块空地：面板最高到内核页“表达”卡片下沿以下，任务多了在面板里滚动，不盖住卡片 */
.sc-background-docks{position:absolute;right:18px;bottom:38px;width:340px;max-width:calc(100% - 36px);max-height:262px;overflow:auto;z-index:70;display:flex;flex-direction:column;gap:8px}.sc-background-docks>.sc-memory-task-dock{position:relative;right:auto;bottom:auto;width:100%;max-width:none;max-height:none;box-sizing:border-box;flex-shrink:0}
.sc-background-docks>div>.sc-memory-task-dock{position:relative;right:auto;bottom:auto;width:100%;max-width:none;max-height:none;box-sizing:border-box;flex-shrink:0}
.sc-background-toggle{position:sticky;top:0;z-index:1;flex-shrink:0;background:#0a1c33!important;height:30px!important;font-size:11px!important}
.sc-image-page{overflow-wrap:anywhere}.sc-image-page textarea.sc-mem-input{height:auto;min-height:70px;resize:vertical;padding:8px}
.sc-image-page .sc-mem-input{min-width:0;width:100%;box-sizing:border-box}.sc-image-page .sc-voicec-field{min-width:0}
.sc-image-page .sc-current-model{font-size:17px;color:#d6efff}.sc-image-page summary{cursor:pointer;color:#bfe9ff;font-weight:700}
.sc-image-page .sc-image-advanced{margin:12px 0}.sc-image-page .sc-image-settings>summary{margin-bottom:12px}
.sc-image-jobs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:12px}.sc-image-job{min-width:0;overflow-wrap:anywhere}
.sc-image-job .sc-mem-card-hd{flex-wrap:wrap}.sc-image-job .sc-picture-preview{height:220px}.sc-image-job .sc-mem-toolbar{flex-wrap:wrap}
.sc-image-page .sc-mem-confirm .sc-btn{margin-top:8px}.sc-image-page .sc-mem-confirm label{display:block}
.sc-mem-inline-err{margin-top:7px;font-size:10px;color:#fca5a5}
.sc-mem-provider .sc-mem-sub{position:relative}
.sc-mem-provider .sc-mem-sub .dot{display:inline-block;width:5px;height:5px;border-radius:50%;margin-left:5px;
  background:#22c55e;box-shadow:0 0 6px #22c55e;vertical-align:middle}
.sc-mem-setrow{display:grid;grid-template-columns:minmax(220px,1fr) minmax(210px,260px);gap:14px;
  padding:11px 0;border-top:1px solid rgba(56,189,248,.12)}
.sc-mem-setrow.locked{opacity:.78}
.sc-mem-setrow .k{font-size:11.5px;font-weight:700;color:#eaf7ff;letter-spacing:.05em}
.sc-mem-setrow .k .tag{font-style:normal;margin-left:6px;font-size:8.5px;padding:0 5px;border-radius:999px;
  border:1px solid rgba(125,211,252,.35);color:#8fb6da;vertical-align:middle}
.sc-mem-setrow .k .tag.grp{border-color:rgba(167,139,250,.4);color:#c4b5fd}
.sc-mem-setrow .d{margin-top:3px;font-size:10px;line-height:1.6;color:#8fb6da}
.sc-mem-setrow .c{margin-top:3px;font-size:9.5px;line-height:1.6;color:#5f8fbb}
.sc-mem-setrow .w{margin-top:3px;font-size:9.5px;color:#fde68a}
.sc-mem-setrow .r{margin-top:4px;font-size:9.5px;color:#fca5a5}
.sc-mem-setrow .ctl{display:flex;flex-direction:column;gap:7px;align-items:flex-start}
.sc-mem-setrow .ctl .row{display:flex;gap:6px;flex-wrap:wrap}
.sc-mem-seg{display:inline-flex;border:1px solid rgba(56,189,248,.28);border-radius:8px;overflow:hidden}
.sc-mem-seg button{padding:4px 10px;border:0;background:transparent;color:#8fb6da;font-size:10.5px;cursor:pointer}
.sc-mem-seg button.on{background:rgba(56,189,248,.22);color:#eaf9ff;font-weight:700}
.sc-mem-seg button:disabled{cursor:not-allowed;opacity:.5}
.sc-mem-switch{display:inline-flex;align-items:center;gap:7px;height:26px;padding:0 9px;border-radius:999px;
  border:1px solid rgba(56,189,248,.3);background:transparent;color:#8fb6da;font-size:10.5px;cursor:pointer}
.sc-mem-switch i{width:24px;height:13px;border-radius:999px;background:rgba(100,116,139,.5);position:relative;
  transition:background .16s}
.sc-mem-switch i::after{content:'';position:absolute;left:2px;top:2px;width:9px;height:9px;border-radius:50%;
  background:#cbd5e1;transition:transform .16s}
.sc-mem-switch.on{border-color:rgba(103,232,249,.6);color:#e0f2fe}
.sc-mem-switch.on i{background:rgba(34,211,238,.45)}
.sc-mem-switch.on i::after{transform:translateX(11px);background:#e0f2fe}
.sc-mem-switch:disabled{cursor:not-allowed;opacity:.5}
.sc-mem-snapshot{margin-top:14px;padding:10px 12px;border-radius:10px;border:1px dashed rgba(148,163,184,.4);
  background:rgba(10,18,30,.5)}
.sc-mem-snapshot .hd{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.sc-mem-snapshot .hd b{font-size:10.5px;letter-spacing:.1em;color:#cbd5e1}
.sc-mem-snapshot .hd span{font-size:9.5px;color:#64748b}
.sc-mem-snapshot .sc-mem-status{margin-top:8px}
.sc-mem-snapshot .sc-mem-list{max-height:240px}
.sc-mem-unknown{font-size:10.5px;color:#9aa9bb}
.sc-mem-wip{display:inline-block;margin-bottom:8px;padding:2px 8px;border-radius:999px;font-size:9.5px;
  letter-spacing:.16em;border:1px solid rgba(234,179,8,.45);color:#fde68a;background:rgba(66,44,8,.3)}
.sc-guide .sc-mem-card{margin-top:14px}

/* 记忆空间：3D 投影画布（只读） */
.sc-space-wrap{position:relative;margin-top:12px;border-radius:12px;overflow:hidden;
  border:1px solid rgba(56,189,248,.22);
  background:radial-gradient(70% 70% at 50% 45%, rgba(14,42,74,.55), rgba(4,12,24,.85));
  box-shadow:inset 0 0 40px rgba(56,189,248,.08)}
.sc-space-canvas{display:block;width:100%;height:clamp(320px,46cqh,520px);cursor:grab;touch-action:none}
.sc-space-canvas:active{cursor:grabbing}
.sc-space-tip{position:absolute;transform:translate(-50%,-100%);pointer-events:none;max-width:300px;
  padding:6px 8px;border-radius:8px;border:1px solid rgba(103,232,249,.45);
  background:rgba(4,14,28,.96);color:#d6efff;font-size:10px;line-height:1.6;
  box-shadow:0 8px 24px rgba(0,0,0,.45);z-index:3}
.sc-space-tip b{display:block;color:#eaf9ff;font-size:10.5px;margin-bottom:2px}
.sc-space-tip span{color:#7dd3fc;margin-right:6px}
.sc-space-tip div{color:#bfe9ff;margin-top:2px}
.sc-space-legend{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;
  margin-top:6px;font-size:9.5px;color:#5f8fbb;letter-spacing:.04em}
.sc-space-idle{margin-top:10px;padding:18px;border-radius:10px;border:1px dashed rgba(56,189,248,.22);
  color:#6f98b8;font-size:11px;text-align:center}
.sc-space-meta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px;
  font-size:9.5px;color:#8fb6da}
.sc-space-meta span{white-space:nowrap}
.sc-space-plain{display:flex;gap:6px 18px;flex-wrap:wrap;margin-top:8px;padding:8px 10px;border-radius:9px;
  border:1px solid rgba(56,189,248,.14);background:rgba(8,26,48,.42);
  font-size:10px;line-height:1.65;color:#8fb6da}
.sc-space-plain span{white-space:normal}
.sc-space-plain b{color:#bfe9ff;font-weight:700;margin-right:5px}
.sc-space-detail{margin-top:8px;padding:9px 11px;border-radius:9px;border:1px solid rgba(56,189,248,.2);
  background:rgba(6,18,34,.6)}
.sc-space-detail .hd{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:10px;color:#7dd3fc}
.sc-space-detail .hd b{color:#e0f2fe;font-size:10.5px}
.sc-space-detail .txt{margin-top:5px;font-size:11.5px;line-height:1.65;color:#d6efff;white-space:pre-wrap;word-break:break-word}
.sc-space-detail .meta{margin-top:4px;font-size:9.5px;color:#5f8fbb;letter-spacing:.04em}
.sc-mem-inline select.sc-mem-input{min-width:260px;max-width:100%}

/* 语音控制面 */
.sc-voice-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px;margin-top:10px}
.sc-voice-card{border:1px solid rgba(56,189,248,.2);border-radius:14px;padding:14px;
  background:linear-gradient(150deg,rgba(8,24,44,.92),rgba(4,12,24,.9));min-width:0}
.sc-voice-card.cloud{border-color:rgba(167,139,250,.24)}
.sc-voice-card .hd{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap}
.sc-voice-card h3{margin:0;font-size:15px;letter-spacing:.1em;color:#eaf9ff}
.sc-voice-card .sub{font-size:9.5px;color:#5f8fbb;margin-top:3px;letter-spacing:.04em}
.sc-voice-card .badges{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}
.sc-voice-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.sc-voice-actions .sc-btn{height:28px;padding:0 10px;font-size:10px}
.sc-btn.danger{color:#fecaca;background:rgba(80,20,28,.35);border:1px solid rgba(248,113,113,.5)}
.sc-btn.danger:hover{background:rgba(120,28,38,.5)}
.sc-voice-voices{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px;font-size:9.5px;color:#8fb6da;align-items:center}
.sc-voice-voices .k{color:#5f8fbb;letter-spacing:.1em}
.sc-voice-voices .v{padding:1px 7px;border-radius:999px;border:1px solid rgba(56,189,248,.24);color:#bfe9ff}
.sc-voice-about{margin-top:9px;font-size:10.5px;line-height:1.65;color:#8fb6da}
.sc-voice-note{margin-top:8px;font-size:9.5px;line-height:1.6;color:#5f8fbb}
.sc-voice-status{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;
  margin-top:12px;padding:12px 14px;border-radius:12px;border:1px solid rgba(56,189,248,.2);
  background:radial-gradient(80% 120% at 10% 0,rgba(14,80,110,.34),rgba(4,12,24,.7))}
.sc-voice-status-main b{font-size:13px;color:#eaf9ff;letter-spacing:.06em}
.sc-voice-status .meta{font-size:9.5px;color:#7dd3fc;margin-top:3px}
.sc-voice-status-note{font-size:9.5px;color:#5f8fbb;max-width:420px;line-height:1.6}
.sc-voice-notice{margin-top:9px;border-radius:10px;padding:8px 10px;font-size:10.5px;display:flex;gap:10px;align-items:center;justify-content:space-between}
.sc-voice-notice.ok{border:1px solid rgba(34,211,238,.3);background:rgba(8,60,74,.35);color:#cffafe}
.sc-voice-notice.err{border:1px solid rgba(248,113,113,.3);background:rgba(60,18,24,.35)}
.sc-voice-progress{margin-top:10px;padding:9px 10px;border-radius:10px;border:1px solid rgba(56,189,248,.18);background:rgba(5,18,34,.55)}
.sc-voice-progress .hd{display:flex;justify-content:space-between;gap:8px;font-size:10px;color:#bfe9ff}
.sc-voice-progress .hd span{color:#5f8fbb;font-variant-numeric:tabular-nums}
.sc-voice-progress .bar{height:5px;border-radius:999px;background:rgba(56,189,248,.14);overflow:hidden;margin-top:6px}
.sc-voice-progress .bar i{display:block;height:100%;background:linear-gradient(90deg,#22d3ee,#818cf8);transition:width .3s}
.sc-voice-progress .bar.indet i{width:35%;animation:sc-voice-indet 1.4s ease-in-out infinite}
@keyframes sc-voice-indet{0%{transform:translateX(-100%)}100%{transform:translateX(320%)}}
.sc-voice-progress .err{margin-top:6px;font-size:10px;color:#fecaca;line-height:1.55}
.sc-voice-progress .meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:5px;font-size:9.5px;color:#8fb6da}
.sc-voice-progress .log{margin:6px 0 0;max-height:96px;overflow:auto;font-size:9px;line-height:1.5;color:#8fb6da;white-space:pre-wrap}
.sc-voice-card .sc-mem-banner{margin-top:10px;display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.sc-voice-err{margin-top:9px;padding:8px 10px;border-radius:9px;border:1px solid rgba(248,113,113,.3);background:rgba(60,18,24,.28);font-size:10px;color:#fecaca;line-height:1.6}
.sc-voice-err b{color:#fecaca;margin-right:6px}
.sc-voice-err .meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:3px;color:#fca5a5;font-size:9px}
.sc-voice-cloud{margin-top:10px;padding:12px;border-radius:12px;border:1px solid rgba(167,139,250,.2);background:rgba(10,14,34,.55)}
.sc-voice-cloud-hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:11px;color:#e9d5ff}
.sc-voice-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:9px;margin-top:10px}
.sc-voice-field{display:flex;flex-direction:column;gap:4px;font-size:9.5px;color:#8fb6da}
.sc-voice-field .sc-mem-input{width:100%;box-sizing:border-box}
.sc-voice-stats{display:flex;gap:6px 16px;flex-wrap:wrap;margin-top:8px;font-size:10px;color:#bfe9ff}
.sc-voice-sample{margin-top:8px;padding:8px 10px;border-radius:9px;border:1px solid rgba(56,189,248,.18);background:rgba(5,18,34,.45)}
.sc-voice-sample .meta{font-size:9.5px;color:#5f8fbb}
.sc-voice-check{margin-top:10px;padding:12px;border-radius:12px;border:1px solid rgba(56,189,248,.24);background:rgba(5,18,34,.6)}
.sc-voice-check .hd{display:flex;gap:9px;align-items:center;flex-wrap:wrap}
.sc-voice-check .hd b{font-size:12px;color:#eaf9ff}
.sc-voice-check .meta{font-size:9.5px;color:#5f8fbb;margin-top:4px;word-break:break-all}
.sc-voice-stage{margin-top:8px;padding:7px 9px;border-radius:8px;border:1px solid rgba(56,189,248,.14);font-size:10px;color:#bfe9ff}
.sc-voice-stage.bad{border-color:rgba(248,113,113,.3);background:rgba(60,18,24,.22)}
.sc-voice-stage b{margin-right:8px}
.sc-voice-stage span{color:#5f8fbb;font-variant-numeric:tabular-nums}
.sc-voice-stage code{margin-top:3px;display:inline-block}
.sc-voice-maint{margin-top:14px;border:1px solid rgba(248,113,113,.16);border-radius:10px;padding:9px 11px;background:rgba(30,12,18,.28)}
.sc-voice-maint summary{cursor:pointer;font-size:10.5px;color:#fca5a5;letter-spacing:.06em}
.sc-voice-maint-row{margin-top:9px;padding-top:8px;border-top:1px solid rgba(248,113,113,.12);font-size:10.5px;color:#e5e7eb}
.sc-voice-maint-row .meta{margin-top:4px;font-size:9px;color:#8b6b72;word-break:break-all}
.sc-voice-modal{width:min(680px,94cqw);max-height:88cqh;overflow:auto}
.sc-voice-packs-pick{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
.sc-voice-inspect{margin-top:10px;padding:9px 10px;border-radius:9px;border:1px solid rgba(56,189,248,.18);background:rgba(5,18,34,.45)}
.sc-voice-inspect .meta{display:flex;gap:8px;flex-wrap:wrap;font-size:9.5px;color:#8fb6da;align-items:center}
.sc-voice-warn{margin-top:7px;font-size:9.5px;color:#fde68a;line-height:1.6}
.sc-voice-checkline{display:flex;gap:7px;align-items:center;margin-top:9px;font-size:10px;color:#fde68a}
.sc-voice-metrics{display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;font-size:11px;color:#bfe9ff}
.sc-voice-grid .sc-mem-empty{grid-column:1/-1}
.sc-sect-hd{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.sc-sect-hd h3{margin:0}

/* 语音控制面（本机 HTTP，不是旧桥） */
.sc-voicec-connect{margin-top:14px;padding:16px;border-radius:14px;border:1px solid rgba(56,189,248,.24);
  background:linear-gradient(150deg,rgba(8,24,44,.92),rgba(4,12,24,.9));max-width:760px}
.sc-voicec-connect .hd{display:flex;justify-content:space-between;gap:10px;align-items:center}
.sc-voicec-connect h3{margin:0;font-size:15px;letter-spacing:.1em;color:#eaf9ff}
.sc-voicec-connect .note{margin-top:6px;font-size:10.5px;line-height:1.65;color:#8fb6da}
.sc-voicec-code{margin:10px 0;padding:9px 10px;border-radius:8px;border:1px solid rgba(56,189,248,.18);
  background:rgba(3,10,20,.7);color:#bfe9ff;font-size:10px;line-height:1.6;white-space:pre-wrap;word-break:break-all}
.sc-voicec-field{display:flex;flex-direction:column;gap:4px;margin-top:9px;font-size:9.5px;color:#8fb6da}
.sc-voicec-field .sc-mem-input{width:100%;box-sizing:border-box}
.sc-voicec-note{margin-top:8px;font-size:9.5px;line-height:1.6;color:#5f8fbb}
.sc-voicec-note a{color:#7dd3fc;text-decoration:none;border-bottom:1px solid rgba(125,211,252,.35)}
.sc-voicec-note a:hover{color:#cffafe;border-bottom-color:rgba(207,250,254,.6)}
.sc-voicec-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;align-items:center}
.sc-voicec-actions .sc-btn{height:29px;padding:0 11px;font-size:10px}
.sc-voicec-warn{margin-top:9px;padding:7px 9px;border-radius:8px;border:1px solid rgba(251,191,36,.28);
  background:rgba(66,44,8,.25);color:#fde68a;font-size:10px;line-height:1.6}
.sc-voicec-status{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap;
  margin-top:12px;padding:12px 14px;border-radius:12px;border:1px solid rgba(56,189,248,.2);
  background:radial-gradient(80% 120% at 10% 0,rgba(14,80,110,.34),rgba(4,12,24,.7))}
.sc-voicec-status .hd{display:flex;gap:9px;align-items:center;flex-wrap:wrap}
.sc-voicec-status b{font-size:12.5px;color:#eaf9ff}
.sc-voicec-status .meta{font-size:9.5px;color:#5f8fbb;margin-top:3px;word-break:break-all}
.sc-voicec-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:10px;margin-top:10px}
.sc-voicec-card{border:1px solid rgba(56,189,248,.2);border-radius:13px;padding:13px;
  background:linear-gradient(150deg,rgba(8,24,44,.9),rgba(4,12,24,.88))}
.sc-voicec-card.cloud{border-color:rgba(167,139,250,.24)}
.sc-voicec-card .hd{display:flex;justify-content:space-between;gap:9px;align-items:flex-start;flex-wrap:wrap}
.sc-voicec-card h3{margin:0;font-size:14px;letter-spacing:.08em;color:#eaf9ff}
.sc-voicec-card .sub{font-size:9.5px;color:#5f8fbb;margin-top:3px;word-break:break-all}
.sc-voicec-card .badges{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}
.sc-voicec-providers{display:flex;flex-direction:column;gap:8px;margin-top:10px}
.sc-voicec-provider{padding:9px 10px;border-radius:10px;border:1px solid rgba(56,189,248,.16);background:rgba(5,18,34,.45)}
.sc-voicec-provider .hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:10.5px;color:#bfe9ff}
.sc-voicec-provider .hd b{color:#eaf9ff}
.sc-voicec-provider .meta{display:flex;gap:6px 12px;flex-wrap:wrap;margin-top:4px;font-size:9px;color:#5f8fbb;word-break:break-all}
.sc-voicec-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:9px;margin-top:10px}
.sc-voicec-checkline{display:flex;gap:7px;align-items:center;margin-top:9px;font-size:10px;color:#8fb6da}
.sc-voicec-notice{margin-top:9px;border-radius:10px;padding:8px 10px;display:flex;gap:9px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.sc-voicec-notice.ok{border:1px solid rgba(34,211,238,.3);background:rgba(8,60,74,.35);color:#cffafe;font-size:10.5px}
.sc-voicec-notice.err{border:1px solid rgba(248,113,113,.3);background:rgba(60,18,24,.35)}
.sc-voicec-empty{padding:18px;border-radius:10px;border:1px dashed rgba(56,189,248,.22);color:#6f98b8;font-size:11px;text-align:center}
.sc-voicec-unavailable{margin-top:12px;padding:16px;border-radius:14px;border:1px solid rgba(251,191,36,.3);
  background:linear-gradient(150deg,rgba(46,32,8,.55),rgba(8,18,30,.85));max-width:720px}
.sc-voicec-unavailable b{font-size:14px;color:#fde68a;letter-spacing:.08em}
.sc-voicec-modal{width:min(720px,94cqw);max-height:90cqh;overflow:auto}
.sc-voicec-pickrow{display:flex;gap:6px;align-items:center;margin-top:5px}
.sc-voicec-pickrow .sc-mem-input{flex:1;min-width:0}
.sc-voicec-pickrow .sc-btn{height:29px;padding:0 10px;font-size:9.5px;white-space:nowrap}
.sc-voicec-result{display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;font-size:11px;color:#bfe9ff}
@container (max-width: 720px){
  .sc-voicec-form{grid-template-columns:1fr}
  .sc-voicec-grid{grid-template-columns:1fr}
  .sc-voicec-connect{padding:12px}
}
@container (max-width: 720px){
  .sc-mem-setrow{grid-template-columns:1fr}
  .sc-mem-index .hd{display:none}
  .sc-mem-index .tr{grid-template-columns:1fr 1fr;row-gap:4px}
  .sc-mem-index .tr .nm{grid-column:1/-1}
  .sc-mem-index .tr [data-label]::before{content:attr(data-label) '：';color:#8fb8d8}
  .sc-space-canvas{height:clamp(280px,42cqh,460px)}
  .sc-mem-inline select.sc-mem-input{min-width:0;width:100%}
  .sc-voice-grid{grid-template-columns:1fr}
  .sc-voice-form{grid-template-columns:1fr}
  .sc-voice-status{align-items:flex-start}
  .sc-voice-modal{width:96cqw}
}
@media (prefers-reduced-motion: reduce){
  .sc-spin{animation:none}
  .sc-mem-job .bar i{animation:none !important}
}

/* 星环 */
.sc-galaxy{position:absolute;inset:0}
.sc-neb{position:absolute;left:50%;top:46%;width:740px;height:740px;transform:translate(-50%,-50%);
  border-radius:50%;pointer-events:none;opacity:.55;
  background:radial-gradient(circle,rgba(30,64,175,.30),rgba(8,20,40,.06) 45%,transparent 66%)}
.sc-dust{position:absolute;inset:0;pointer-events:none;opacity:.55;
  background:radial-gradient(circle at 22% 30%,rgba(99,102,241,.16),transparent 40%),
             radial-gradient(circle at 78% 70%,rgba(14,165,233,.14),transparent 42%)}
.sc-lane{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:50%;
  border:1px dashed rgba(56,189,248,.16);pointer-events:none}
.sc-lane.solid{border-style:solid;border-color:rgba(56,189,248,.10)}
.sc-node{position:absolute;left:0;top:0;will-change:left,top;cursor:pointer;
  display:flex;align-items:center;gap:7px;padding:3px 5px;transform:translate(-50%,-50%);
  transition:transform .18s ease}
.sc-node:hover{transform:translate(-50%,-50%) scale(1.14)}
.sc-node .sc-o{width:20px;height:20px;border-radius:50%;flex:none;
  background:radial-gradient(circle at 35% 30%,#e0f2fe,#38bdf8 55%,#1d4ed8 100%);
  box-shadow:0 0 12px rgba(56,189,248,.75);transition:box-shadow .2s}
.sc-node.off .sc-o{background:radial-gradient(circle at 35% 30%,#94a3b8,#334155 60%,#0f172a 100%);box-shadow:none;opacity:.75}
.sc-node:hover .sc-o{box-shadow:0 0 26px rgba(103,232,249,1)}
.sc-node .sc-nm{font-size:11px;letter-spacing:.08em;color:#bfe3ff;white-space:nowrap;
  background:rgba(6,16,32,.72);border:1px solid rgba(56,189,248,.18);border-radius:999px;padding:2px 8px}
.sc-node .sc-nm b{font-weight:700;color:#eaf7ff}
.sc-node .sc-nm i{font-style:normal;margin-left:6px;font-size:9.5px;color:#67e8f9}
.sc-core-adapt{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;pointer-events:none}
.sc-core-adapt .ring{width:150px;height:150px;border-radius:50%;margin:0 auto;
  background:radial-gradient(circle,rgba(56,189,248,.20),transparent 70%);animation:sc-pulse 3.4s ease-in-out infinite}
.sc-core-adapt .big{font-size:22px;font-weight:800;letter-spacing:.16em;color:#f2faff;text-shadow:0 0 24px rgba(56,189,248,.9)}
.sc-core-adapt .sub{margin-top:5px;font-size:9px;letter-spacing:.36em;color:#7dd3fc}
.sc-core-adapt .note{margin-top:10px;font-size:10.5px;color:#8fb6da}
.sc-card{position:absolute;right:16px;top:14px;width:250px;padding:12px 14px;border-radius:12px;
  border:1px solid rgba(56,189,248,.30);background:rgba(4,12,26,.94);box-shadow:0 10px 40px rgba(2,8,20,.7);
  animation:sc-card-in .22s ease both;z-index:6}
@keyframes sc-card-in{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
.sc-card h4{margin:0 0 6px;font-size:13px;color:#eaf7ff;letter-spacing:.08em}
.sc-card .kv{display:flex;justify-content:space-between;font-size:10.5px;color:#8fb6da;padding:2px 0}
.sc-card .kv b{color:#cfe9ff;font-weight:600}
.sc-card .go{margin-top:9px;width:100%;padding:6px;border-radius:8px;cursor:pointer;font-size:11px;
  color:#04121f;background:linear-gradient(90deg,#67e8f9,#38bdf8);border:0;letter-spacing:.1em}
.sc-legend{position:absolute;left:16px;bottom:12px;font-size:9.5px;letter-spacing:.14em;color:#527ea6;line-height:1.7;pointer-events:none}
.sc-legend i{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px;background:#38bdf8}
.sc-legend i.off{background:#475569}

/* 模块�?*/
.sc-module{position:absolute;inset:0 0 calc(var(--sc-maid-logo-bottom) + var(--sc-maid-logo-size));padding:26px 30px;overflow:auto}
.sc-module h2{margin:4px 0 6px;font-size:20px;letter-spacing:.1em;color:#eaf7ff}
.sc-module .sub{font-size:11px;letter-spacing:.18em;color:#5f8fbb}
.sc-chips{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 18px}
.sc-chip{font-size:10.5px;padding:4px 9px;border-radius:999px;border:1px solid rgba(56,189,248,.28);color:#9fc3e8}
.sc-box{border:1px solid rgba(56,189,248,.16);border-radius:12px;padding:16px 18px;background:rgba(6,16,32,.55);max-width:640px}
.sc-box p{margin:0 0 10px;font-size:12px;line-height:1.8;color:#8fb6da}

.sc-planet-cap-panel{display:grid;gap:9px;margin:0 0 12px;max-width:none}
.sc-planet-cap-panel h4,.sc-planet-cap-panel p{margin:0}
.sc-planet-cap-panel h4{color:#eaf7ff;font-size:14px}
.sc-planet-cap-actions,.sc-planet-cap-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.sc-planet-cap-row>input,.sc-planet-cap-row>select{flex:1 1 160px;min-width:0;min-height:30px;box-sizing:border-box;
  border:1px solid #7ca5ca55;border-radius:6px;background:#071524;color:#deebf7;padding:6px 8px;font:inherit}
.sc-planet-cap-panel .sc-btn:disabled{opacity:.48;cursor:default}
.sc-planet-cap-panel :is(button,input,select):focus-visible{outline:2px solid #67e8f9;outline-offset:2px}
.sc-planet-tool-file{overflow-wrap:anywhere;color:#9fc3e8;font-size:12px}
.sc-planet-tool-list{display:grid;gap:6px;margin:0;padding:0;list-style:none}
.sc-planet-tool-list li{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.sc-planet-tool-list li :is(strong,small){overflow-wrap:anywhere}
.sc-planet-tool-list li small{color:#9fc3e8}

.sc-flow{position:relative;z-index:8;display:flex;align-items:center;gap:8px;padding:8px 18px;font-size:10px;
  letter-spacing:.16em;color:#5f8fbb;border-top:1px solid rgba(56,189,248,.10)}
/* __INTERIOR_THEME__ */
.sc-pill{padding:2px 7px;border-radius:999px;border:1px solid rgba(56,189,248,.28);color:#7dd3fc}
`;

    /* ┢�┢� 星空 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    /* 固定画框（样式见 .sc-frame）：界面整体等比缩放后，屏幕上看到的大小 ≠ 排版大小。
       frameBox 给出一个元素的排版尺寸、它在屏幕上的位置，以及当前缩放倍数 zoom：
       画布按排版尺寸作画、按屏幕实际像素建底图，画出来的东西才跟着界面一起缩放而且不糊；
       鼠标位置要先除以 zoom 才能和排版坐标比较。 */
    const frameBox = (el) => {
      const seen = el.getBoundingClientRect();
      const width = el.offsetWidth || seen.width;
      const height = el.offsetHeight || seen.height;
      const zoom = width > 0 && seen.width > 0 ? seen.width / width : 1;
      return { left: seen.left, top: seen.top, width, height, zoom };
    };
    function displayRatio() {
      const value = Number(window.devicePixelRatio);
      return Number.isFinite(value) && value > 0 ? value : 1;
    }

    function subscribeDisplayRatio(notify) {
      let query;
      function watch() {
        query?.removeEventListener('change', watch);
        query = window.matchMedia(`(resolution: ${displayRatio()}dppx)`);
        query.addEventListener('change', watch);
        notify();
      }
      watch();
      window.addEventListener('resize', notify);
      return () => {
        query.removeEventListener('change', watch);
        window.removeEventListener('resize', notify);
      };
    }

    const FRAME_DESIGN_WIDTH = 1120;
    const FRAME_DESIGN_HEIGHT = 840;
    const FRAME_PIXEL_SCALE = 2080 / FRAME_DESIGN_WIDTH;

    function useFrameFit(viewportRef) {
      const ratio = React.useSyncExternalStore(subscribeDisplayRatio, displayRatio);
      React.useLayoutEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return;
        function fit() {
          const scale = Math.min(FRAME_PIXEL_SCALE / ratio,
            viewport.clientWidth / FRAME_DESIGN_WIDTH, viewport.clientHeight / FRAME_DESIGN_HEIGHT);
          viewport.style.setProperty('--sc-frame-scale', String(scale));
        }
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(viewport);
        return () => observer.disconnect();
      }, [viewportRef, ratio]);
    }

    function useStars(canvasRef) {
      useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const g = canvas.getContext('2d');
        if (!g) return undefined;
        let raf = 0; let stopped = false;
        const stars = Array.from({ length: 150 }, () => ({
          x: Math.random(), y: Math.random(), r: Math.random() * 1.3 + 0.25,
          a: Math.random() * 0.6 + 0.2, tw: Math.random() * Math.PI * 2,
        }));
        const fit = () => {
          const rect = frameBox(canvas);
          // Keep the stars sharp even when a panel opened in a small window is enlarged.
          const dpr = FRAME_PIXEL_SCALE;
          canvas.width = Math.max(1, Math.floor(rect.width * dpr));
          canvas.height = Math.max(1, Math.floor(rect.height * dpr));
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          return rect;
        };
        let rect = fit();
        let t = 0;
        const draw = () => {
          if (stopped) return;
          t += 1;
          g.clearRect(0, 0, rect.width, rect.height);
          for (const s of stars) {
            const a = s.a * (0.55 + 0.45 * Math.sin(t * 0.02 + s.tw));
            g.beginPath();
            g.arc(s.x * rect.width, s.y * rect.height, s.r, 0, Math.PI * 2);
            g.fillStyle = `rgba(186,230,253,${Math.max(0.05, a)})`;
            g.fill();
          }
          raf = requestAnimationFrame(draw);
        };
        raf = requestAnimationFrame(draw);
        return () => { stopped = true; cancelAnimationFrame(raf); };
      }, [canvasRef]);
    }

    /* ┢�┢� 线�6�0动��光路：几条贝塞尔曲�?+ 流动光点 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    function LightPaths() {
      const ref = useRef(null);

      useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return undefined;
        const g = canvas.getContext('2d');
        if (!g) return undefined;
        let raf = 0;
        let stopped = false;
        let rect = { width: 900, height: 700 };

        /* 固定几条"线�6�0"，不随机�?*/
        const paths = [
          { a: [0.02, 0.62], b: [0.28, 0.30], c: [0.58, 0.88], d: [0.99, 0.44], w: 1.1, sp: 0.035 },
          { a: [0.00, 0.24], b: [0.34, 0.10], c: [0.62, 0.52], d: [1.00, 0.18], w: 0.9, sp: 0.028 },
          { a: [0.10, 0.98], b: [0.36, 0.62], c: [0.70, 0.06], d: [0.92, 0.36], w: 1.3, sp: 0.022 },
          { a: [0.16, 0.06], b: [0.44, 0.46], c: [0.66, 0.74], d: [1.00, 0.60], w: 0.8, sp: 0.040 },
          { a: [0.04, 0.42], b: [0.30, 0.72], c: [0.58, 0.22], d: [0.98, 0.80], w: 1.0, sp: 0.018 },
        ];

        const fit = () => {
          const box = frameBox(canvas);
          const dpr = FRAME_PIXEL_SCALE;
          canvas.width = Math.max(1, Math.floor(box.width * dpr));
          canvas.height = Math.max(1, Math.floor(box.height * dpr));
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          rect = { width: box.width, height: box.height };
        };
        fit();

        const at = (pa, pb, pc, pd, t) => {
          const u = 1 - t;
          return {
            x: (u * u * u * pa[0] + 3 * u * u * t * pb[0] + 3 * u * t * t * pc[0] + t * t * t * pd[0]) * rect.width,
            y: (u * u * u * pa[1] + 3 * u * u * t * pb[1] + 3 * u * t * t * pc[1] + t * t * t * pd[1]) * rect.height,
          };
        };

        const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        const draw = () => {
          if (stopped) return;
          const t = ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) / 1000;
          g.clearRect(0, 0, rect.width, rect.height);

          for (const pa of paths) {
            /* 静��细�?*/
            g.beginPath();
            for (let i = 0; i <= 64; i += 1) {
              const pt = at(pa.a, pa.b, pa.c, pa.d, i / 64);
              if (i === 0) g.moveTo(pt.x, pt.y); else g.lineTo(pt.x, pt.y);
            }
            g.strokeStyle = 'rgba(96,165,250,.16)';
            g.lineWidth = pa.w;
            g.stroke();

            /* 流动高光�?*/
            const head = (t * pa.sp + pa.sp * 7) % 1;
            for (let k = 0; k < 14; k += 1) {
              const tt = head - k * 0.006;
              if (tt < 0) continue;
              const pt = at(pa.a, pa.b, pa.c, pa.d, tt);
              const a = (1 - k / 14) * 0.75;
              g.beginPath();
              g.arc(pt.x, pt.y, 1.7, 0, Math.PI * 2);
              g.fillStyle = 'rgba(190,235,255,' + a.toFixed(3) + ')';
              g.fill();
            }

            /* 端点小方�?*/
            const end = at(pa.a, pa.b, pa.c, pa.d, head);
            g.strokeStyle = 'rgba(190,235,255,.7)';
            g.lineWidth = 1;
            g.strokeRect(end.x - 2.5, end.y - 2.5, 5, 5);
          }

          raf = requestAnimationFrame(draw);
        };
        raf = requestAnimationFrame(draw);
        return () => {
          stopped = true;
          cancelAnimationFrame(raf);
        };
      }, []);

      return h('canvas', { ref, className: 'sc-paths' });
    }

    /* ┢�┢� 侧边栏图�?┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    function Icon(props) {
      const size = props && props.size ? props.size : 22;
      const active = !!(props && props.active);
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true,
        style: { display: 'block', filter: active ? 'drop-shadow(0 0 6px rgba(56,189,248,.9))' : 'none' },
      },
        h('circle', { cx: 12, cy: 12, r: 8.4, fill: 'none', stroke: active ? '#67e8f9' : '#38bdf8', strokeWidth: 1.7, strokeDasharray: '33 14', strokeLinecap: 'round', transform: 'rotate(-30 12 12)' }),
        h('circle', { cx: 12, cy: 12, r: 5.2, fill: 'none', stroke: '#3b82f6', strokeWidth: 1, opacity: 0.55 }),
        h('circle', { cx: 12, cy: 12, r: 2.1, fill: active ? '#e0f2fe' : '#93c5fd' }),
      );
    }

    /* ┢�┢� 外层：内�?┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    function KernelOuter(props) {
      const { onInside, onOutside, tick } = props;
      return h('div', { className: 'sc-kernel' },
        h('svg', { className: 'sc-ksvg', viewBox: '0 0 360 360' },
          h('defs', null,
            h('linearGradient', { id: 'sc-g1', x1: '0', y1: '0', x2: '1', y2: '1' },
              h('stop', { offset: '0%', stopColor: '#22d3ee' }),
              h('stop', { offset: '60%', stopColor: '#3b82f6' }),
              h('stop', { offset: '100%', stopColor: '#a78bfa' })),
            h('radialGradient', { id: 'sc-core', cx: '50%', cy: '50%', r: '50%' },
              h('stop', { offset: '0%', stopColor: 'rgba(240,249,255,.98)' }),
              h('stop', { offset: '42%', stopColor: 'rgba(56,189,248,.55)' }),
              h('stop', { offset: '100%', stopColor: 'rgba(29,78,216,0)' }))),
          h('circle', { cx: 180, cy: 180, r: 150, fill: 'none', stroke: 'rgba(56,189,248,.14)', strokeWidth: 1 }),
          h('g', { className: 'sc-arc-a' }, h('circle', { cx: 180, cy: 180, r: 140, fill: 'none', stroke: 'url(#sc-g1)', strokeWidth: 2.5, strokeLinecap: 'round', strokeDasharray: '150 730' })),
          h('g', { className: 'sc-arc-b' }, h('circle', { cx: 180, cy: 180, r: 124, fill: 'none', stroke: '#38bdf8', strokeWidth: 1.6, strokeLinecap: 'round', strokeDasharray: '44 150 20 590', opacity: 0.7 })),
          h('g', { className: 'sc-arc-c' }, h('circle', { cx: 180, cy: 180, r: 104, fill: 'none', stroke: '#818cf8', strokeWidth: 1, strokeDasharray: '6 10', opacity: 0.6 })),
          h('circle', { cx: 180, cy: 180, r: 78, fill: 'url(#sc-core)' }),
          h('g', { opacity: '0.55' }, Array.from({ length: 72 }, (_, i) => {
            const a = (i / 72) * Math.PI * 2;
            const r1 = 150;
            const r2 = i % 6 === 0 ? 162 : 156;
            return h('line', {
              key: 't' + i,
              x1: 180 + Math.cos(a) * r1, y1: 180 + Math.sin(a) * r1,
              x2: 180 + Math.cos(a) * r2, y2: 180 + Math.sin(a) * r2,
              stroke: i % 6 === 0 ? 'rgba(103,232,249,.75)' : 'rgba(56,189,248,.35)',
              strokeWidth: i % 6 === 0 ? 1.4 : 0.8,
            });
          }))),
        h('div', { className: 'sc-pulse' }),
        h('div', { className: 'sc-heart outer' }),
        h('div', { className: 'sc-sweep2' }),
        h('div', { className: 'sc-sat' },
          h('i', { style: { left: '50%', top: '2%' } }),
          h('i', { style: { left: '97%', top: '62%', animationDelay: '-1s' } }),
          h('i', { style: { left: '12%', top: '78%', animationDelay: '-2s' } })),
        h('div', { className: 'sc-orbit', onClick: (e) => { e.stopPropagation(); onOutside(); }, onKeyDown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOutside(); }
        }, role: 'button', tabIndex: 0, title: '进入适配器星环' },
          h('span', { className: 'hint' }, '点这里出去 · 适配器星环')),
        h('button', { className: 'sc-core', onClick: onInside, title: '进入内核' },
          h('div', { className: 'sc-core-name' }, '内核'),
          h('div', { className: 'sc-core-en' }, 'KERNEL'),
          h('div', { className: 'sc-core-toggle' }, `T+${tick}s · 点击进入`)),
        h('div', { className: 'sc-hint' }, '中心 = 内核内部 · 外环 = 适配器星环'),
      );
    }

    /* ┢�┢� 内层：中央圆�?+ 左右两列菜单（Endfield �?HUD�?┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    const KERNEL_API_BASE = (() => {
      try {
        if (typeof window === 'undefined') return '';
        return String(window.__SURFCORE_KERNEL_API__ || '');
      } catch { return ''; }
    })();

    function readHiddenPlanets() {
      try {
        const raw=localStorage.getItem('surfcore.hidden');
        const ids=raw===null?[]:JSON.parse(raw);
        return Array.isArray(ids) && ids.every(id=>typeof id==='string') ? ids : null;
      } catch { return null; }
    }
    const powerStateLabel = state => ({ready:'已启动',running:'已启动',awaiting:'等待回执',stopped:'已停止',queued:'等待启动',starting:'正在启动',stopping:'正在停止',blocked:'需要处理',failed:'启动失败',fault:'故障',disabled:'已停用',unavailable:'不可用',loaded:'已装载',waiting:'等待装载','installed-disabled':'未启动',idle:'待启动',unknown:'状态未知'})[state] || '状态未知';
    const powerSpinner = () => h('span',{className:'sc-power-spinner','aria-hidden':true});
    const powerReady = item => ['ready','running'].includes(item?.state);
    function KernelPower({ onStatusChange, onOpenNexus, readHidden = () => [] } = {}) {
      const [status, setStatus] = useState(null);
      const receiptEpoch = useRef(0);
      const [draft, setDraft] = useState(null);
      const [open, setOpen] = useState(false);
      const [busy, setBusy] = useState('');
      const [notice, setNotice] = useState(null);
      const [available, setAvailable] = useState(true);
      const [loading, setLoading] = useState(false);
      const actionRef = useRef(false);
      const readGeneration = useRef(0), readController = useRef(null), mounted = useRef(true);
      useEffect(() => { onStatusChange?.(available ? busy || status?.memory?.state || 'unknown' : 'unknown'); }, [available, busy, status, onStatusChange]);
      const failureText = (error, fallback) => typeof error === 'string' ? error
        : [error?.code, error?.message || fallback, error?.hint].filter(Boolean).join(' · ');
      const invalidateRead = () => { readGeneration.current++; readController.current?.abort(); readController.current = null; };

      const load = async (authorizationNotice) => {
        const fromAuthorization = actionRef.current && actionController.current && authorizationNotice?.controller === actionController.current;
        if ((actionRef.current && !fromAuthorization) || !mounted.current) return;
        invalidateRead();
        const generation = readGeneration.current, controller = new AbortController(); readController.current = controller;
        const current = () => mounted.current && generation === readGeneration.current;
        const timer = setTimeout(() => controller.abort(), 12000);
        setLoading(true);
        try {
          const sres = await fetch(KERNEL_API_BASE + '/surfcore-api/kernel/status', { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
          const s = await sres.json().catch(() => null);
          if (!current()) return;
          const c = s?.config;
          if (!sres.ok || !s?.ok || !c || !['starting', 'running', 'stopping', 'stopped', 'partial'].includes(s.state)) {
            throw Object.assign(new Error(failureText(s?.error, '状态读取未确认，请刷新重试')), { readable: true });
          }
          setStatus(s);
          setDraft(c);
          setAvailable(true);
          setNotice(fromAuthorization ? authorizationNotice.notice : null);
        } catch (error) {
          if (!current()) return;
          setStatus(null);
          setAvailable(false);
          setNotice({ ok: false, text: controller.signal.aborted ? '状态读取超时，当前状态未知。请刷新核对，不要重复启停。'
            : error?.readable ? error.message : '无法读取内核状态，当前状态未知。请检查连接后刷新。' });
        } finally {
          clearTimeout(timer);
          if (current()) { readController.current = null; setLoading(false); }
        }
      };

      useEffect(() => {
        mounted.current = true; load();
        const hidden = () => {
          if (document.hidden && readController.current) { invalidateRead(); setLoading(false); setStatus(null); setAvailable(false); }
          else if (!document.hidden) load();
        };
        document.addEventListener('visibilitychange', hidden);
        return () => { mounted.current = false; invalidateRead(); document.removeEventListener('visibilitychange', hidden); };
      }, []);

      const actionController = useRef(null);
      useEffect(() => () => actionController.current?.abort(), []);
      // Read one snapshot at a time while the visible window is following a startup.
      const startingPoll = busy === 'start' || (!busy && status?.state === 'starting');
      const following = startingPoll || (!busy && open && ['partial', 'running'].includes(status?.state));
      const pollDelay = startingPoll ? 900 : 3000;
      useEffect(() => {
        if (!following) return;
        let done=false, timer, active;
        const follow=async()=>{
          if (done || document.hidden) return;
          const epoch=receiptEpoch.current, ctrl=new AbortController(); active=ctrl;
          const limit=setTimeout(()=>ctrl.abort(),12000);
          try {
            const res=await fetch(KERNEL_API_BASE+'/surfcore-api/kernel/status',{credentials:'same-origin',cache:'no-store',signal:ctrl.signal});
            const snap=await res.json();
            if (!res.ok || !snap?.ok) throw Error('progress');
            if (!done && epoch===receiptEpoch.current && active===ctrl && !ctrl.signal.aborted && (snap.state==='starting' || !actionRef.current)) {
              setStatus(snap); setAvailable(true); setNotice(null);
            }
          } catch {
            if (!done && active===ctrl && epoch===receiptEpoch.current && !document.hidden) {
              setStatus(null);
              if (!actionRef.current) setAvailable(false);
              setNotice({ok:false,text:actionRef.current ? '进度暂时未知，正在等待启动结果。' : '进度暂时未知，请刷新状态。'});
            }
          }
          finally {clearTimeout(limit);if (!done && active===ctrl && !document.hidden) timer=setTimeout(follow,pollDelay);}
        };
        const visibility=()=>{clearTimeout(timer);active?.abort();active=null;if(!document.hidden)follow();};
        timer=setTimeout(follow,350);document.addEventListener('visibilitychange',visibility);
        return ()=>{done=true;clearTimeout(timer);active?.abort();document.removeEventListener('visibilitychange',visibility);};
      },[following,pollDelay]);
      const start = async (next) => {
        if (!next || actionRef.current || !mounted.current) return false;
        invalidateRead(); setLoading(false); actionRef.current=true;
        setBusy('start'); setNotice(null); setOpen(true); setStatus(null);
        const ctrl=new AbortController(); actionController.current=ctrl;
        const limit=setTimeout(()=>ctrl.abort(),180000);
        try {
          let orbit=null;
          try {
            const packs=await reflexModsApi.packages(ctrl.signal);
            const hiddenPlanets=readHidden();
            if (packs.ok && packs.data?.state==='ready' && validInstalledRows(packs.data.packages) && Array.isArray(hiddenPlanets)) {
              orbit=packs.data.packages.filter(row=>!hiddenPlanets.includes(row.packId)).map(({packId,digest})=>({packId,digest}));
            }
          } catch { /* The core still starts. Null requests an explicit unknown orbit receipt. */ }
          if (!mounted.current || ctrl.signal.aborted) throw Error('启动请求中断，请刷新核对');
          const res=await fetch(KERNEL_API_BASE+'/surfcore-api/kernel/start',{
            method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},signal:ctrl.signal,
            body:JSON.stringify({config:next,orbit,startSelectedModels:true}),
          });
          const data=await res.json();
          if (!mounted.current) return false;
          if (!Array.isArray(data?.components) || !['running','partial','stopped'].includes(data.state)) throw Error(failureText(data?.error,'未取得完整启动回执，请刷新核对'));
          setStatus(data); setAvailable(true); setDraft(data.config ?? next);
          setNotice(data.ok && res.ok ? null : {ok:false,text:failureText(data.error,'启动未完成')});
          try { notifyModuleChange(); } catch { /* The lifecycle receipt is authoritative. */ }
          return data.ok && res.ok;
        } catch (error) {
          if (!mounted.current) return false;
          setStatus(null);setAvailable(false);
          setNotice({ok:false,text:(ctrl.signal.aborted?'启动回执超时':String(error?.message || error))+'。当前状态未知，请刷新核对。'});return false;
        } finally {receiptEpoch.current++;clearTimeout(limit);actionController.current=null;actionRef.current=false;if(mounted.current)setBusy('');}
      };

      const stop = async () => {
        if (actionRef.current || !mounted.current) return false;
        invalidateRead(); setLoading(false);
        actionRef.current = true;
        const ctrl=new AbortController(); actionController.current=ctrl;
        const limit=setTimeout(()=>ctrl.abort(),180000);
        setBusy('stop');
        setNotice(null);
        try {
          const res = await fetch(KERNEL_API_BASE + '/surfcore-api/kernel/stop', {
            method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}', signal:ctrl.signal,
          });
          const data = await res.json().catch(() => null);
          if (!mounted.current) return false;
          if (!res.ok || !data?.ok) {
            if (!Array.isArray(data?.components) || data.state!=='partial') throw new Error(failureText(data?.error,'停止回执未知，请刷新核对'));
            setStatus(data); setAvailable(true); setNotice({ok:false,text:failureText(data.error,'部分停止')}); return false;
          }
          setStatus(data);
          setAvailable(true);
          setNotice({ ok: true, text: '内核已停止。' });
          return true;
        } catch (error) {
          if (!mounted.current) return false;
          setStatus(null); setAvailable(false);
          setNotice({ ok: false, text: String(error?.message || error) });
          return false;
        } finally { clearTimeout(limit); receiptEpoch.current++; actionController.current=null; actionRef.current = false; if (mounted.current) setBusy(''); }
      };

      const running = status && status.state === 'running';
      const partial = status && status.state === 'partial';
      const starting = busy === 'start' || (status && status.state === 'starting');
      const stopping = busy === 'stop' || status?.state === 'stopping';
      const unknown = !available || !status;
      const startBlock = !running && !starting && !stopping && status?.startBlock;
      const coreNotice = startBlock && h('div',{className:open ? 'sc-power-msg' : 'sc-power-toast',role:'status'},
        h('span',null,startBlock.message),
        startBlock.code==='nexus.card.missing' && onOpenNexus
          ? h('button',{className:'sc-btn ghost',onClick:onOpenNexus},'前往自主意识')
          : h('small',null,' '+(startBlock.hint || '请刷新状态')),
        partial && !open ? h('button',{className:'sc-btn ghost',onClick:()=>setOpen(true)},'启动明细') : null);
      const label = stopping ? '停止中…' : starting ? '启动中…' : loading ? '读取状态…' : unknown ? '状态未知'
        : partial ? '重试启动'
          : running ? '停止内核' : '启动内核';
      const components=status?.components ?? [], modules=status?.orbit?.modules ?? [];
      const activeNames = [...components.flatMap(c=>c.children?.length ? c.children : [c]), ...modules]
        .filter(row=>row.state==='starting').map(row=>row.name);
      const stageLabel = activeNames.length ? '正在启动 · '+activeNames.join('、')
        : ({core:'正在启动内核',media:'正在启动选用的本地模型',orbit:'正在启动在轨模块'}[status?.stage] || '正在等待启动回执');
      const problems=components.filter(c=>!powerReady(c)).map(c=>c.name).concat(modules.filter(m=>!powerReady(m) || m.arcs?.some(a=>a.state!=='loaded')).map(m=>m.name),status?.orbit?.error?['轨道清单']:[]);
      const sub=stopping?'正在停止各项服务':starting?'正在核对各项回执':unknown?'刷新后确认运行状态':partial?'待处理：'+(problems.join('、') || '查看明细'):running && components.length===5?'五项内核均已启动 · 在轨模块 '+modules.length+' 个':running?'已收到内核运行回执':'内核已停止';
      const authorizeNexus = async () => {
        if (actionRef.current) return;
        actionRef.current = true;
        const controller = actionController.current = new AbortController();
        invalidateRead(); setLoading(false); setBusy('authorize'); setNotice(null);
        try {
          const reply = await requestNativeWindow('/setup-persona',{base:KERNEL_API_BASE+'/surfcore-api/kernel',domain:'kernel',label:'自主意识授权'},controller);
          if (!mounted.current || controller.signal.aborted) return;
          const result = reply.ok && reply.data?.result;
          await load({controller,notice:{ok:result==='saved' || result==='cancelled',text:result==='saved'?'本机运行授权已保存。请以刷新后的启动回执为准。':result==='cancelled'?'已取消授权。':failureText(reply.error,'未取得授权回执，请刷新核对。')}});
        } catch { if (mounted.current) setNotice({ok:false,text:'授权结果未知，请刷新核对。'}); }
        finally {actionController.current=null;actionRef.current=false;if(mounted.current)setBusy('');}
      };
      const renderPart=(item,key)=>h('li',{key,className:'sc-power-part','data-state':item.state},
        h('div',null,h('strong',null,item.name),h('span',null,item.state==='starting' && powerSpinner(),powerStateLabel(item.state))),
        item.error ? h('small',null,
          item.id==='nexus' && status?.startBlock===null && ['nexus.grant.missing','nexus.session.unbound'].includes(item.error.code) ? '已读到人格卡。' : '',
          item.error.message || '原因待核对') : item.detail ? h('small',null,item.detail) : null,
        item.error?.hint ? h('small',null,item.error.hint) : null,
        item.id==='nexus' && item.error?.code==='nexus.grant.missing' && h('button',{className:'sc-btn',disabled:!!busy,onClick:authorizeNexus},busy==='authorize'?'等待本机确认…':'授权自主意识运行'),
        item.error?.code ? h('details',null,h('summary',null,'技术详情'),h('code',null,item.error.code)) : null,
        moduleStartReasons(item).length?h('small',null,moduleStartReasons(item).join(' ')):null,
        item.children?.length?h('ul',null,...item.children.map(child=>renderPart(child,child.id))):null,
        item.arcs?.length?h('ul',null,...item.arcs.map(arc=>renderPart({...arc,name:'反射弧 · '+arc.id},arc.id))):null);

      return h('div', null,
        h('div', { className: 'sc-power' },
          h('button', {
            className: 'sc-power-btn',
            disabled: unknown || loading || !!busy || starting || stopping || !draft,
            title: unknown ? '当前状态未知，请先刷新核对' : '启动五项内核、选用的本地模型程序与在轨模块，或停止内核',
            onClick: () => running ? stop() : start(draft),
          },
            h('span', { className: 'k' }, 'KERNEL POWER'),
            h('span', { className: 'v' }, starting && powerSpinner(),label),
            h('span', { className: 's' }, sub)),
          h('button', {
            className: 'sc-power-gear',
            disabled: !busy && (unknown || loading || !draft),
            title: '内核启动状态',
            onClick: () => { setOpen(true); setNotice(null); },
          }, '⚙')),
        !open && coreNotice,
        !startBlock && h('div', { className: 'sc-power-hint' },
          starting?'正在启动，可查看实时明细':unknown?'当前状态尚未确认，请刷新核对':partial?'查看启动明细可核对原因和处理办法':running?'内核运行中':'启动时将运行选用的本地模型程序及在轨模块'),
        h('button',{className:'sc-power-refresh',onClick:load,disabled:!!busy||loading},loading?'读取中…':'刷新状态'),
        !open && !startBlock && (partial || notice)?h('div',{className:'sc-power-toast'+(notice?.ok?' ok':'')},
          h('span',null,notice?.text || sub),partial?h('button',{className:'sc-btn ghost',onClick:()=>setOpen(true)},'启动明细'):null,
          partial?h('button',{className:'sc-btn ghost',onClick:stop,disabled:!!busy},'停止内核'):null):null,

        open ? h('div', {
          className: 'sc-modal-mask',
          onClick: (e) => { if (e.target === e.currentTarget && !busy) setOpen(false); },
          onContextMenu: (e) => {
            e.stopPropagation();
            if (isEditableContextTarget(e.target)) return;
            e.preventDefault();
            setOpen(false);
          },
        },
          h('div', { className: 'sc-power-dialog', role: 'dialog', 'aria-modal': true, 'aria-label': '内核启动状态' },
            h('h3', null, '内核启动状态'),
            coreNotice,
            h('p',{'aria-live':'polite'},starting && powerSpinner(),starting?stageLabel:sub),
            h('div',{className:'sc-power-scroll',tabIndex:0,'aria-label':'组件、模块和反射弧明细'},
            h('ul',{className:'sc-power-parts'},...(components.length?components:['大脑','记忆','感官','表达','自主意识'].map(name=>({name,state:starting && !notice ? 'awaiting' : 'unknown'}))).map(c=>renderPart(c,c.id||c.name))),
            h('h4',null,'在轨模块与反射弧'),
            status?.orbit?.error?h('p',null,failureText(status.orbit.error,'清单待核对')):null,
            modules.length?h('ul',{className:'sc-power-parts'},...modules.map(m=>renderPart(m,m.packId))):h('p',null,!status||starting?'等待轨道回执':status.state==='stopped'?'启动时读取当前轨道':status.orbit && !status.orbit.error?'本次没有在轨模块':'轨道清单待核对'),
            notice?h('div',{className:'sc-power-msg'+(notice.ok?' ok':'')},notice.text):null),
            h('div',{className:'sc-power-actions'},
              h('button',{className:'sc-btn ghost',onClick:()=>setOpen(false)},'关闭'),
              h('button',{className:'sc-btn ghost',disabled:!!busy||loading,onClick:load},'刷新状态'),
              partial||running?h('button',{className:'sc-btn ghost',disabled:!!busy||loading,onClick:stop},'停止内核'):null,
              !running?h('button',{className:'sc-btn',disabled:!!busy||loading||!available||!draft||starting||stopping,onClick:()=>start(draft)},starting?'启动中…':partial?'重试启动':'启动全部组件'):null))) : null);
    }

    function KernelDeck(props) {
      const { onOpenNexus, onOpenGroup, reflexFace, onReflexFlip } = props;
      const [broken, setBroken] = useState(null);
      const [powerState, setPowerState] = useState('unknown');
      const left = GROUPS.filter((g) => g.position === 'left');
      const right = GROUPS.filter((g) => g.position === 'right');

      /* 布局自检：容器高度为 0 时直接报红框，不是空屏 */
      useEffect(() => {
        const check = () => {
          const el = document.querySelector('.sc-holo');
          if (!el) { setBroken('没找到 .sc-holo 容器'); return; }
          const box = frameBox(el);
          if (box.height < 120 || box.width < 120) {
            setBroken('容器尺寸异常：' + Math.round(box.width) + '×' + Math.round(box.height));
          } else {
            setBroken(null);
          }
        };
        const timer = setTimeout(check, 350);
        return () => {
          clearTimeout(timer);
        };
      }, []);

      const menu = (group, side, i) => {
        return h('button', {
          key: group.id,
          className: 'sc-menu sc-group',
          'data-system': group.id,
          disabled: !!group.pending,
          style: { '--rd': (0.08 + i * 0.08).toFixed(2) + 's' },
          onClick: () => onOpenGroup(group.id),
          title: group.pending || group.note,
        },
          h('span', { className: 'nm' }, group.name),
          h('span', { className: 'g-sub' }, group.note),
          h('span', { className: 'tick' }),
          h('span', { className: 'bar' }));
      };

      if (broken) {
        return h('div', { className: 'sc-holo' },
          h('div', {
            style: {
              position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)',
              padding: '18px 22px', border: '1px solid rgba(248,113,113,.6)', borderRadius: 10,
              background: 'rgba(30,8,12,.85)', color: '#fecaca', fontSize: 13, lineHeight: 1.7, maxWidth: 520,
            },
          },
            h('div', { style: { fontWeight: 700, letterSpacing: '.14em', marginBottom: 6 } }, '内核界面布局异常'),
            h('div', null, broken),
            h('div', { style: { marginTop: 8, color: '#fca5a5', fontSize: 11 } }, '把这句话发给开发即可定位（不是你的操作问题）')));
      }

      return h('div', { className: 'sc-holo' },
        h('div', { className: 'sc-holo-glow' }),
        h('div', { className: 'sc-autonomy' }, h(ReflexModeCard, { onOpenNexus, face: reflexFace, onFlip: onReflexFlip, refreshKey: powerState, onOpen: () => onOpenGroup('consciousness') })),
        h('button', { className: 'sc-btn ghost sc-kernel-settings', onClick: () => onOpenGroup(SETTINGS_GROUP.id) }, SETTINGS_GROUP.name),
        h('div', { className: 'sc-layout' },
          h('div', { className: 'sc-col left' }, left.map((g, i) => menu(g, 'left', i))),
          h('div', { className: 'sc-center' },
            h('div', { className: 'sc-disc' },
              h('div', { className: 'sc-disc-rings' }),
              h('div', { className: 'sc-disc-grid' }),
              h('div', { className: 'sc-sweep' }),
              h('svg', { className: 'sc-disc-svg', viewBox: '0 0 360 360', style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } },
                h('g', { opacity: '.7' }, Array.from({ length: 72 }, (_, i) => {
                  const ang = (i / 72) * Math.PI * 2;
                  const r1 = 168;
                  const r2 = i % 6 === 0 ? 176 : 172;
                  return h('line', {
                    key: 'tk' + i,
                    x1: 180 + Math.cos(ang) * r1, y1: 180 + Math.sin(ang) * r1,
                    x2: 180 + Math.cos(ang) * r2, y2: 180 + Math.sin(ang) * r2,
                    stroke: i % 6 === 0 ? 'rgba(198,240,255,.8)' : 'rgba(125,211,252,.4)',
                    strokeWidth: i % 6 === 0 ? 1.6 : 0.8,
                  });
                })),
                h('circle', { cx: 180, cy: 180, r: 148, fill: 'none', stroke: 'rgba(147,225,255,.35)', strokeWidth: 1, strokeDasharray: '2 6' }),
                h('circle', { cx: 180, cy: 180, r: 96, fill: 'none', stroke: 'rgba(147,225,255,.22)', strokeWidth: 1 })),
              h('div', { className: 'sc-disc-core' },
                h('div', { className: 'a' }, '内核'),
                h('div', { className: 'b2' }, 'KERNEL')))),
          h('div', { className: 'sc-col right' }, right.map((g, i) => menu(g, 'right', i)))),
        h('div', { className: 'sc-holo-tip' }, '自主意识 / 大脑 / 记忆 / 感官 / 表达 · 右键返回'),
        h(KernelPower, { onOpenNexus, onStatusChange: setPowerState, readHidden:props.readHidden }),
      );
    }

    /* ┢�┢� 记忆页：使用说明 / 读取方式 / 叙事双卡 / 向量索引 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    /* ───────────────────────────────────────────────────────────────
     * 记忆页（UI v0.26）
     * 数据只从同源 /surfcore-api/memory 读（FRONTEND-HANDOFF §4 契约 v1）。
     * 分层：memRequest/memApi（API）→ useMemoryLoad/Action/Job（Hooks）
     *       → MemoryPage 与各面板（组件）。不 import 内核、不读 state 文件。
     * 构建快照只做「非实时」参考，绝不冒充后端状态。
     * ─────────────────────────────────────────────────────────────── */

    const MEM_API_BASE = '/surfcore-api/memory';

    const memErr = (code, message, hint, extra) => Object.assign({ code, message, hint, retryable: false }, extra || {});
    const MEM_NOT_WIRED = /(not-wired|not-mounted|not-implemented)$/;

    const memPad2 = (n) => String(n).padStart(2, '0');
    const fmtClock = (at) => {
      const n = Number(at);
      if (!Number.isFinite(n) || !n) return '';
      const d = new Date(n);
      return memPad2(d.getHours()) + ':' + memPad2(d.getMinutes()) + ':' + memPad2(d.getSeconds());
    };
    const fmtMemAt = (at) => {
      const n = Number(at);
      if (!Number.isFinite(n) || !n) return '时间未知';
      try { return new Date(n).toLocaleString('zh-CN', { hour12: false }); } catch (error) { return String(at); }
    };
    const memModeLabel = (mode) => (mode === 'vector' ? '向量记忆' : mode === 'narrative' ? '叙事记忆' : '未知');
    const memSame = (a, b) => (typeof a === 'boolean' || typeof b === 'boolean' ? a === b : String(a) === String(b));
    const memActor = (actor) => {
      if (!actor) return '';
      if (typeof actor === 'string') return actor;
      if (typeof actor === 'object') return String(actor.name || actor.id || actor.qq || '');
      return String(actor);
    };
    const fmtBytes = (bytes) => {
      const n = Number(bytes) || 0;
      if (n <= 0) return '—';
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      let v = n;
      let i = 0;
      while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
      return (i === 0 ? String(Math.round(v)) : v.toFixed(v >= 10 ? 0 : 1)) + ' ' + units[i];
    };

    /* ── 记忆空间：纯投影数学（可单测；不依赖 DOM） ─────────────────── */
    const MEM_SPACE_LIMIT = 800;
    const memClamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));
    const memSpaceColor = (importance) => {
      const t = memClamp((Number(importance) || 0) / 100, 0, 1);
      const r = Math.round(56 + (251 - 56) * t);
      const g = Math.round(189 + (191 - 189) * t);
      const b = Math.round(248 + (36 - 248) * t);
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    };
    function memSpaceProject(point, cam, width, height) {
      const x = Number(point && point.x) || 0;
      const y = Number(point && point.y) || 0;
      const z = Number(point && point.z) || 0;
      const yaw = Number(cam && cam.yaw) || 0;
      const pitch = Number(cam && cam.pitch) || 0;
      const zoom = Math.max(0.2, Number(cam && cam.zoom) || 1);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      let X = x * cy - z * sy;
      let Z = x * sy + z * cy;
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const Y = y * cp - Z * sp;
      Z = y * sp + Z * cp;
      const focal = 2.6;
      const persp = focal / (focal + Z);
      const base = Math.min(width, height) * 0.38 * zoom;
      return {
        sx: width / 2 + X * base * persp,
        sy: height / 2 - Y * base * persp,
        depth: Z,
        scale: persp,
      };
    }
    function memSpaceLayout(points, cam, width, height) {
      const list = Array.isArray(points) ? points : [];
      return list.map((point) => Object.assign({ point }, memSpaceProject(point, cam, width, height)))
        .sort((a, b) => b.depth - a.depth);   // 远的先画，近的后画
    }

    const MEM_MODEL_STATUS = { installed: '已安装', 'not-installed': '未安装', running: '运行中', starting: '正在启动', stopping: '正在停止', failed: '进程已退出', unknown: '状态未知', ready: '测试可用', error: '测试失败' };
    const MEM_PROVIDER_STATUS = { ready: '就绪', 'no-index': '已配置 · 未建索引', unconfigured: '未配置', error: '错误', unknown: '状态未知' };
    const MEM_GROUP_LABEL = { basic: '基础', advanced: '进阶', experiment: '实验' };
    const MEM_PROVIDER_TABS = [
      { id: 'siliconflow', name: '硅基流动', ids: ['siliconflow'], names: ['硅基流动'] },
      { id: 'zhipu', name: '智谱', ids: ['zhipu'], names: ['智谱'] },
      { id: 'dashscope', name: '百炼', ids: ['dashscope', 'alibaba', 'bailian'], names: ['百炼', '阿里云'] },
      { id: 'openai', name: 'OpenAI', ids: ['openai'], names: ['openai'] },
    ];
    const MEM_JOB_RUNNING = ['running', 'queued', 'pending', 'starting', 'downloading', 'extracting', 'verifying'];

    /* ── API 层：唯一出口，统一信封/超时/取消/错误归一 ───────────────── */
    async function memRequest(path, options) {
      const opt = options || {};
      const base = opt.base || MEM_API_BASE, domain = opt.domain || 'memory', label = opt.label || '记忆';
      const method = opt.method || 'GET';
      const timeoutMs = opt.timeoutMs === 0 ? 0 : Number(opt.timeoutMs) || 12000;
      if (typeof fetch !== 'function') {
        return { ok: false, error: memErr('ui.no-fetch', '当前环境没有 fetch，读不了' + label + '接口', '在 DSH Web 面板里打开；不要用构建快照当数据', { retryable: false }) };
      }
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      let timedOut = false;
      const timer = opt.timeoutMs === 0 ? null : setTimeout(() => {
        timedOut = true;
        try { if (ctrl) ctrl.abort(); } catch (error) { /* 已中止 */ }
      }, timeoutMs);
      const outer = opt.signal;
      const relay = () => { try { if (ctrl) ctrl.abort(); } catch (error) { /* 已中止 */ } };
      if (outer) {
        if (outer.aborted) relay();
        else if (typeof outer.addEventListener === 'function') outer.addEventListener('abort', relay);
      }
      let res = null;
      let netErr = null;
      let text = '';
      try {
        res = await fetch(base + path, {
          method,
          credentials: 'same-origin',
          headers: opt.form && opt.toolReceipt && base==='/surfcore-api/packs' && path.startsWith('/install-tool-zip?')
            ? { 'x-surfcore-tool-receipt': opt.toolReceipt }
            : opt.form || opt.body === undefined ? undefined : { 'content-type': 'application/json' },
          body: opt.form ? opt.form : (opt.body === undefined ? undefined : JSON.stringify(opt.body)),
          signal: ctrl ? ctrl.signal : undefined,
        });
        text = await res.text();
      } catch (error) {
        netErr = error;
      }
      clearTimeout(timer);
      if (outer && typeof outer.removeEventListener === 'function') outer.removeEventListener('abort', relay);

      if (netErr || timedOut || (outer && outer.aborted)) {
        if (outer && outer.aborted) return { ok: false, aborted: true, error: memErr('ui.aborted', '请求已取消', '', { retryable: true }) };
        if (timedOut) return { ok: false, error: memErr('ui.timeout', '请求超时（' + Math.round(timeoutMs / 1000) + 's）', '后端可能没响应；稍后重试', { retryable: true, unknown: true }) };
        return { ok: false, error: memErr('ui.network', '连不上' + label + '接口', '确认 DSH Host 与 surfcore 后端在线，然后重试', { retryable: true, unknown: true }) };
      }

      let payload = null;
      try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = null; }

      if (!payload || typeof payload !== 'object') {
        const missing = res.status === 404 || res.status === 501;
        return {
          ok: false,
          status: res.status,
          error: memErr(
            missing ? domain + '.api-not-mounted' : domain + '.api-not-json',
            missing ? label + '接口还没挂载（HTTP ' + res.status + '）' : '接口返回的不是 JSON（HTTP ' + res.status + '）',
            missing ? '重新加载后端并刷新页面后重试' : '接口响应无法确认；请刷新核对实际状态',
            { retryable: true, notWired: domain === 'lexicon' ? missing : true, unknown: domain === 'lexicon' && !missing },
          ),
        };
      }
      if (payload.ok === true) {
        const data = payload.data !== undefined ? payload.data : null;
        return { ok: true, status: res.status, data, raw: data === null ? payload : null };
      }
      const e = payload.error && typeof payload.error === 'object' ? payload.error : {};
      const code = String(e.code || ('http.' + res.status));
      const notWired = res.status === 501 || MEM_NOT_WIRED.test(code);
      return {
        ok: false,
        status: res.status,
        ...(opt.keepErrorPayload ? { raw: payload } : {}),
        error: {
          code,
          message: String(e.message || ('接口失败（HTTP ' + res.status + '）')),
          hint: String(e.hint || '稍后重试；持续失败请把 code 反馈给后端'),
          retryable: e.retryable === true,
          notWired,
          unknown: domain === 'lexicon' && res.status >= 500 && !/^lexicon\.(kernel.stopped|readonly|save.failed)$/.test(code),
        },
      };
    }

    // Desktop dialogs may stay open for minutes. Only short requests cross the host bridge.
    async function requestNativeWindow(path, options, controller) {
      const ticket=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      const route=path+'?window='+ticket;
      const {signal}=controller;
      const cancel=()=>memRequest(route,{...options,method:'POST',body:{cancel:true}});
      controller.cancelWindow=cancel;
      signal.addEventListener('abort',cancel,{once:true});
      const pause=()=>new Promise(resolve=>{
        const finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',finish);resolve();};
        const timer=setTimeout(finish,800);
        signal.addEventListener('abort',finish,{once:true});
      });
      try {
        let reply=await memRequest(route,{...options,method:'POST',body:{},signal});
        while (reply.ok && reply.data?.waiting===true && !signal.aborted) {
          await pause();
          if (!signal.aborted && !document.hidden) reply=await memRequest(route,{...options,signal});
        }
        if (!reply.ok && !signal.aborted) void cancel();
        return reply;
      } finally {signal.removeEventListener('abort',cancel);controller.cancelWindow=null;}
    }
    function useModelPathPicker() {
      const active = useRef(null);
      useEffect(() => () => { active.current?.abort(); active.current = null; }, []);
      return async options => {
        if (active.current) return { ok: false, cancelled: true };
        const controller = new AbortController();
        active.current = controller;
        try { return await browseLocalPath(options, requestNativeWindow, controller); }
        finally { if (active.current === controller) active.current = null; }
      };
    }
    const memApi = {
      overview: (signal) => memRequest('/overview', { signal }),
      settings: (signal) => memRequest('/settings', { signal }),
      narrative: (query, signal) => {
        const q = query || {};
        const parts = ['tab=' + encodeURIComponent(q.tab || 'decay'), 'limit=' + encodeURIComponent(String(q.limit || 50))];
        if (q.q) parts.push('q=' + encodeURIComponent(q.q));
        if (q.cursor) parts.push('cursor=' + encodeURIComponent(q.cursor));
        return memRequest('/narrative?' + parts.join('&'), { signal });
      },
      library: (query, signal) => {
        const q = query || {};
        const parts = ['limit=' + encodeURIComponent(String(q.limit || 20))];
        if (q.q) parts.push('q=' + encodeURIComponent(q.q));
        if (q.cursor) parts.push('cursor=' + encodeURIComponent(q.cursor));
        return memRequest('/library?' + parts.join('&'), { signal });
      },
      vectorSpace: (query, signal) => {
        const q = query || {};
        if (!q.modelSpace) {
          return Promise.resolve({
            ok: false,
            error: memErr('ui.invalid-input', '没有选择模型空间', '先选一个已建索引的模型，再点「查看空间」', { retryable: false }),
          });
        }
        const parts = [
          'modelSpace=' + encodeURIComponent(String(q.modelSpace)),
          'limit=' + encodeURIComponent(String(q.limit || 800)),
        ];
        return memRequest('/vector/space?' + parts.join('&'), { signal });
      },
      vectorStatus: (signal) => memRequest('/vector/status', { signal }),
      detachModel: (input) => memRequest('/models/detach', { method: 'POST', body: input }),
      vectorModels: (signal) => memRequest('/vector/models', { signal }),
      setMode: (mode) => memRequest('/mode', { method: 'POST', body: { mode } }),
      setVectorConfig: (config) => memRequest('/vector/config', { method: 'POST', body: config }),
      maintain: (limit, modelSpace) => memRequest('/vector/maintain', { method: 'POST', body: { limit, modelSpace } }),
      rebuild: (target) => memRequest('/vector/rebuild', {
        method: 'POST',
        body: Array.isArray(target) && target.length > 1 ? { modelSpaces: target } : { modelSpace: Array.isArray(target) ? target[0] : target },
      }),
      job: (id, signal) => memRequest('/jobs/' + encodeURIComponent(id), { signal }),
      jobs: (signal) => memRequest('/jobs', { signal }),
      importModel: (file, kind) => {
        if (typeof FormData !== 'function') {
          return Promise.resolve({ ok: false, error: memErr('ui.no-formdata', '当前环境不支持文件上传', '换浏览器或升级 DSH 后重试', { retryable: false }) });
        }
        const form = new FormData();
        form.append('file', file);
        form.append('kind', kind);
        return memRequest('/models/import', { method: 'POST', form, timeoutMs: 120000 });
      },
      enableRuntime: (enabled) => memRequest('/runtime/enable', { method: 'POST', body: { enabled } }),
      importDirectory: (sourceDir, kind) => memRequest('/models/import', { method: 'POST', body: { sourceDir, ...(kind ? { kind } : {}) } }),
      importArchive: async (sourceZip, kind) => {
        const result = await memRequest('/models/import', { method: 'POST', body: { sourceZip, ...(kind ? { kind } : {}) } });
        if (result.ok && (typeof result.data?.jobId !== 'string' || !result.data.jobId || !['running', 'done', 'failed'].includes(result.data.state))) {
          return { ok: false, error: memErr('memory.import.response', '导入请求结果未知', '刷新后台任务和模型列表核对，不要重复提交', { unknown: true, retryable: true }) };
        }
        return result;
      },
      saveProvider: (id, config) => memRequest('/providers/' + encodeURIComponent(id) + '/config', { method: 'POST', body: config }),
      testProvider: (id) => memRequest('/providers/' + encodeURIComponent(id) + '/test', { method: 'POST', body: {}, timeoutMs: 30000 }),
    };

    function memJobError(raw) {
      if (typeof raw === 'string' && raw) return memErr('memory.job-failed', raw, '看后端日志；点刷新确认当前状态', { retryable: false });
      if (raw && typeof raw === 'object') {
        return {
          code: String(raw.code || 'memory.job-failed'),
          message: String(raw.message || '任务失败'),
          hint: String(raw.hint || '点刷新确认当前状态'),
          retryable: raw.retryable === true,
        };
      }
      return memErr('memory.job-failed', '任务失败（后端没给原因）', '看后端日志；点刷新确认当前状态', { retryable: false });
    }

    /* ── Hooks：读取 / 动作 / job 轮询 ───────────────────────────────── */
    function useMemoryLoad(load, deps, options) {
      const opt = options || {};
      const enabled = opt.enabled !== false;
      const [state, setState] = useState({ phase: enabled ? 'loading' : 'idle', data: null, error: null, at: 0 });
      const loadRef = useRef(load);
      loadRef.current = load;
      const dataRef = useRef(state.data);
      dataRef.current = state.data;
      const genRef = useRef(0);
      const abortRef = useRef(null);
      const aliveRef = useRef(true);
      const busyRef = useRef(false);

      useEffect(() => {
        aliveRef.current = true;
        return () => {
          aliveRef.current = false;
          genRef.current += 1;
          if (abortRef.current) { try { abortRef.current.abort(); } catch (error) { /* 已中止 */ } }
        };
      }, []);

      const execute = (cursor, append) => {
        if (!enabled) return Promise.resolve(null);
        if (busyRef.current) return Promise.resolve(null);
        busyRef.current = true;
        const gen = genRef.current + 1;
        genRef.current = gen;
        if (abortRef.current) { try { abortRef.current.abort(); } catch (error) { /* 已中止 */ } }
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        abortRef.current = ctrl;
        setState((prev) => ({ phase: append && prev.data ? 'loading-more' : 'loading', data: prev.data, error: null, at: prev.at }));
        const finish = (res) => {
          if (!aliveRef.current || gen !== genRef.current) return res;
          busyRef.current = false;
          if (!res || res.aborted) return res;
          if (res.ok) {
            const incoming = res.data;
            const previous = dataRef.current;
            const merged = append && previous && Array.isArray(previous.items) && incoming && Array.isArray(incoming.items)
              ? Object.assign({}, incoming, { items: previous.items.concat(incoming.items) })
              : incoming;
            const count = merged && Array.isArray(merged.items) ? merged.items.length : (merged ? 1 : 0);
            dataRef.current = merged || null;
            setState({ phase: count ? 'ready' : 'empty', data: merged || null, error: null, at: Date.now() });
          } else {
            const err = res.error || memErr('ui.unknown', '读取失败', '重试；持续失败请反馈', { retryable: true });
            const phase = err.notWired ? 'unavailable' : (err.unknown ? 'unknown' : 'failed');
            setState((prev) => ({ phase, data: prev.data, error: err, at: Date.now() }));
          }
          return res;
        };
        const failed = (error) => finish({
          ok: false,
          error: memErr('ui.loader-exception', String((error && error.message) || error || '读取异常'), '重试；持续失败请反馈', { retryable: true }),
        });
        try { return Promise.resolve(loadRef.current(ctrl ? ctrl.signal : null, cursor || null)).then(finish, failed); }
        catch (error) { return Promise.resolve(failed(error)); }
      };

      useEffect(() => {
        dataRef.current = null;
        setState({ phase: enabled ? 'loading' : 'idle', data: null, error: null, at: 0 });
        if (!enabled) {
          return undefined;
        }
        execute(null);
        return () => {
          genRef.current += 1;
          busyRef.current = false;
          if (abortRef.current) { try { abortRef.current.abort(); } catch (error) { /* 已中止 */ } }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [enabled].concat(deps));

      return {
        phase: state.phase,
        data: state.data,
        error: state.error,
        at: state.at,
        reload: () => execute(null),
        loadMore: () => {
          const cursor = dataRef.current && dataRef.current.nextCursor;
          if (!cursor) return Promise.resolve(null);
          return execute(cursor, true);
        },
      };
    }

    function useMemoryAction() {
      const [state, setState] = useState({ phase: 'idle', error: null, label: '', at: 0, data: null, raw: null });
      const aliveRef = useRef(true);
      const busyRef = useRef(false);
      useEffect(() => () => { aliveRef.current = false; }, []);

      const run = (label, fn) => {
        if (busyRef.current) return Promise.resolve(null);
        busyRef.current = true;
        setState({ phase: 'submitting', error: null, label: label || '', at: Date.now(), data: null, raw: null });
        let task;
        try {
          task = Promise.resolve(fn());
        } catch (error) {
          task = Promise.resolve({ ok: false, error: memErr('ui.action-exception', String((error && error.message) || error), '重试；持续失败请反馈', { retryable: true }) });
        }
        return task.then((res) => {
          busyRef.current = false;
          if (!aliveRef.current) return res;
          if (!res) {
            setState({ phase: 'failed', error: memErr('ui.empty-result', '动作没有返回结果', '重试；持续失败请反馈', { retryable: true }), label: label || '', at: Date.now(), data: null, raw: null });
            return res;
          }
          if (res.ok) {
            setState({ phase: 'success', error: null, label: label || '', at: Date.now(), data: res.data || null, raw: res.raw || null });
            return res;
          }
          if (res.aborted) {
            setState({ phase: 'idle', error: null, label: '', at: 0, data: null, raw: null });
            return res;
          }
          const err = res.error || memErr('ui.unknown', '动作失败', '重试；持续失败请反馈', { retryable: true });
          setState({ phase: err.unknown ? 'unknown' : 'failed', error: err, label: label || '', at: Date.now(), data: null, raw: null });
          return res;
        }, (error) => {
          busyRef.current = false;
          if (!aliveRef.current) return null;
          setState({ phase: 'failed', error: memErr('ui.action-exception', String((error && error.message) || error), '重试；持续失败请反馈', { retryable: true }), label: label || '', at: Date.now(), data: null, raw: null });
          return null;
        });
      };

      return {
        phase: state.phase,
        error: state.error,
        label: state.label,
        at: state.at,
        data: state.data,
        raw: state.raw,
        busy: state.phase === 'submitting',
        run,
        reset: () => { if (!busyRef.current) setState({ phase: 'idle', error: null, label: '', at: 0, data: null, raw: null }); },
      };
    }

    function useMemoryJob(jobId, onSettled, api) {
      const [state, setState] = useState({ phase: jobId ? 'running' : 'idle', job: null, error: null, at: 0 });
      const settledRef = useRef(onSettled);
      settledRef.current = onSettled;
      const apiRef = useRef(api || memApi);
      apiRef.current = api || memApi;

      useEffect(() => {
        if (!jobId) {
          setState({ phase: 'idle', job: null, error: null, at: 0 });
          return undefined;
        }
        let stopped = false;
        let timer = 0;
        let failures = 0;
        setState({ phase: 'running', job: null, error: null, at: Date.now() });
        const clear = () => { if (timer) { clearTimeout(timer); timer = 0; } };
        const schedule = (ms) => { clear(); if (stopped) return; timer = setTimeout(tick, ms); };
        const fail = (error) => {
          failures += 1;
          if (failures >= 4) {
            setState({
              phase: 'unknown',
              job: null,
              error: error || memErr('ui.job-unknown', '连续多次读不到任务状态', '点刷新状态确认；任务可能仍在后端运行', { retryable: true, unknown: true }),
              at: Date.now(),
            });
            return;
          }
          schedule(Math.min(8000, 1200 + failures * 1800));
        };
        function tick() {
          if (stopped) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          apiRef.current.job(jobId).then((res) => {
            if (stopped) return;
            if (res && res.ok) {
              failures = 0;
              const job = res.data || {};
              const st = String(job.state || '').toLowerCase();
              if (st === 'done' || st === 'success') {
                setState({ phase: 'done', job, error: null, at: Date.now() });
                if (settledRef.current) settledRef.current('done', job);
                return;
              }
              if (st === 'failed' || st === 'error' || st === 'cancelled' || st === 'canceled') {
                setState({ phase: 'failed', job, error: memJobError(job.error), at: Date.now() });
                if (settledRef.current) settledRef.current('failed', job);
                return;
              }
              if (MEM_JOB_RUNNING.indexOf(st) < 0) {
                // 旧 job 实现用 error/其它状态；认不出的状态不能当 running 一直轮询
                setState({
                  phase: 'unknown',
                  job,
                  error: memErr('memory.job-state-unknown', '后端返回了未知任务状态：' + (st || '（空）'), '点刷新状态确认；任务可能仍在后端运行', { retryable: true, unknown: true }),
                  at: Date.now(),
                });
                return;
              }
              setState({ phase: 'running', job, error: null, at: Date.now() });
              schedule(2000);
              return;
            }
            if (res && res.error && res.error.notWired) {
              setState({ phase: 'unavailable', job: null, error: res.error, at: Date.now() });
              return;
            }
            fail(res && res.error);
          }, (error) => {
            if (stopped) return;
            fail(memErr('ui.job-network', String((error && error.message) || error || '轮询失败'), '检查后端后刷新状态', { retryable: true, unknown: true }));
          });
        }
        const onVis = () => {
          if (stopped) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { clear(); return; }
          schedule(300);
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVis);
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') schedule(500);
        return () => {
          stopped = true;
          clear();
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', onVis);
        };
      }, [jobId]);

      return state;
    }

    /* 全局任务快照：属于壳，跨页面存在；后台工作不依赖此轮询。 */
    function useBackgroundTasks(api, domain = 'memory') {
      const [state, setState] = useState({ phase: 'loading', items: [], error: null, at: 0 });
      const [revision, setRevision] = useState(0);
      const apiRef = useRef(api); apiRef.current = api;
      useEffect(() => {
        let stopped = false; let timer = null; let controller = null; let generation = 0;
        const clear = () => { if (timer !== null) clearTimeout(timer); timer = null; };
        const schedule = () => { clear(); if (!stopped && document.visibilityState !== 'hidden') timer = setTimeout(tick, 2000); };
        async function tick() {
          if (stopped || document.visibilityState === 'hidden') return;
          const token = ++generation;
          controller?.abort(); controller = new AbortController();
          try {
            const result = await apiRef.current.jobs(controller.signal);
            if (stopped || token !== generation) return;
            if (result?.ok && Array.isArray(result.data?.items)) {
              setState((old) => {
                const items = result.data.items;
                const running = (item) => ['queued', 'running', 'cancel_requested'].includes(item.state);
                const lost = old.items.find((item) => running(item) && !items.some((next) => next.jobId === item.jobId));
                if (!items.some(running) && (lost || (old.error?.code === domain + '.job-missing' && !items.length))) {
                  return { phase: 'unknown', items: old.items.map((item) => ({ ...item, state: 'unknown' })),
                    error: memErr(domain + '.job-missing', '原后台任务已不在当前进程中', domain === 'memory' ? '后端可能已重启；已保存索引保留，刷新确认当前任务后再操作' : '刷新任务与模型状态，检查恢复标记；不要把旧进度当成已安装', { retryable: true, unknown: true }), at: Date.now() };
                }
                return { phase: 'ready', items, error: null, at: Date.now() };
              });
            } else {
              const error = result?.error || memErr('memory.jobs.invalid', '后台任务状态没有读到', '刷新状态重试；后端任务可能仍在运行', { retryable: true, unknown: true });
              setState((old) => ({ ...old, phase: 'unknown', error, at: Date.now() }));
            }
          } catch {
            if (stopped || token !== generation) return;
            setState((old) => ({ ...old, phase: 'unknown', error: memErr('memory.jobs.network', '后台任务连接中断', '刷新确认；不会因此停止后端任务', { retryable: true, unknown: true }), at: Date.now() }));
          }
          if (!stopped && token === generation) schedule();
        }
        const onVisibility = () => {
          clear(); generation += 1; controller?.abort();
          if (document.visibilityState !== 'hidden') tick();
        };
        document.addEventListener?.('visibilitychange', onVisibility);
        tick();
        return () => { stopped = true; generation += 1; clear(); controller?.abort(); document.removeEventListener?.('visibilitychange', onVisibility); };
      }, [revision]);
      return { ...state, reload: () => { setState((old) => ({ ...old, phase: 'loading', ...(old.error?.code === domain + '.job-missing' ? { items: [], error: null } : {}) })); setRevision((value) => value + 1); } };
    }
    function useMemoryTasks(api = memApi) { return useBackgroundTasks(api, 'memory'); }
    function useVoiceTasks(api = voiceControlApi) { return useBackgroundTasks(api, 'voice-import'); }

    function VoiceTaskDock({ tasks, api = voiceControlApi }) {
      const [collapsed, setCollapsed] = useState(false);
      const [dismissed, setDismissed] = useState('');
      const action = useMemoryAction();
      const current = tasks.items.find((item) => ['queued','running','cancel_requested'].includes(item.state)) || tasks.items[0];
      if (!current || (current.jobId === dismissed && ['done','failed','cancelled'].includes(current.state) && tasks.phase === 'ready')) return null;
      const state = tasks.phase === 'unknown' || tasks.phase === 'loading' ? 'unknown' : current.state;
      const active = ['queued','running','cancel_requested'].includes(state);
      const stage = ({ checking:'检查源包',extracting:'解压模型包',copying:'复制模型文件',verifying:'校验暂存文件',flushing:'保存到磁盘',committing:'完成替换与登记',done:'已完成' })[current.stage] || '准备导入';
      const label = ({ queued:'等待开始',running:stage,cancel_requested:'正在取消并保留原模型',done:'导入完成',cancelled:'已取消',failed:'导入失败',unknown:'结果尚未确认' })[state] || '状态未知';
      const elapsed = Math.max(0, Math.floor(((current.finishedAt || tasks.at || Date.now()) - current.startedAt) / 1000));
      const error = tasks.error || current.error;
      const cancel = () => action.run('取消导入', () => api.cancelImport({ jobId: current.jobId })).then(() => tasks.reload());
      return h('aside', { className:'sc-memory-task-dock', 'aria-label':'语音导入后台任务', onContextMenu:(e)=>e.stopPropagation() },
        h('div',{className:'sc-mem-card-hd'},h('b',null,'导入 · '+(current.label || '语音模型')),
          h('button',{className:'sc-btn ghost',onClick:()=>setCollapsed(!collapsed)},collapsed?'展开':'收起'),
          !active && state !== 'unknown' ? h('button',{className:'sc-btn ghost',onClick:()=>setDismissed(current.jobId)},'关闭'):null),
        h('div',null,label),
        !collapsed ? h('div',null,
          active ? h('div',{className:'hint'},'已用 '+elapsed+' 秒 · 可以继续使用其他页面'):null,
          active && current.total > 0 ? h('progress',{max:current.total,value:Math.min(current.progress,current.total),style:{width:'100%'}}):null,
          active && current.progress > 0 ? h('div',{className:'hint'},'本阶段已处理 '+(current.progress/1048576).toFixed(1)+' MB'+(current.total>0?' / '+(current.total/1048576).toFixed(1)+' MB':'')):null,
          active && current.stage === 'committing' ? h('div',{className:'hint'},'正在安全提交，此时不能取消，请等待完成。'):null,
          error ? h(MemErrorBlock,{phase:state==='unknown'?'unknown':'failed',error,compact:true}):null,
          current.result?.warning ? h('div',{className:'sc-voicec-warn'},current.result.warning.message+' · '+current.result.warning.hint):null,
          current.result?.sourceDeleteError ? h('div',{className:'hint'},'模型已安装，源包删除未完成；源包仍保留。'):null,
          current.result?.sourceDeleted ? h('div',{className:'hint'},'模型已安装，原ZIP已按选项删除。'):null,
          current.targetDir ? h('details',null,h('summary',null,'安装位置'),h('div',{className:'hint',style:{overflowWrap:'anywhere'}},current.targetDir)):null,
          action.error ? h(MemErrorBlock,{phase:action.phase,error:action.error,compact:true}):null,
          h('div',{className:'row'},
            active && current.cancellable ? h('button',{className:'sc-btn ghost',disabled:action.busy,onClick:cancel},action.busy?'提交取消…':'取消导入'):null,
            h('button',{className:'sc-btn ghost',onClick:tasks.reload},'刷新状态'))):null);
    }

    function MemoryTaskDock({ tasks }) {
      const [collapsed, setCollapsed] = useState(false);
      const [dismissed, setDismissed] = useState('');
      const current = tasks.items.find((item) => item.state === 'running') || tasks.items[0];
      if (!current && tasks.phase !== 'unknown') return null;
      if (current?.jobId === dismissed && current.state !== 'running' && tasks.phase !== 'unknown') return null;
      const phase = tasks.phase === 'unknown' ? 'unknown' : current?.state === 'running' ? 'running' : current?.state === 'done' ? 'done' : 'failed';
      const label = ({ maintain: '建立记忆索引', rebuild: '重新建立索引', 'auto-index': '自动更新记忆索引', runtime: '本地模型', import: '导入模型' })[current?.kind] || '记忆后台任务';
      return h('aside', { className: 'sc-memory-task-dock', 'aria-label': '记忆后台任务', onContextMenu: (event) => event.stopPropagation() },
        h('div', { className: 'sc-mem-card-hd' }, h('b', null, label),
          h('button', { className: 'sc-btn ghost', onClick: () => setCollapsed(!collapsed) }, collapsed ? '展开' : '收起'),
          current && phase === 'done' ? h('button', { className: 'sc-btn ghost', onClick: () => setDismissed(current.jobId) }, '关闭') : null),
        collapsed ? h('div', { className: 'hint' }, phase === 'running' ? '后台处理中 · 可以继续使用其他页面' : phase === 'done' ? '已完成' : phase === 'unknown' ? '状态未知，请展开查看' : '任务未完成，请展开查看')
          : h(MemJobBar, { state: { phase, job: current, error: tasks.error || memJobError(current?.error), at: current?.finishedAt || tasks.at }, label, onRetry: tasks.reload }));
    }

    /* 语音安装/导入进度：只在有活动任务且页面可见时轮询；无 setInterval。 */
    function useVoicePoll(active, reload) {
      const reloadRef = useRef(reload);
      reloadRef.current = reload;
      useEffect(() => {
        if (!active) return undefined;
        let stopped = false;
        let timer = null;
        let failures = 0;
        const schedule = (ms) => {
          if (stopped) return;
          timer = setTimeout(tick, ms);
        };
        function tick() {
          if (stopped) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            schedule(2000);
            return;
          }
          Promise.resolve(reloadRef.current()).then(() => { failures = 0; }, () => { failures += 1; }).then(() => {
            if (!stopped) schedule(Math.min(8000, 2000 + failures * 1200));
          });
        }
        const onVis = () => {
          if (stopped) return;
          if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
            try { reloadRef.current(); } catch (error) { /* 忽略 */ }
          }
        };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVis);
        schedule(1500);
        return () => {
          stopped = true;
          if (timer) clearTimeout(timer);
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', onVis);
        };
      }, [active]);
    }

    /* ── 通用小件 ─────────────────────────────────────────────────── */
    function MemSource(props) {
      const phase = props.phase || 'loading';
      const tone = phase === 'ready' || phase === 'empty' ? 'ok'
        : phase === 'unavailable' ? 'off'
          : (phase === 'unknown' || phase === 'failed') ? 'warn' : '';
      const label = phase === 'ready' ? '实时接口'
        : phase === 'empty' ? '实时接口（空）'
          : phase === 'unavailable' ? '后端待接入'
            : phase === 'unknown' ? '状态未知'
              : phase === 'failed' ? '读取失败' : '读取中';
      const time = (phase === 'ready' || phase === 'empty') && props.at ? ' · ' + fmtClock(props.at) : '';
      return h('span', {
        className: 'sc-mem-source' + (tone ? ' ' + tone : ''),
        title: props.note ? '数据来源：' + props.note : '数据来源：/surfcore-api/memory',
      }, h('i'), label + time);
    }

    const MEMORY_START_GUIDE = '请返回内核页，点击「启动内核」。启动成功后回到这里刷新。';
    function MemErrorBlock(props) {
      const phase = props.phase || 'failed';
      const e = props.error || {};
      const memoryStopped = e.code === 'memory.kernel.stopped';
      const title = memoryStopped ? '记忆尚未启动' : phase === 'unavailable' ? '后端待接入'
        : phase === 'warning' ? '索引已保存，仍有提示'
        : phase === 'unknown' ? '状态未知'
          : phase === 'empty' ? '没有数据' : '请求失败';
      const cls = phase === 'unavailable' || phase === 'empty' ? 'off' : memoryStopped || phase === 'unknown' || phase === 'warning' ? 'unknown' : 'err';
      return h('div', { className: 'sc-mem-state ' + cls + (props.compact ? ' compact' : '') },
        h('div', { className: 'ttl' }, title),
        h('div', { className: 'msg' }, e.message || (phase === 'empty' ? '接口成功，但没返回数据。' : '没有拿到错误详情')),
        h('div', { className: 'meta' },
          e.code ? h('code', null, e.code) : null,
          memoryStopped || e.hint ? h('span', null, memoryStopped ? MEMORY_START_GUIDE : e.hint) : null),
        props.onRetry ? h('button', { className: 'sc-btn ghost', onClick: props.onRetry }, memoryStopped ? '启动后刷新' : props.retryLabel || (phase === 'unavailable' ? '重试接入' : '重试')) : null);
    }

    function MemLoading(props) {
      return h('div', { className: 'sc-mem-state loading' }, h('span', { className: 'sc-spin' }), (props && props.label) || '正在读取…');
    }

    function MemEmpty(props) {
      return h('div', { className: 'sc-mem-empty' }, props.children);
    }

    function MemPill(props) {
      return h('span', { className: 'sc-mem-pill' + (props.tone ? ' ' + props.tone : '') }, props.children);
    }

    function MemJobBar(props) {
      const state = props.state || { phase: 'idle' };
      if (!state || state.phase === 'idle') return null;
      const label = props.label || '任务';
      if (state.phase === 'running') {
        const job = state.job || {};
        const total = Number(job.total) || 0;
        const done = Number(job.progress) || 0;
        // 后端 mem job 只在完成时把 progress 置 100；0 不能画成 0% 的“卡住”
        const reported = total > 0;
        const pct = reported ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : null;
        return h('div', { className: 'sc-mem-job' },
          h('div', { className: 'hd' }, h('b', null, label + ' · 运行中'), h('span', null, reported ? (job.kind === 'import' && ['extracting', 'verifying'].includes(job.stage) ? fmtBytes(done) + ' / ' + fmtBytes(total) : done + ' / ' + total) : '进度未知（后端未上报）')),
          h('div', { className: 'bar' }, h('i', { style: pct === null ? { width: '38%', animation: 'sc-job-slide 1.4s ease-in-out infinite alternate' } : { width: pct + '%' } })),
          h('div', { className: 'ft' }, (job.modelName ? job.modelName + ' · ' : '') + (({ preparing: '正在准备模型', encoding: '正在处理记忆', releasing: '正在释放临时模型', checking: '正在检查模型包', extracting: '正在解压模型包', verifying: '正在校验模型文件', registering: '正在登记模型' })[job.stage] || '正在处理') + '；切换页面不影响后台任务'));
      }
      if (state.phase === 'done') {
        const warning = state.job && state.job.result && state.job.result.warning;
        return h('div', { className: 'sc-mem-job done' },
          h('div', { className: 'hd' }, h('b', null, label + ' · 完成'), h('span', null, fmtClock(state.at))),
          h('div', { className: 'ft' }, state.job?.kind === 'import' ? '模型已导入。原文件保留；当前选用模型和已有索引不变。' : '后台任务已完成。新记忆会自动继续建立索引。'),
          warning ? h(MemErrorBlock, { phase: 'warning', error: warning, compact: true }) : null);
      }
      const phase = state.phase === 'unavailable' ? 'unavailable' : state.phase === 'unknown' ? 'unknown' : 'failed';
      return h(MemErrorBlock, { phase, error: state.error, compact: true, retryLabel: '刷新状态', onRetry: props.onRetry });
    }

    /* ── 使用说明：向量记忆 / 叙事记忆 ─────────────────────────────── */
    function MemoryGuidePage(props) {
      const reportVisible = props.onGuideVisible;
      useEffect(() => {
        if (!reportVisible) return;
        reportVisible(true);
        return () => reportVisible(false);
      }, [reportVisible]);
      const onBack = typeof props.onBack === 'function' ? props.onBack : () => {};
      return h('div', {className:'sc-page sc-guide',onContextMenu:e=>{e.preventDefault();e.stopPropagation();onBack();}},
        h('h2',null,'向量记忆使用说明'),
        h(ModelResourceEntry),
        h('p',null,'普通记忆保存原件和分析，世界观保存从中学到的规律。不同平台使用同一人格的记忆。'),
        h('p',null,'每条记忆带来源平台、公开或私聊场合以及模块补充的标签。召回会核对当前受众，规律沿用所有来源的可见范围。'),
        h('p',null,'到向量记忆的总配置选择嵌入模型并建立索引。索引状态显示已编码和待编码数量。'),
        h('button',{className:'sc-backlink',onClick:onBack},'← 返回记忆'));
    }

    /* ── 来源标签（UI 翻译 sourceId；颜色/符号都来自 source.js 映射） ── */
    function MemSourceTag(props) {
      const meta = sourceMeta(props.raw);
      return h('span', {
        className: 'sc-src',
        style: {
          color: meta.color,
          borderColor: meta.color + '66',
          background: meta.color + '18',
        },
        title: '来源：' + meta.label,
      }, h('i', { 'aria-hidden': true }, meta.glyph), meta.label);
    }

    /* ── 单条记忆（叙事列表与快照共用一个渲染，避免两处字段漂移） ───── */
    function MemRecordRow(props) {
      const r = props.record || {};
      const label = props.label || '';
      const rawSource = r.sourceId || r.platform || r.channel;
      return h('div', { className: 'sc-mem-item' },
        h('div', { className: 'txt' }, r.text || '（空文本）'),
        h('div', { className: 'meta' },
          h('span', null, fmtMemAt(r.at)),
          h(MemSourceTag, { raw: rawSource }),
          r.kind ? h('span', null, String(r.kind)) : null,
          memActor(r.actor) ? h('span', null, memActor(r.actor)) : null,
          r.score != null && Number.isFinite(Number(r.score)) ? h('span', { className: 'imp' }, '相似度 ' + Number(r.score).toFixed(3)) : null,
          r.importance != null ? h('span', { className: 'imp' }, '重要度 ' + String(r.importance)) : null,
          r.initial ? h('span', null, '最初') : null,
          r.pinned ? h('span', null, '置顶') : null,
          label ? h('span', null, label) : null));
    }

    /* ── 记忆接口不可用时只给重试入口；用户数据不随静态 UI 打包 ─── */
    function MemorySnapshotNote(props) {
      return h('div', { className: 'sc-mem-snapshot' },
        h('div', { className: 'hd' }, h('b', null, '记忆状态暂时读不到'),
          props.onRetry ? h('button', { className: 'sc-btn ghost', onClick: props.onRetry }, '重试接口') : null),
        h('div', { className: 'hint' }, '为保护隐私，插件文件不会内嵌记忆正文；确认后端已启动，再重试读取。'));
    }

    /* ── 读取方式弹窗：只改读取，两套都存储 ─────────────────────────── */
    function MemoryModeDialog(props) {
      const api = props.api || memApi;
      const current = props.current || '';
      const controlAvailable = props.controlAvailable === true;
      const capabilities = (props.capabilities && typeof props.capabilities === 'object') ? props.capabilities : null;
      const allowed = controlAvailable && (!capabilities || capabilities.mode !== false);
      const onClose = typeof props.onClose === 'function' ? props.onClose : () => {};
      const onSaved = typeof props.onSaved === 'function' ? props.onSaved : () => {};
      const [draft, setDraft] = useState(current);
      const action = useMemoryAction();
      const busy = action.busy;
      const requestClose = () => { if (!busy) onClose(); };
      const save = () => {
        if (!allowed || busy || !draft || draft === current) return;
        action.run('保存读取方式', () => api.setMode(draft)).then((res) => {
          if (!res || !res.ok) return;
          const next = (res.data && res.data.mode) || (res.raw && res.raw.mode) || draft;
          onSaved(next);
        });
      };
      const opt = (value, title, desc) => h('div', {
        className: 'opt' + (draft === value ? ' on' : ''),
        onClick: () => { if (!busy) setDraft(value); },
      },
        h('input', { type: 'radio', checked: draft === value, readOnly: true }),
        h('div', null, h('div', { className: 'k' }, title), h('div', { className: 'd' }, desc)));
      return h('div', {
        className: 'sc-modal-mask',
        onContextMenu: (e) => e.stopPropagation(),
        onClick: requestClose,
      },
        h('div', { className: 'sc-modal', onClick: (e) => e.stopPropagation() },
          h('h3', null, '记忆读取方式'),
          h('div', { className: 'sub' }, '当前人格使用：' + memModeLabel(current)),
          opt('vector', '向量记忆（按当前消息检索）', '按意思翻旧账；需要 embedding 服务与索引。'),
          !controlAvailable ? h('div', { className: 'sc-mem-banner warn' }, '后端待补充：overview.controlAvailable=false，保存禁用。')
            : (!allowed ? h('div', { className: 'sc-mem-banner warn' }, '后端未开启「记忆读取方式」动作（capabilities.mode=false），保存禁用。') : null),
          action.error ? h(MemErrorBlock, { phase: action.error.notWired ? 'unavailable' : (action.phase === 'unknown' ? 'unknown' : 'failed'), error: action.error, compact: true, onRetry: save }) : null,
          action.phase === 'unknown' ? h('div', { className: 'sc-mem-note' }, '超时/断线：无法确认是否已切换。可以重试，或关闭后点「刷新状态」核对。') : null,
          h('div', { className: 'actions' },
            h('button', { className: 'sc-btn ghost', onClick: requestClose, disabled: busy }, '取消'),
            h('button', { className: 'sc-btn', disabled: busy || !allowed || !draft || draft === current, onClick: save }, busy ? '保存中…' : '保存'))));
    }

    /* ── 叙事记忆：衰减卡 / 全量卡 ─────────────────────────────────── */
    function NarrativePane(props) {
      const api = props.api || memApi;
      const overview = props.overview || null;
      const [sub, setSub] = useState('decay');
      const [query, setQuery] = useState('');
      const [applied, setApplied] = useState('');
      useEffect(() => {
        const timer = setTimeout(() => setApplied(query.trim()), 320);
        return () => clearTimeout(timer);
      }, [query]);
      const list = useMemoryLoad((signal, cursor) => api.narrative({
        tab: sub,
        q: sub === 'full' ? applied : '',
        limit: 50,
        cursor,
      }, signal), [sub, applied]);
      const items = (list.data && Array.isArray(list.data.items)) ? list.data.items : [];
      const nextCursor = list.data && list.data.nextCursor ? String(list.data.nextCursor) : '';
      const stats = (overview && overview.stats) || null;
      const total = sub === 'decay' ? (stats ? stats.decay : null) : (stats ? stats.full : null);
      const hasData = !!list.data;
      const isErr = list.phase === 'failed' || list.phase === 'unknown' || list.phase === 'unavailable';
      const row = (r, i) => h(MemRecordRow, { key: r.id || ('n-' + (r.at || 0) + '-' + i), record: r });
      return h('div', null,
        h('div', { className: 'sc-mem-subtabs' },
          h('button', { className: 'sc-mem-sub' + (sub === 'decay' ? ' on' : ''), onClick: () => setSub('decay') }, '衰减记忆卡'),
          h('button', { className: 'sc-mem-sub' + (sub === 'full' ? ' on' : ''), onClick: () => setSub('full') }, '全量记忆卡')),
        h('div', { className: 'sc-mem-toolbar' },
          h('span', { className: 'sc-mem-count' }, total != null ? (sub === 'full' && stats.fullCountExact === false ? '尾部至少 ' : '后端统计 ') + total + ' 条' : '已载入 ' + items.length + ' 条'),
          h('span', { className: 'sc-spacer' }),
          h(MemSource, { phase: list.phase, at: list.at, note: 'GET /surfcore-api/memory/narrative' }),
          h('button', { className: 'sc-btn ghost', onClick: list.reload, disabled: list.phase === 'loading' || list.phase === 'loading-more' }, '刷新')),
        sub === 'full' ? h('div', { className: 'sc-mem-field', style: { maxWidth: 460 } },
          h('label', null, '按关键词找（q 交给后端过滤；不是语义检索）'),
          h('input', { value: query, onChange: (e) => setQuery(e.target.value), placeholder: '例如：第一次、难过、某个群友' }),
          applied ? h('div', { className: 'hint' }, '当前过滤词：' + applied) : null) : null,
        h('div', { className: 'sc-mem-card' },
          h('h4', null, (sub === 'decay' ? '衰减记忆卡' : '全量记忆卡') + ' · ' + items.length + (nextCursor ? '+' : '') + ' 条'),
          h('div', { className: 'hint' }, sub === 'decay'
            ? '衰减卡会随时间和容量变模糊；这里只显示后端返回的当前状态。'
            : '全量卡是只读档案，不参与日常提示词；关键词过滤在后端做。'),
          list.data && list.data.skipped > 0 ? h('div', { className: 'sc-mem-banner warn' }, '本次读取跳过 ' + list.data.skipped + ' 条格式损坏的档案行；原文件保留，请检查档案备份。') : null,
          !hasData && (list.phase === 'loading' || list.phase === 'loading-more') ? h(MemLoading, { label: '正在读取记忆卡…' }) : null,
          !hasData && isErr ? h(MemErrorBlock, { phase: list.phase, error: list.error, onRetry: list.reload }) : null,
          !hasData && list.phase === 'empty' ? h(MemEmpty, null, sub === 'decay' ? '还没有衰减记忆。' : (applied ? '没有匹配的全量记忆。' : '全量卡里还没有记录。')) : null,
          hasData && isErr ? h(MemErrorBlock, { phase: list.phase, error: list.error, compact: true, onRetry: list.reload }) : null,
          hasData && !items.length && !isErr ? h(MemEmpty, null, nextCursor ? '本段没有匹配记录，可继续加载更早的档案。' : sub === 'decay' ? '还没有衰减记忆。' : (applied ? '没有匹配的全量记忆。' : '全量卡里还没有记录。')) : null,
          items.length ? h('div', { className: 'sc-mem-list' }, items.map(row)) : null,
          nextCursor ? h('button', {
            className: 'sc-btn ghost',
            style: { marginTop: 10 },
            onClick: list.loadMore,
            disabled: list.phase === 'loading-more',
          }, list.phase === 'loading-more' ? '加载中…' : '加载更多') : null,
          items.length && !nextCursor ? h('div', { className: 'sc-mem-note' }, '已到最后一页（nextCursor=null）。') : null,
          h('div', { className: 'sc-mem-note' }, '接口：GET /narrative?tab=' + sub + '&limit=50' + (sub === 'full' && applied ? '&q=…' : '') + ' · 列表由后端按可见性过滤，UI 不自己猜隐私。')));
    }

    /* ── 记录检索：owner/admin 视图；最近记录 + 语义搜索（向量记忆子 tab） ─ */
    function LibraryPane(props) {
      const api = props.api || memApi;
      const can = typeof props.can === 'function' ? props.can : () => true;
      const enabled = props.enabled !== false && can('library');
      const disabledReason = String(props.disabledReason || '');
      const [query, setQuery] = useState('');
      const [applied, setApplied] = useState('');
      const list = useMemoryLoad((signal, cursor) => api.library({ q: applied, limit: 20, cursor }, signal), [applied, enabled], { enabled });
      const items = (list.data && Array.isArray(list.data.items)) ? list.data.items : [];
      const nextCursor = list.data && list.data.nextCursor ? String(list.data.nextCursor) : '';
      const hasData = !!list.data;
      const isErr = list.phase === 'failed' || list.phase === 'unknown' || list.phase === 'unavailable';
      const submit = () => {
        if (!enabled) return;
        const next = query.trim();
        if (next === applied) list.reload();
        else setApplied(next);
      };
      const clear = () => {
        setQuery('');
        if (applied) setApplied('');
      };
      return h('div', null,
        h('div', { className: 'sc-mem-toolbar' },
          h(MemSource, { phase: list.phase, at: list.at, note: 'GET /surfcore-api/memory/library' }),
          h('span', { className: 'sc-spacer' }),
          h('button', { className: 'sc-btn ghost', onClick: list.reload, disabled: !enabled || list.phase === 'loading' }, '刷新')),
        h('div', { className: 'sc-mem-field', style: { maxWidth: 540 } },
          h('label', null, '搜索记忆（已编码记录按意思匹配，未编码记录按关键词匹配；清空查看最近记录）'),
          h('div', { className: 'sc-mem-inline' },
            h('input', {
              value: query,
              disabled: !enabled,
              placeholder: '例如：第一次见面、难过、某个群友',
              onChange: (e) => setQuery(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } },
            }),
            h('button', { className: 'sc-btn', disabled: !enabled || list.phase === 'loading', onClick: submit }, list.phase === 'loading' ? '检索中…' : '搜索'),
            applied ? h('button', { className: 'sc-btn ghost', onClick: clear }, '清空') : null)),
        !enabled ? h('div', { className: 'sc-mem-banner warn' }, disabledReason || '记录检索当前不可用。') : null,
        h('div', { className: 'sc-mem-card' },
          h('h4', null, applied ? ('记录检索 · 搜索「' + applied + '」') : '记录检索 · 最近记录'),
          h('div', { className: 'hint' }, '管理视图；敏感记录由后端过滤。搜索需要当前模型可用，失败时可按提示重试。'),
          h('div', { className: 'sc-mem-note' },
            (list.phase === 'ready' || list.phase === 'empty') && list.data
              ? ({ recent: '最近记录', semantic: '语义检索', keyword: '关键词匹配', mixed: '混合检索：已编码记录按意思匹配，其余记录按关键词匹配' }[list.data.retrieval] || '检索方式待确认')
              : '检索方式待确认'),
          !hasData && (list.phase === 'loading' || list.phase === 'loading-more') ? h(MemLoading, { label: '正在读取记录…' }) : null,
          !hasData && isErr ? h(MemErrorBlock, { phase: list.phase, error: list.error, onRetry: list.reload }) : null,
          !hasData && list.phase === 'empty' ? h(MemEmpty, null, applied ? '没有匹配的记忆。' : '向量记忆里还没有记录。') : null,
          hasData && isErr ? h(MemErrorBlock, { phase: list.phase, error: list.error, compact: true, onRetry: list.reload }) : null,
          hasData && !items.length && !isErr ? h(MemEmpty, null, applied ? '没有匹配的记忆。' : '向量记忆里还没有记录。') : null,
          items.length ? h('div', { className: 'sc-mem-list' }, items.map((r, i) => h(MemRecordRow, {
            key: r.id || ('lib-' + i),
            record: r,
          }))) : null,
          nextCursor ? h('button', {
            className: 'sc-btn ghost',
            style: { marginTop: 10 },
            onClick: list.loadMore,
            disabled: list.phase === 'loading-more',
          }, list.phase === 'loading-more' ? '加载中…' : '加载更多') : null,
          items.length && !nextCursor ? h('div', { className: 'sc-mem-note' }, '已到最后一页（nextCursor=null）。') : null,
          h('div', { className: 'sc-mem-note' }, '接口：GET /library?limit=20' + (applied ? '&q=…' : '') + ' · 只读；搜索用后端语义检索，不在前端拼规则。')));
    }

    /* ── 记忆空间：Canvas 3D 投影（只读、无外部依赖） ───────────────── */
    function MemorySpaceCanvas(props) {
      const result = props.result || {};
      const points = Array.isArray(result.points) ? result.points : [];
      const wrapRef = useRef(null);
      const canvasRef = useRef(null);
      const camRef = useRef({ yaw: -0.62, pitch: 0.42, zoom: 1 });
      const dragRef = useRef(null);
      const layoutRef = useRef([]);
      const drawRef = useRef(() => {});
      const [hover, setHover] = useState(null);
      const [picked, setPicked] = useState(null);

      const draw = () => {
        const canvas = canvasRef.current;
        const wrap = wrapRef.current;
        if (!canvas || !wrap) return;
        const rect = frameBox(wrap);
        const w = Math.max(1, Math.floor(rect.width));
        const h = Math.max(1, Math.floor(rect.height));
        if (w < 2 || h < 2) return;
        const dpr = Math.min(2, ((typeof window !== 'undefined' && window.devicePixelRatio) || 1) * rect.zoom);
        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.floor(w * dpr);
          canvas.height = Math.floor(h * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(3,9,18,.28)';
        ctx.fillRect(0, 0, w, h);

        const cam = camRef.current;
        const project = (x, y, z) => memSpaceProject({ x, y, z }, cam, w, h);
        const cube = [
          [-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1],
          [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1],
        ].map((v) => project(v[0], v[1], v[2]));
        const edges = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(56,189,248,.14)';
        for (const edge of edges) {
          ctx.beginPath();
          ctx.moveTo(cube[edge[0]].sx, cube[edge[0]].sy);
          ctx.lineTo(cube[edge[1]].sx, cube[edge[1]].sy);
          ctx.stroke();
        }

        const origin = project(0, 0, 0);
        const axes = [
          { end: project(1, 0, 0), color: 'rgba(103,232,249,.65)', label: 'X' },
          { end: project(0, 1, 0), color: 'rgba(167,139,250,.65)', label: 'Y' },
          { end: project(0, 0, 1), color: 'rgba(251,191,36,.6)', label: 'Z' },
        ];
        ctx.font = '10px ui-monospace, monospace';
        for (const axis of axes) {
          ctx.beginPath();
          ctx.moveTo(origin.sx, origin.sy);
          ctx.lineTo(axis.end.sx, axis.end.sy);
          ctx.strokeStyle = axis.color;
          ctx.stroke();
          ctx.fillStyle = axis.color;
          ctx.fillText(axis.label, axis.end.sx + 4, axis.end.sy - 3);
        }

        const layout = memSpaceLayout(points, cam, w, h);
        layoutRef.current = layout;
        for (const item of layout) {
          const point = item.point;
          const isPicked = !!(picked && picked.point && picked.point.id === point.id);
          const isHover = !!(hover && hover.point && hover.point.id === point.id);
          const imp = memClamp((Number(point.importance) || 0) / 100, 0, 1);
          const radius = Math.max(1.4, (2 + imp * 2.6) * item.scale * (isPicked ? 1.9 : isHover ? 1.5 : 1));
          ctx.beginPath();
          ctx.arc(item.sx, item.sy, radius, 0, Math.PI * 2);
          ctx.fillStyle = memSpaceColor(point.importance);
          ctx.globalAlpha = isPicked || isHover ? 1 : 0.82;
          ctx.fill();
          ctx.globalAlpha = 1;
          if (isPicked || isHover) {
            ctx.beginPath();
            ctx.arc(item.sx, item.sy, radius + 2.5, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(224,242,254,.9)';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      };
      drawRef.current = draw;

      useEffect(() => {
        setHover(null);
        setPicked(null);
      }, [result]);
      useEffect(() => { drawRef.current(); }, [result, hover, picked]);
      useEffect(() => {
        const onResize = () => drawRef.current();
        let observer = null;
        try {
          if (typeof ResizeObserver === 'function' && wrapRef.current) {
            observer = new ResizeObserver(onResize);
            observer.observe(wrapRef.current);
            const slot = wrapRef.current.closest('.sc-frame-slot');
            if (slot) observer.observe(slot);
          }
        } catch (error) { /* 忽略 */ }
        return () => {
          if (observer) observer.disconnect();
        };
      }, []);
      useEffect(() => {
        const el = canvasRef.current;
        if (!el || typeof el.addEventListener !== 'function') return undefined;
        const onWheel = (event) => {
          event.preventDefault();
          camRef.current.zoom = memClamp(camRef.current.zoom * (event.deltaY < 0 ? 1.12 : 0.89), 0.45, 3);
          drawRef.current();
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
      }, []);

      const pointAt = (event) => {
        const wrap = wrapRef.current;
        if (!wrap) return null;
        const rect = frameBox(wrap);
        const x = (event.clientX - rect.left) / rect.zoom;
        const y = (event.clientY - rect.top) / rect.zoom;
        let best = null;
        for (const item of layoutRef.current) {
          const distance = Math.hypot(item.sx - x, item.sy - y);
          if (distance <= 10 && (!best || distance < best.distance)) best = { item, distance };
        }
        return best ? best.item : null;
      };
      const onPointerDown = (event) => {
        const cam = camRef.current;
        setHover(null);
        dragRef.current = { x: event.clientX, y: event.clientY, yaw: cam.yaw, pitch: cam.pitch, moved: false, zoom: wrapRef.current ? frameBox(wrapRef.current).zoom : 1 };
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch (error) { /* 忽略 */ }
      };
      const onPointerMove = (event) => {
        const drag = dragRef.current;
        if (drag) {
          const dx = event.clientX - drag.x;
          const dy = event.clientY - drag.y;
          if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
          /* 拖动的距离按排版尺寸算：界面整体缩放以后，拖过同样一段画面，转过的角度不变 */
          camRef.current.yaw = drag.yaw + dx / drag.zoom * 0.008;
          camRef.current.pitch = memClamp(drag.pitch - dy / drag.zoom * 0.008, -1.2, 1.2);
          drawRef.current();
          return;
        }
        const item = pointAt(event);
        if (!item) {
          if (hover) setHover(null);
          return;
        }
        if (!hover || !hover.point || hover.point.id !== item.point.id) setHover(item);
      };
      const onPointerUp = (event) => {
        const drag = dragRef.current;
        dragRef.current = null;
        try { event.currentTarget.releasePointerCapture(event.pointerId); } catch (error) { /* 忽略 */ }
        if (drag && drag.moved) return;
        const item = pointAt(event);
        setPicked(item || null);
        setHover(null);
      };
      const onPointerLeave = () => {
        if (!dragRef.current) setHover(null);
      };
      const onPointerCancel = () => { dragRef.current = null; };

      const selected = picked && picked.point ? picked.point : null;
      return h('div', null,
        h('div', { className: 'sc-space-wrap', ref: wrapRef },
          h('canvas', {
            ref: canvasRef,
            className: 'sc-space-canvas',
            role: 'img',
            'aria-label': (props.rules ? '世界观空间' : '记忆空间') + '三维投影；拖拽旋转，滚轮缩放',
            onPointerDown,
            onPointerMove,
            onPointerUp,
            onPointerCancel,
            onPointerLeave,
          }),
          hover ? h('div', { className: 'sc-space-tip', style: { left: hover.sx, top: hover.sy } },
            h('b', null, props.rules ? '世界规律' : fmtMemAt(hover.point.at)),
            !props.rules && h(MemSourceTag, { raw: hover.point.sourceId || hover.point.platform || hover.point.channel }),
            h('div', null, String(hover.point.text || '').slice(0, 80))) : null),
        h('div', { className: 'sc-space-legend' },
          !props.rules && h('span', null, '颜色/大小 = 重要度（青→琥珀）'),
          h('span', null, '拖拽旋转 · 滚轮缩放 · 悬停摘要 · 点击详情')),
        selected ? h('div', { className: 'sc-space-detail' },
          props.rules ? h('div', {className:'hd'}, '世界规律') : h('div', { className: 'hd' },
            h('b', null, fmtMemAt(selected.at)),
            h(MemSourceTag, { raw: selected.sourceId || selected.platform || selected.channel }),
            selected.scene ? h(MemPill, { tone: 'off' }, String(selected.scene)) : null,
            h('span', null, '重要度 ' + String(selected.importance || 0))),
          h('div', { className: 'txt' }, selected.text || '（空文本）'),
          props.rules && h('p',null,'适用条件 · '+selected.适用条件+'　已知反例 · '+selected.已知反例),
          h('div', { className: 'meta' }, '投影坐标 x ' + Number(selected.x || 0).toFixed(2)
            + ' / y ' + Number(selected.y || 0).toFixed(2)
            + ' / z ' + Number(selected.z || 0).toFixed(2))) : null);
    }

    /* ── 记忆空间：模型选择 + 惰性加载（不点「查看空间」不请求） ───── */
    function MemorySpacePane(props) {
      const api = props.api || memApi;
      const overview = props.overview || null;
      const can = typeof props.can === 'function' ? props.can : () => true;
      const enabled = !!overview && can('projection');
      const statusRes = props.statusRes || { phase: 'idle', data: null, error: null, at: 0, reload: () => {} };
      const modelsRes = props.modelsRes || { phase: 'idle', data: null, error: null, at: 0, reload: () => {} };
      const spaces = (statusRes.data && statusRes.data.spaces) ? statusRes.data.spaces : {};
      const models = modelsRes.data || null;
      const findModel = (space) => memoryModelPresentation(models, space).model;
      const options = Object.keys(spaces)
        .filter((space) => Number(spaces[space] && spaces[space].indexed) > 0)
        .sort()
        .map((space) => {
          const model = findModel(space);
          return {
            space,
            indexed: Number(spaces[space] && spaces[space].indexed) || 0,
            dim: Number(model && model.dim) || Number((/@(\d+)/.exec(space) || [])[1]) || 0,
          };
        });
      const [selected, setSelected] = useState('');
      const [target, setTarget] = useState(null);
      const result = useMemoryLoad(
        (signal) => api.vectorSpace({ modelSpace: target, limit: MEM_SPACE_LIMIT }, signal),
        [target],
        { enabled: !!target && enabled },
      );
      const view = result.data;
      const disabledReason = !overview
        ? '后端待接入：/overview 没读到，投影不可用。'
        : (!can('projection') ? '后端未开启投影（capabilities.projection=false）。' : '');
      const plainNote = h('div', { className: 'sc-space-plain' },
        h('span', null, h('b', null, '怎么画的'), '近似找出 3 个最能拉开差距的方向，把高维压成 3 维。'),
        h('span', null, h('b', null, '能干什么'), '只读观赏，像看星图；转一转、点一点，改不了任何东西。'));
      const load = () => {
        if (!enabled || !selected) return;
        if (target === selected) result.reload();
        else setTarget(selected);
      };
      const close = () => setTarget(null);

      if (statusRes.phase === 'loading' && !statusRes.data) {
        return h('div', { className: 'sc-mem-card' }, h('h4', null, '记忆空间 · 只读'), plainNote, h(MemLoading, { label: '正在读取模型空间…' }));
      }
      if (!statusRes.data && (statusRes.phase === 'failed' || statusRes.phase === 'unknown' || statusRes.phase === 'unavailable')) {
        return h('div', { className: 'sc-mem-card' },
          h('h4', null, '记忆空间 · 只读'),
          plainNote,
          h(MemErrorBlock, { phase: statusRes.phase, error: statusRes.error, onRetry: statusRes.reload }));
      }

      const info = view || {};
      const explained = Array.isArray(info.explained) && info.explained.length
        ? info.explained.map((x) => Math.round(Number(x) * 100) + '%').join(' / ')
        : '';
      return h('div', { className: 'sc-mem-card' },
        h('h4', null, '记忆空间 · 只读'),
        h('div', { className: 'hint' }, '选一个模型，点「查看空间」后才画；默认不加载。'),
        plainNote,
        !enabled ? h('div', { className: 'sc-mem-banner warn' }, disabledReason) : null,
        options.length ? h('div', { className: 'sc-mem-inline' },
          h('select', {
            className: 'sc-mem-input',
            value: selected,
            disabled: !enabled,
            onChange: (e) => { setSelected(e.target.value); setTarget(null); },
          },
            h('option', { value: '' }, '选择模型空间'),
            options.map((item) => h('option', { key: item.space, value: item.space },
              memoryModelPresentation(models, item.space).name + (item.dim ? ' · ' + item.dim + ' 维' : '') + ' · ' + item.indexed + ' 条'))),
          h('button', { className: 'sc-btn', disabled: !enabled || !selected || result.phase === 'loading', onClick: load }, result.phase === 'loading' ? '计算中…' : '查看空间'),
          target ? h('button', { className: 'sc-btn ghost', onClick: close }, '关闭空间') : null)
          : h('div', { className: 'sc-mem-empty' }, '还没有已建索引的模型空间。先到「总配置」重建/编码一个模型索引。'),
        !target ? h('div', { className: 'sc-space-idle' }, '选好模型后点「查看空间」；这一步才会请求投影。') : null,
        target && result.phase === 'loading' ? h(MemLoading, { label: '正在计算 / 读取 PCA3 投影…' }) : null,
        target && result.error ? h(MemErrorBlock, {
          phase: result.phase === 'unknown' ? 'unknown' : (result.error.notWired ? 'unavailable' : 'failed'),
          error: result.error,
          onRetry: result.reload,
        }) : null,
        target && view && !result.error ? h('div', null,
          h('div', { className: 'sc-space-meta' },
            h(MemPill, { tone: 'off' }, '只读'),
            h('span', { title: String(info.modelSpace || target) }, memoryModelPresentation(models, info.modelSpace || target).name),
            h('span', null, (info.dim || '?') + ' 维'),
            h('span', null, String(info.method || 'pca3').toUpperCase()),
            explained ? h('span', null, '解释方差 ' + explained) : null,
            h('span', null, '返回 ' + String(info.returned != null ? info.returned : (info.points || []).length) + ' / ' + String(info.total != null ? info.total : '?') + ' 点'),
            info.sampled ? h(MemPill, { tone: 'warn' }, '采样展示') : null,
            info.hidden ? h('span', null, '隐藏 ' + String(info.hidden) + ' 条敏感') : null),
          Array.isArray(info.explained) && info.explained.length && info.explained.reduce((sum, value) => sum + (Number(value) || 0), 0) < 0.35
            ? h('div', { className: 'sc-mem-note' }, '前三轴解释方差偏低，投影只保留部分结构；点间距离是近似。')
            : null,
          (info.points && info.points.length)
            ? h(MemorySpaceCanvas, { key: String(info.modelSpace || target) + ':' + String(info.updatedAt || ''), result: info })
            : h('div', { className: 'sc-mem-empty' }, '这个空间没有可展示的点（可能全是敏感记录或未编码）。')) : null,
        h('div', { className: 'sc-mem-note' }, '只是看个大概：点间距离是近似，不是原始千维坐标。'));
    }

    /* ── 向量记忆：总配置 / 本地模型 / 服务商模型 / 记录检索 / 记忆空间 ─ */
    /* 后端新 memory 宿主可能返回 {models:[]}；兼容旧契约 {local,providers,runtime}。
       只做形状归一，不把空数组伪装成已安装模型。 */
    function normalizeVectorModels(data) {
      if (!data || typeof data !== 'object') return data;
      if (Array.isArray(data.local) || Array.isArray(data.providers)) return data;
      if (!Array.isArray(data.models)) return data;
      const local = [];
      const providers = [];
      for (const item of data.models) {
        if (!item || typeof item !== 'object') continue;
        const kind = String(item.kind || item.type || '').toLowerCase();
        if (kind === 'cloud' || kind === 'provider' || kind === 'remote') providers.push(item);
        else local.push(item);
      }
      return Object.assign({}, data, { local, providers, runtime: data.runtime ?? null });
    }

    // UI 只翻译真实模型清单，不从索引名猜测模型身份或在线状态。
    function memoryModelPresentation(data, space) {
      const listing = normalizeVectorModels(data);
      const local = listing && Array.isArray(listing.local) ? listing.local : [];
      const providers = listing && Array.isArray(listing.providers) ? listing.providers : [];
      const model = local.concat(providers).find((item) => item && item.modelSpace === space) || null;
      if (!model) return {
        model: null,
        name: !listing ? '模型名称尚未读取' : space === 'default' ? '默认索引区（未绑定模型）' : '未找到对应模型',
        kind: !listing ? '模型来源尚未读取' : space === 'default' ? '旧数据保留区，不是一个模型' : '先导入本地模型或保存服务商配置',
        state: listing ? '模型未配置' : '模型状态尚未读取',
      };
      const isLocal = local.includes(model);
      return {
        model,
        name: String(model.name || model.model || model.id || '未命名模型') + (model.name && model.model && model.name !== model.model ? ' · ' + model.model : ''),
        kind: isLocal ? '本地模型' : '服务商模型',
        state: isLocal
          ? (model.status === 'running' ? '运行中' : model.status === 'installed' ? '已安装，尚未启动' : (MEM_MODEL_STATUS[model.status] || '状态未知'))
          : (model.status === 'ready' ? '最近测试可用' : model.status === 'error' ? '最近测试失败' : '已配置，连通状态未知'),
      };
    }

    /* __WORLDVIEW_PAGE__ */

    function VectorPane(props) {
      const api = props.api || memApi;
      const overview = props.overview || null;
      const controlAvailable = props.controlAvailable === true;
      const can = typeof props.can === 'function' ? props.can : () => controlAvailable;
      const activeJob = props.activeJob || null;
      const onActiveJob = typeof props.onActiveJob === 'function' ? props.onActiveJob : null;
      const onRefreshOverview = typeof props.onRefreshOverview === 'function' ? props.onRefreshOverview : null;
      const [sub, setSub] = useState('config');
      const status = useMemoryLoad((signal) => api.vectorStatus(signal), []);
      const models = useMemoryLoad((signal) => api.vectorModels(signal), []);
      const tasks = props.tasks || null;
      const job = useMemoryJob(!tasks && activeJob ? activeJob.id : null, (phase) => {
        if (phase === 'done' || phase === 'failed') {
          status.reload();
          models.reload();
          if (onRefreshOverview) onRefreshOverview();
        }
      }, api);
      const reload = () => {
        status.reload();
        models.reload();
        if (onRefreshOverview) onRefreshOverview();
      };
      const lastFinished = tasks?.items.find((item) => item.finishedAt)?.finishedAt || 0;
      useEffect(() => { if (lastFinished) reload(); }, [lastFinished]);
      const startJob = (res, label) => {
        const data = (res && res.data) || {};
        if (data.jobId) {
          if (onActiveJob) onActiveJob({ id: data.jobId, label });
          if (tasks) tasks.reload();
          return true;
        }
        return false;
      };
      const modelsRes = models && models.data
        ? Object.assign({}, models, { data: normalizeVectorModels(models.data) })
        : models;
      const subtabs = [['config', '总配置'], ['local', '本地模型'], ['providers', '服务商模型'], ['library', '记录检索'], ['space', '记忆空间']];
      const jobUnsettled = tasks ? tasks.phase !== 'ready' || tasks.items.some((item) => item.state === 'running') : job.phase === 'running' || job.phase === 'unknown';
      const libraryEnabled = !!overview && can('library');
      const libraryReason = !overview
        ? '后端待接入：/overview 没读到，记录检索暂不可用。'
        : (!can('library') ? '后端未开启记录检索（capabilities.library=false）。' : '');
      return h('div', null,
        h('div', { className: 'sc-mem-subtabs' }, subtabs.map((x) => h('button', {
          key: x[0],
          className: 'sc-mem-sub' + (sub === x[0] ? ' on' : ''),
          onClick: () => setSub(x[0]),
        }, x[1]))),
        !tasks && activeJob ? h(MemJobBar, { state: job, label: activeJob.label || '向量任务', onRetry: reload }) : null,
        sub === 'config' ? h(VectorConfigTab, {
          api, overview, controlAvailable, can, statusRes: status, modelsRes,
          reload, startJob, jobBusy: jobUnsettled,
        }) : null,
        sub === 'local' ? h(LocalModelsTab, {
          api, modelsRes, overview: props.overviewPhase === 'ready' ? overview : null, can, jobBusy: jobUnsettled, reload, startJob, jobs: tasks?.items ?? (job.job ? [job.job] : []), jobsPhase: tasks?.phase ?? job.phase, jobsAt: tasks?.at ?? job.at,
        }) : null,
        sub === 'providers' ? h(ProviderModelsTab, {
          api, modelsRes, overview, controlAvailable, can, onChanged: reload,
        }) : null,
        sub === 'library' ? h(LibraryPane, {
          api, can, enabled: libraryEnabled, disabledReason: libraryReason,
        }) : null,
        sub === 'space' ? h(MemorySpacePane, {
          api, statusRes: status, modelsRes, overview, can,
        }) : null);
    }

    function VectorConfigTab(props) {
      const api = props.api || memApi;
      const overview = props.overview || null;
      const controlAvailable = props.controlAvailable === true;
      const can = typeof props.can === 'function' ? props.can : () => controlAvailable;
      const statusRes = props.statusRes || { phase: 'idle', data: null, error: null, at: 0, reload: () => {} };
      const modelsRes = props.modelsRes || { phase: 'idle', data: null, error: null, at: 0, reload: () => {} };
      const reload = typeof props.reload === 'function' ? props.reload : () => {};
      const startJob = typeof props.startJob === 'function' ? props.startJob : () => false;
      const jobBusy = props.jobBusy === true;
      const kernelStopped = overview?.kernelStarted === false || statusRes.error?.code === 'memory.kernel.stopped';
      const status = kernelStopped ? null : statusRes.data || (overview && overview.vector) || null;
      const cfg = (overview && overview.config) || {};
      const currentSpace = (status && status.modelSpace) || cfg.modelSpace || 'default';
      const spaces = (status && status.spaces) || {};
      const records = Number(status && status.records) || 0;
      const indexed = Number(status && status.indexed) || 0;
      const pending = Number(status && status.pending) || 0;
      const failed = Number(status && status.failed) || 0;
      const batchSize = Number(cfg.batchSize) || 8;
      const models = modelsRes.data || null;
      const currentModel = memoryModelPresentation(models, currentSpace);
      const modelSpaces = [...new Set(Object.keys(spaces).concat(
        (models && Array.isArray(models.local) ? models.local : []).concat(models && Array.isArray(models.providers) ? models.providers : [])
          .map((model) => model.modelSpace).filter(Boolean)))].filter((space) => memoryModelPresentation(models, space).model)
          .sort((a, b) => a === currentSpace ? -1 : b === currentSpace ? 1 : a.localeCompare(b));
      const unboundSpaces = models ? Object.keys(spaces).filter((space) => !memoryModelPresentation(models, space).model) : [];
      const runtimeInfo = models && models.runtime ? models.runtime : null;
      const runtimeStatus = runtimeInfo ? String(runtimeInfo.status || 'unknown') : null;
      const statusFromOverview = !kernelStopped && !statusRes.data && !!(overview && overview.vector);

      const toggleAction = useMemoryAction();
      const maintainAction = useMemoryAction();
      const rebuildAction = useMemoryAction();
      const runtimeAction = useMemoryAction();
      const detachAction = useMemoryAction();
      const importAction = useMemoryAction();
      const pickPath = useModelPathPicker();
      const importAlive = useRef(true);
      useEffect(() => { importAlive.current = true; return () => { importAlive.current = false; }; }, []);
      useEffect(() => { if (modelsRes.phase === 'ready' && modelsRes.at > importAction.at && importAction.phase === 'unknown') importAction.reset(); }, [modelsRes.at, modelsRes.phase]);
      useEffect(() => { if (modelsRes.phase === 'ready' && modelsRes.at > detachAction.at && detachAction.phase === 'unknown') detachAction.reset(); }, [modelsRes.at, modelsRes.phase]);
      const [confirmSpaces, setConfirmSpaces] = useState([]);
      const lastRebuildTargets = useRef([]);
      const [spaceError, setSpaceError] = useState('');
      const [pickedSpaces, setPickedSpaces] = useState([]);
      const [fileError, setFileError] = useState('');
      const runtimeFile = useRef(null);
      const busy = jobBusy || toggleAction.busy || maintainAction.busy || rebuildAction.busy || runtimeAction.busy || importAction.busy || detachAction.busy || detachAction.phase === 'unknown';
      const canConfig = can('vectorConfig');
      const backgroundReady = overview?.capabilities?.backgroundIndexing === true;
      const canMaintain = can('maintain') && backgroundReady;
      const canRebuild = can('rebuild') && backgroundReady;
      const directoryImport = !!(models && Array.isArray(models.importFormats) && models.importFormats.indexOf('directory') >= 0);
      const canImportRuntime = can('modelsImport') && (!directoryImport || models.runtimeImport === true);
      const canRuntime = can('runtime');

      const saveEnabled = (next) => {
        if (!canConfig || busy) return;
        toggleAction.run(next ? '启用向量存储' : '停用向量存储', () => api.setVectorConfig({
          enabled: next,
          modelSpace: cfg.modelSpace || currentSpace || 'default',
          batchSize: Number(cfg.batchSize) || 8,
          maxChars: Number(cfg.maxChars) || 1200,
        })).then((res) => { if (res && res.ok) reload(); });
      };
      const runMaintain = () => {
        if (!canMaintain || busy || !status || !currentModel.model || cfg.enabled === false || modelsRes.error) return;
        maintainAction.run('建立全部索引', () => api.maintain(batchSize)).then((res) => {
          if (!res || !res.ok) return;
          if (!startJob(res, '建立全部索引')) reload();
        });
      };
      const askRebuild = (input) => {
        const list = (Array.isArray(input) ? input : [input])
          .map((item) => String(item || '').trim())
          .filter(Boolean);
        const targets = [...new Set(list)];
        if (!targets.length) { setSpaceError('先选择已配置的模型。'); return; }
        if (targets.some((space) => {
          const info = memoryModelPresentation(models, space);
          return !info.model;
        })) { setSpaceError('所选模型中有尚未配置的模型，请先配置后再建立索引。'); return; }
        setSpaceError('');
        setConfirmSpaces(targets);
      };
      const togglePicked = (space) => {
        setPickedSpaces((prev) => (prev.includes(space) ? prev.filter((x) => x !== space) : [...prev, space]));
      };
      const doRebuild = () => {
        const targets = confirmSpaces.slice();
        if (!targets.length || !canRebuild || busy) return;
        lastRebuildTargets.current = targets;
        setConfirmSpaces([]);
        setPickedSpaces([]);
        const label = targets.length === 1 ? ('建立索引 · ' + memoryModelPresentation(models, targets[0]).name) : ('建立 ' + targets.length + ' 个模型的索引');
        rebuildAction.run(label, () => api.rebuild(targets)).then((res) => {
          if (!res || !res.ok) return;
          if (!startJob(res, label)) reload();
        });
      };
      const importRuntime = (file) => {
        if (!file || !canImportRuntime || busy) return;
        if (!/\.zip$/i.test(file.name || '')) { setFileError('只接受 .zip 文件'); return; }
        setFileError('');
        importAction.run('导入运行时', () => api.importModel(file, 'runtime')).then((res) => {
          if (!res || !res.ok) return;
          if (!startJob(res, '导入运行时')) modelsRes.reload();
        });
      };
      const pickRuntimeDirectory = () => importAction.run('关联运行时目录', async () => {
        const chosen = await pickPath({ mode: 'dir', title: '选择已解压的嵌入运行时目录' });
        if (!importAlive.current || chosen?.cancelled) return { ok: false, aborted: true };
        if (!chosen.ok) return chosen;
        return api.importDirectory(chosen.path, 'runtime');
      }).then((res) => { if (res && res.ok && !startJob(res, '关联运行时目录')) modelsRes.reload(); });
      const pickRuntimeArchive = () => importAction.run('导入运行时ZIP', async () => {
        const chosen = await pickPath({ mode: 'file', title: '选择嵌入运行时ZIP模型包' });
        if (!importAlive.current || chosen?.cancelled) return { ok: false, aborted: true };
        if (!chosen.ok) return chosen;
        return api.importArchive(chosen.path, 'runtime');
      }).then((res) => { if (importAlive.current && res?.ok && !startJob(res, '导入运行时ZIP')) modelsRes.reload(); });
      const detachRuntime = () => detachAction.run('解除运行时关联', () => api.detachModel({ kind: 'runtime' })).then((res) => {
        if (res?.ok) reload();
      });
      const toggleRuntime = () => {
        if (!canRuntime || busy || !runtimeStatus || runtimeStatus === 'not-installed') return;
        const next = runtimeStatus !== 'running';
        runtimeAction.run(next ? '启用运行时' : '停用运行时', () => api.enableRuntime(next)).then((res) => {
          if (!res || !res.ok) return;
          if (!startJob(res, next ? '启用运行时' : '停用运行时')) modelsRes.reload();
        });
      };
      const actionError = (action, retry, refresh) => {
        if (!action || !action.error) return null;
        const phase = action.error.notWired ? 'unavailable' : (action.phase === 'unknown' ? 'unknown' : 'failed');
        const onRetry = phase === 'unavailable' ? retry : (phase === 'unknown' ? refresh : retry);
        const retryLabel = phase === 'unavailable' ? '重试接入' : (phase === 'unknown' ? '刷新状态' : '重试');
        return h(MemErrorBlock, { phase, error: action.error, compact: true, onRetry, retryLabel });
      };
      const blocked = (action) => !!(action && action.phase === 'failed' && action.error && action.error.notWired);
      const jobAccepted = (action) => !!(action && action.data && action.data.jobId);
      const successNote = (text, action, extra) => h('div', { className: 'sc-mem-inline-ok' }, text + (extra ? '：' + extra : '') + ' · ' + fmtClock(action.at));

      return h('div', null,
        h('div', { className: 'sc-mem-card' },
          h('div', { className: 'sc-mem-card-hd' },
            h('h4', null, '当前使用的记忆模型'),
            kernelStopped ? h('span', { className: 'sc-mem-note' }, '记忆未启动')
              : h(MemSource, { phase: statusRes.phase, at: statusRes.at, note: 'GET /surfcore-api/memory/vector/status' }),
            h('span', { className: 'sc-spacer' }),
            h('button', { className: 'sc-btn ghost', onClick: reload, disabled: statusRes.phase === 'loading' }, '刷新')),
          statusRes.phase === 'loading' && !status ? h(MemLoading, { label: '正在读取向量状态…' }) : null,
          statusRes.phase !== 'loading' && !status ? h(MemErrorBlock, { phase: statusRes.phase, error: statusRes.error, onRetry: statusRes.reload }) : null,
          kernelStopped ? h('div', { className: 'sc-mem-note' }, '内核尚未启动，记录数量和索引状态尚未读取；这里不表示记忆为 0 条。') : null,
          statusFromOverview ? h('div', { className: 'sc-mem-note' }, '/vector/status 没读到，下面数字回退自 /overview.vector。') : null,
          h('div', { className: 'sc-mem-row' }, h('div', null,
            h('div', { className: 'k sc-current-model' }, currentModel.name),
            h('div', { className: 'hint' }, currentModel.kind + ' · ' + (modelsRes.error ? '状态未知（上次：' + currentModel.state + '）' : currentModel.state)),
            overview?.mode === 'narrative' ? h('div', { className: 'hint' }, '当前读取方式是叙事记忆；这里显示的是为向量记忆选定的模型。') : null,
            h('div', { className: 'hint' }, '选中模型只决定使用谁；是否能按意思找到记忆，还要看下面的索引进度。'))),
          modelsRes.error ? h(MemErrorBlock, { phase: modelsRes.phase, error: modelsRes.error, compact: true, onRetry: modelsRes.reload }) : null,
          status ? h('div', null,
            h('div', { className: 'sc-mem-status' },
              h('div', null, h('b', null, String(records)), h('span', null, '记忆总数')),
              h('div', null, h('b', null, String(indexed)), h('span', null, '已建立索引')),
              h('div', null, h('b', null, String(pending)), h('span', null, '还需建立索引')),
              h('div', null, h('b', null, String(failed)), h('span', null, '失败'))),
            h('div', { className: 'hint' }, (indexed === 0 ? '尚未建立可用索引' : pending || failed ? '索引尚未全部完成' : '当前模型的索引已完成') + ' · ' + (cfg.enabled === false ? '向量存储已关闭' : '向量存储开启')),
            h('details', { className: 'sc-mem-note' }, h('summary', null, '查看索引标识'), currentSpace),
            records === 0 && Object.keys(spaces).length
              ? h('div', { className: 'sc-mem-note' }, '记录源当前为 0 条，下面是历史索引统计（索引里有旧数据，不代表记录源有这些条）；先恢复/生成记录再编码。')
              : null,
            statusRes.phase === 'failed' || statusRes.phase === 'unknown' ? h(MemErrorBlock, { phase: statusRes.phase, error: statusRes.error, compact: true, onRetry: statusRes.reload }) : null) : null,
          h('div', { className: 'sc-mem-note' }, '建立索引：让模型把记忆转换成可按意思搜索的资料。原始记忆仍保留，每个模型有自己的一套索引。')),

        h('div', { className: 'sc-mem-card' },
          h('h4', null, '为当前模型建立索引'),
          h('div', { className: 'sc-mem-row' },
            h('div', null,
              h('div', { className: 'k' }, '向量存储'),
              h('div', { className: 'hint' }, '关闭后不再收集和处理向量记忆。')),
            h('button', {
              className: 'sc-btn' + (cfg.enabled === false ? '' : ' ghost'),
              disabled: !canConfig || !overview || busy || blocked(toggleAction),
              title: canConfig ? '接口：POST /surfcore-api/memory/vector/config' : '后端未开启这个动作（capabilities.vectorConfig=false）',
              onClick: () => saveEnabled(cfg.enabled === false),
            }, toggleAction.busy ? '保存中…' : (!overview ? '待接入' : (cfg.enabled === false ? '启用它' : '停用它')))),
          actionError(toggleAction, () => saveEnabled(cfg.enabled === false), reload),
          toggleAction.phase === 'success' ? h('div', { className: 'sc-mem-inline-ok' }, '已保存 · ' + fmtClock(toggleAction.at)) : null,

          h('div', { className: 'sc-mem-row' },
            h('div', null,
              h('div', { className: 'k' }, kernelStopped ? '索引状态尚未读取' : '还剩 ' + pending + ' 条记忆需要处理'),
              h('div', { className: 'hint' }, '点击一次，后台自动处理全部剩余记忆。进度显示在右下角，可以继续切换页面。')),
            h('button', { className: 'sc-btn ghost', disabled: !canMaintain || busy || pending + failed === 0 || !!modelsRes.error || cfg.enabled === false || !currentModel.model || blocked(maintainAction), onClick: runMaintain }, maintainAction.busy ? '提交中…' : '建立全部索引')),
          !backgroundReady ? h('div', { className: 'sc-mem-banner warn' }, '后台索引功能尚未加载：请重新加载插件后端，再刷新此页。') : null,
          h('div', { className: 'sc-mem-note' }, '新记忆自动建立索引。未启动的本地模型由任务临时启动，完成后释放；不会切换当前选用模型。服务商模型按已保存配置调用，可能产生费用。'),
          actionError(maintainAction, runMaintain, reload),
          maintainAction.phase === 'success' ? successNote(jobAccepted(maintainAction) ? '已提交编码任务' : '后端已接受（没有 jobId，进度未知）', maintainAction) : null,
          !controlAvailable ? h('div', { className: 'sc-mem-banner warn' }, '记忆配置需在记忆启动后修改。') : null),

        h('div', { className: 'sc-mem-card' },
          h('h4', null, '各个模型的索引'),
          h('div', { className: 'hint' }, '换模型后不能直接使用另一个模型的索引。这里可为已配置的模型建立整套索引；已有索引会重新计算，全部成功后才替换旧结果。'),
          h('div', { className: 'sc-mem-note' }, '已安装但未启用的模型也可以勾选。后台会依次准备所选模型；已准备的模型后续也会自动处理新记忆，不必手动维护。'),
          modelSpaces.length ? h('div', { className: 'sc-mem-index' },
            h('div', { className: 'hd' },
              h('span', null, '模型 / 状态'), h('span', null, '已建立'), h('span', null, '待处理'), h('span', null, '失败'), h('span', null, '')),
            modelSpaces.map((space) => {
              const info = memoryModelPresentation(models, space);
              const isCurrent = space === currentSpace;
              const canEncodeModel = !modelsRes.error && !!info.model;
              const counts = !status ? null : isCurrent ? { indexed, pending, failed } : info.model?.indexStatus || null;
              return h('div', { className: 'tr', key: space },
                h('span', { className: 'nm', title: space },
                  h('input', {
                    type: 'checkbox',
                    checked: pickedSpaces.includes(space),
                    disabled: !canRebuild || busy || !canEncodeModel || !status || cfg.enabled === false,
                    onChange: () => togglePicked(space),
                  }),
                  h('span', { className: 'sc-model-primary' }, info.name, isCurrent ? h('i', null, '当前选用') : null),
                  h('span', { className: 'sc-model-kind' }, info.kind + ' · ' + (modelsRes.error ? '状态未知' : info.state)),
                  h('span', { className: 'sc-model-raw' }, !info.model ? '保留原数据；绑定模型后才能建立索引' : '索引标识：' + space)),
                h('span', { 'data-label': '已建立' }, counts ? String(counts.indexed || 0) : '未读取'),
                h('span', { 'data-label': '待处理' }, counts ? String(counts.pending || 0) : '未读取'),
                h('span', { 'data-label': '失败' }, counts ? String(counts.failed || 0) : '未读取'),
                h('button', {
                  className: 'sc-btn ghost',
                  disabled: !canRebuild || busy || !canEncodeModel || !status || cfg.enabled === false || blocked(rebuildAction),
                  title: !info.model ? '尚未绑定模型' : '后台为此模型计算全部记忆的索引；无需事先启动模型',
                  onClick: () => askRebuild(space),
                }, counts && counts.indexed > 0 ? '重新建立' : '建立索引'));
            })) : h('div', { className: 'sc-mem-empty' }, !models ? '模型清单尚未读取，请刷新重试。' : status ? '还没有配置模型。先到「本地模型」导入，或到「服务商模型」保存配置。' : '索引状态尚未读取，请刷新重试。'),
          h('div', { className: 'sc-mem-note' }, '未读取表示尚无该模型的完整统计，不代表 0 条。未绑定模型的索引区只保留数据，不能直接建立索引。'),
          unboundSpaces.length ? h('details', { className: 'sc-mem-note' },
            h('summary', null, '未绑定模型的索引区（' + unboundSpaces.length + '）'),
            unboundSpaces.map((space) => h('div', { key: space },
              memoryModelPresentation(models, space).name + ' · 标识：' + space + '。这是数据的存放位置，不是可选用的模型；原数据已保留。'))) : null,
          h('div', { className: 'sc-mem-inline' },
            h('button', {
              className: 'sc-btn ghost',
              disabled: !canRebuild || busy || !pickedSpaces.length || blocked(rebuildAction),
              onClick: () => askRebuild(pickedSpaces),
            }, '建立所选模型的索引（' + pickedSpaces.length + '）')),
          spaceError ? h('div', { className: 'sc-mem-confirm' }, spaceError) : null,
          confirmSpaces.length ? h('div', { className: 'sc-mem-confirm' },
            '为 ' + confirmSpaces.map((space) => memoryModelPresentation(models, space).name).join('、') + ' 在后台建立全部索引？未启动的本地模型会临时启动，用完释放；当前模型选择不变。原始记忆保留，重建失败保留旧索引；后续新记忆自动跟进。服务商模型可能按处理量收费。',
            h('div', { className: 'sc-mem-actions' },
              h('button', { className: 'sc-btn ghost', onClick: () => setConfirmSpaces([]) }, '取消'),
              h('button', { className: 'sc-btn', disabled: !canRebuild || busy || blocked(rebuildAction), onClick: doRebuild }, rebuildAction.busy ? '重建中…' : '确认重建'))) : null,
          actionError(rebuildAction, () => askRebuild(lastRebuildTargets.current), reload),
          rebuildAction.phase === 'success' ? successNote(jobAccepted(rebuildAction) ? '已提交重建任务' : '后端已接受（没有 jobId，进度未知）', rebuildAction) : null),

        h('div', { className: 'sc-mem-card' },
          h('div', { className: 'sc-mem-card-hd' },
            h('h4', null, '启动当前本地模型'),
            h(MemSource, { phase: modelsRes.phase, at: modelsRes.at, note: 'GET /surfcore-api/memory/vector/models' }),
            h('span', { className: 'sc-spacer' }),
            h('button', { className: 'sc-btn ghost', onClick: modelsRes.reload, disabled: modelsRes.phase === 'loading' }, '刷新')),
          modelsRes.phase === 'loading' && !models ? h(MemLoading, { label: '正在读取运行时状态…' }) : null,
          modelsRes.phase !== 'loading' && !models ? h(MemErrorBlock, { phase: modelsRes.phase, error: modelsRes.error, onRetry: modelsRes.reload }) : null,
          models && !runtimeInfo ? h('div', { className: 'sc-mem-empty' }, '后端没有返回运行时状态（/vector/models.runtime）。') : null,
          runtimeInfo ? h('div', { className: 'sc-mem-row' },
            h('div', null,
              h('div', { className: 'k' }, runtimeInfo.selected === false ? '当前没有选用本地模型' : currentModel.name + ' · ' + (MEM_MODEL_STATUS[runtimeStatus] || runtimeStatus || '未知')),
              h('div', { className: 'hint' }, runtimeInfo.selected === false ? '使用服务商模型时不需要启动本地模型。' : '手动启动可让模型保持运行、随时检索；建立索引不要求先点这里。')),
            h('div', { className: 'sc-mem-actions', style: { margin: 0 } },
              h('button', { className: 'sc-btn ghost', disabled: !canImportRuntime || busy || blocked(importAction), title: canImportRuntime ? '接口：POST /surfcore-api/memory/models/import' : '后端未开启这个动作（capabilities.modelsImport=false）', onClick: directoryImport ? pickRuntimeDirectory : () => { if (runtimeFile.current) runtimeFile.current.click(); } }, importAction.busy ? '处理中…' : directoryImport ? '选择运行时目录' : '导入运行时 zip'),
              models?.importFormats?.includes('zip-path') ? h('button', { className: 'sc-btn ghost', disabled: !canImportRuntime || busy || blocked(importAction) || importAction.phase === 'unknown', onClick: pickRuntimeArchive }, '导入运行时ZIP') : null,
              models.runtimeRegistered && can('modelsDetach') ? h('button', {
                className: 'sc-btn ghost', disabled: busy || modelsRes.phase !== 'ready' || runtimeInfo.owned,
                title: '保留运行时目录、模型和已有索引', onClick: detachRuntime,
              }, '解除运行时关联') : null,
              h('button', {
                className: 'sc-btn ghost',
                disabled: !canRuntime || busy || runtimeInfo.selected === false || runtimeStatus === 'not-installed' || blocked(runtimeAction),
                title: runtimeStatus === 'not-installed' ? '先导入运行时' : (canRuntime ? '接口：POST /surfcore-api/memory/runtime/enable' : '后端未开启这个动作（capabilities.runtime=false）'),
                onClick: toggleRuntime,
              }, runtimeAction.busy ? '提交中…' : (runtimeStatus === 'running' ? '停止模型' : '启动模型')))) : null,
          h('input', {
            type: 'file', accept: '.zip', ref: runtimeFile, style: { display: 'none' },
            onChange: (e) => {
              const file = e.target.files && e.target.files[0];
              try { e.target.value = ''; } catch (error) { /* 忽略 */ }
              importRuntime(file);
            },
          }),
          fileError ? h('div', { className: 'sc-mem-inline-err' }, fileError) : null,
          actionError(importAction, directoryImport ? pickRuntimeDirectory : () => { if (runtimeFile.current) runtimeFile.current.click(); }, () => modelsRes.reload()),
          importAction.phase === 'success' ? successNote(jobAccepted(importAction) ? '已提交运行时导入' : '后端已接受（没有 jobId，进度未知）', importAction) : null,
          actionError(detachAction, detachRuntime, reload),
          detachAction.phase === 'success' && !models?.runtimeRegistered ? successNote('已解除运行时关联，文件和索引已保留', detachAction) : null,
          actionError(runtimeAction, toggleRuntime, reload),
          runtimeAction.phase === 'success' ? h('div', { className: 'sc-mem-inline-ok' },
            (jobAccepted(runtimeAction)
              ? '已提交运行时任务'
              : '运行时返回：' + ((runtimeAction.data && (runtimeAction.data.status || runtimeAction.data.state)) || '已接受（没有 jobId）'))
            + ' · ' + fmtClock(runtimeAction.at)) : null,
          h('div', { className: 'sc-mem-note' }, directoryImport ? '选择已解压的运行时目录，校验后关联。先选用本地模型，再启用；旧启动脚本不会执行。' : '导入由后端解压并校验 pack.json；失败会显示 pack.* 的 code/hint，不会假进度。')));
    }

    function LocalModelsTab(props) {
      const { api = memApi, modelsRes = {}, can = () => false, jobBusy, reload = () => {}, startJob } = props;
      const [adding, setAdding] = useState(false);
      const [detaching, setDetaching] = useState(null);
      const [submittedJob, setSubmittedJob] = useState(null);
      const jobId = submittedJob?.id;
      const action = useMemoryAction();
      const list = modelsRes.data;
      const local = Array.isArray(list?.local) ? list.local : null;
      const fresh = modelsRes.phase === 'ready';
      const space = list && Object.hasOwn(list, 'selectedSpace') ? list.selectedSpace : props.overview?.config?.modelSpace;
      const selected = fresh && typeof space === 'string' && space.trim() ? space : null;
      const caps = props.overview?.capabilities;
      const legacy = caps?.modelsSelect === undefined;
      const stopped = props.overview?.kernelStarted === false;
      const deferred = caps?.modelsSelectNext === true;
      const canSelect = (deferred || stopped) && (legacy ? can('vectorConfig') : can('modelsSelect'));
      let selectHint = '';
      if (!props.overview) selectHint = '选用权限尚未确认，请刷新。';
      else if (legacy && stopped && caps?.vectorConfig === false) selectHint = '当前版本需要先启动记忆才能在总配置里切换模型。要在这里保存下次启用的模型，请重新加载 SurfCore 后端，再刷新本页。';
      else if (!deferred && !stopped && props.overview?.kernelStarted === true) selectHint = '要保存下次启用的模型，请重新加载 SurfCore 后端，再刷新本页。';
      else if (!canSelect) selectHint = '后端暂未开放模型选用，请稍后刷新。';
      else if (jobBusy) selectHint = props.jobs?.some(item => item.state === 'running') ? '记忆任务进行中，完成后可选用模型。' : '正在确认记忆任务状态，请稍后刷新。';
      const ready = fresh && !jobBusy && !action.busy && action.phase !== 'unknown';
      const job = props.jobs?.find(item => item.jobId === jobId);
      const jobMissing = !!jobId && !job && props.jobsPhase === 'ready' && props.jobsAt > submittedJob.at;
      const archiveImport = list?.importFormats?.includes('zip-path') === true;
      useEffect(() => {
        if (job?.state === 'done') setAdding(false);
      }, [jobId, job?.state]);
      useEffect(() => { if (fresh && modelsRes.at > action.at && action.phase === 'unknown') action.reset(); }, [modelsRes.at]);
      const change = (label, work) => action.run(label, work).then(result => {
        if (!result?.ok) return;
        if (label === '解除关联') { setDetaching(null); setSubmittedJob(null); setAdding(true); }
        if (label === '建立索引') startJob?.(result, label);
        reload();
      });
      return h('div', { className: 'sc-mem-card' },
        h('div', { className: 'sc-mem-card-hd' }, h('h4', null, '本地模型'),
          h(MemSource, { phase: modelsRes.phase, at: modelsRes.at, note: 'GET /surfcore-api/memory/vector/models' }),
          h('span', { className: 'sc-spacer' }),
          local?.length > 0 && !adding ? h('button', { className: 'sc-btn ghost', disabled: !ready || !archiveImport || !can('modelsImport'), onClick: () => { setSubmittedJob(null); setAdding(true); } }, '添加其他模型') : null,
          h('button', { className: 'sc-btn ghost', onClick: reload, disabled: modelsRes.phase === 'loading' }, '刷新')),
        !fresh && modelsRes.phase === 'loading' ? h(MemLoading, { label: '正在读取本地模型…' }) : null,
        !fresh && modelsRes.phase !== 'loading' ? h(MemErrorBlock, { phase: modelsRes.phase, error: modelsRes.error, onRetry: reload }) : null,
        fresh && local?.length > 0 && selectHint ? h('div', { id: 'sc-local-select-hint', role: 'status', className: 'sc-mem-warn' }, selectHint) : null,
        local ? h('div', { className: 'sc-mem-grid' }, local.map(model => {
          const current = selected != null && selected === model.modelSpace;
          const active = fresh && list.activeSpace === model.modelSpace;
          const confirmDetach = detaching?.id === model.id && detaching?.space === model.modelSpace;
          const detach = (policy, requireUnindexed = false) => change('解除关联', () => api.detachModel({ kind: 'local-model', id: model.id, modelSpace: model.modelSpace, indexPolicy: policy, ...(requireUnindexed && { requireUnindexed: true }) }));
          const inUse = model.owned || ['starting', 'stopping'].includes(model.status);
          return h('div', { key: model.id, className: 'sc-mem-slot occupied' },
            h('div', { className: 't' }, (model.name || model.id) + (model.version ? ' v' + model.version : '')),
            h(MemPill, { tone: current ? 'ok' : 'off' }, !fresh ? '上次读取已导入' : selected == null ? '已导入 · 选用状态未知' : current ? '已导入 · 下次启用' : active ? '已导入 · 本次使用' : '已导入 · 未选用'),
            active && current ? h('span', { className: 'sc-mem-note' }, '本次使用') : null,
            h('div', { className: 's' }, [model.dim && model.dim + ' 维', model.sizeBytes && fmtBytes(model.sizeBytes),
              model.indexReady == null ? '索引状态未知' : model.indexReady ? '已索引 ' + model.indexed + ' 条' : '未建索引'].filter(Boolean).join(' · ')),
            fresh && model.indexReady === false ? h('div', { className: 'sc-mem-note' }, stopped ? '启用记忆后可为此模型建立索引。' : props.overview?.config?.enabled === false ? '打开向量存储后可建立索引。' : model.indexStatus?.records === 0 ? '目前没有可建立索引的记忆。' : '建议为此模型建立索引，以便按语义检索记忆。') : null,
            h('div', { className: 'sc-mem-slot-actions' },
              fresh && model.indexReady === false && !stopped && model.indexStatus?.records > 0 ? h('button', { className: 'sc-btn ghost', disabled: !ready || !can('maintain') || props.overview?.config?.enabled !== true,
                onClick: () => change('建立索引', () => api.maintain(undefined, model.modelSpace)) }, '建立索引') : null,
              !current ? h('button', { className: 'sc-btn', disabled: !ready || !canSelect || !model.modelSpace,
                'aria-describedby': fresh && selectHint ? 'sc-local-select-hint' : undefined,
                onClick: () => change('选用模型', () => api.setVectorConfig({ modelSpace: model.modelSpace, ...(deferred ? { applyOn: 'next-enable' } : {}) })) }, '选用此模型') : null,
              !confirmDetach ? h('button', { className: 'sc-btn ghost', disabled: !ready || !can('modelsDetach') || inUse,
                onClick: () => model.indexReady === false ? detach('keep', true) : setDetaching({ id: model.id, space: model.modelSpace }) }, '解除关联') : null),
            confirmDetach ? h('div', { className: 'sc-mem-warn', role: 'group', 'aria-label': '确认解除关联' },
              h('strong', null, '解除 ' + (model.name || model.id) + ' 的关联？'),
              h('div', null, !fresh || model.indexReady == null ? '索引状态未知，可保留索引解除关联，或刷新后再决定。' : model.indexReady ? '保留索引后，重新导入同一模型可继续使用。删除只清理这个模型的索引，记忆原文保留。' : '此模型尚未建立索引。模型文件和记忆原文会保留。'),
              h('div', { className: 'sc-mem-slot-actions' },
                h('button', { className: 'sc-btn ghost', disabled: action.busy, onClick: () => setDetaching(null) }, '取消'),
                h('button', { className: 'sc-btn', disabled: !ready || !can('modelsDetach') || inUse, onClick: () => detach('keep') }, model.indexReady === false ? '确认解除关联' : '保留索引并解除'),
                model.indexReady === true && caps?.modelIndexRemoval === true ? h('button', { className: 'sc-btn ghost', disabled: !ready || !can('modelsDetach') || inUse, onClick: () => detach('delete') }, '删除索引并解除') : null),
              model.indexReady === true && caps?.modelIndexRemoval !== true ? h('div', null, '要删除索引，请重新加载支持此操作的 SurfCore 后端。') : null) : null,
            inUse ? h('div', { className: 'sc-mem-note' }, '模型正在使用，停止运行时后可解除关联。') : null);
        }), (!local.length || (adding && job?.state !== 'done')) ? h(LocalModelSlot, { key: 'add-zip', api, archiveImport,
          canImport: ready && archiveImport && can('modelsImport'),
          observedAt: fresh ? modelsRes.at : 0, reload, startJob: (res, label) => {
            setSubmittedJob({id: res.data?.jobId, at: Date.now()}); return startJob?.(res, label);
          }, job, jobMissing, observationUnknown: props.jobsPhase === 'unknown', allowCancel: !!local.length, onCancel: () => setAdding(false) }) : null) : null,
        stopped && canSelect && ready && local?.length > 0 ? h('div', { className: 'sc-mem-note' }, '记忆已停止。选用的模型将在下次启动记忆时使用。') : null,
        action.busy ? h('div', { role: 'status', className: 'sc-mem-note' }, action.label + '中…') : null,
        action.phase === 'success' ? h('div', { role: 'status', className: 'sc-mem-inline-ok' }, action.label === '解除关联' ? (action.data?.indexPolicy === 'delete' ? '已解除关联并删除该模型的索引。' : '已解除关联，模型文件和索引已保留。') : action.label === '建立索引' ? '已提交索引任务。' : '已保存下次启用的模型。') : null,
        action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error, compact: true, onRetry: reload, retryLabel: '刷新状态' }) : null);
    }

    function LocalModelSlot({ api, canImport, archiveImport, observedAt, reload, startJob, job, jobMissing, observationUnknown, allowCancel, onCancel }) {
      const action = useMemoryAction();
      const pickPath = useModelPathPicker();
      const alive = useRef(true);
      useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
      useEffect(() => { if (observedAt > action.at && action.phase === 'unknown') action.reset(); }, [observedAt]);
      const pickArchive = () => action.run('导入ZIP模型包', async () => {
        const chosen = await pickPath({ mode: 'file', title: '选择嵌入模型ZIP包' });
        if (!alive.current || chosen?.cancelled) return { ok: false, aborted: true };
        if (!chosen.ok) return chosen;
        return api.importArchive(chosen.path, 'local-model');
      }).then(res => { if (alive.current && res?.ok && !startJob?.(res, '导入模型ZIP')) reload(); });
      const unconfirmed = action.phase === 'success' && (jobMissing || observationUnknown || !action.data?.jobId);
      const submitted = action.phase === 'success' && !unconfirmed && (!job || job.state === 'running');
      return h('div', { className: 'sc-mem-slot' },
        h('div', { className: 't' }, action.busy ? '正在选择或提交模型包…' : unconfirmed ? '导入结果未知，请刷新清单' : submitted ? '已提交导入任务' : job?.state === 'failed' ? '导入失败' : '待导入模型'),
        h('div', { className: 's' }, submitted ? '校验完成后，模型会出现在清单中。' : archiveImport ? '请选择本地 ZIP 模型包。' : '当前后端未提供 ZIP 导入。'),
        h('div', { className: 'sc-mem-slot-actions' }, h('button', { className: 'sc-btn', disabled: !canImport || action.busy || submitted || action.phase === 'unknown', onClick: pickArchive }, '导入ZIP模型包'),
          allowCancel ? h('button', { className: 'sc-btn ghost', disabled: action.busy || submitted, onClick: onCancel }, '收起') : null),
        (job?.error || action.error) ? h(MemErrorBlock, { phase: action.phase === 'unknown' ? 'unknown' : 'failed', error: action.error || job.error, compact: true, onRetry: reload, retryLabel: '刷新状态' }) : null);
    }

    function ProviderModelsTab(props) {
      const api = props.api || memApi;
      const overview = props.overview || null;
      const controlAvailable = props.controlAvailable === true;
      const can = typeof props.can === 'function' ? props.can : () => controlAvailable;
      const onChanged = typeof props.onChanged === 'function' ? props.onChanged : () => {};
      const modelsRes = props.modelsRes || { phase: 'idle', data: null, error: null, at: 0, reload: () => {} };
      const [active, setActive] = useState('siliconflow');
      const providers = (modelsRes.data && Array.isArray(modelsRes.data.providers)) ? modelsRes.data.providers : [];
      const rows = MEM_PROVIDER_TABS.map((base) => {
        const hit = providers.find((x) => {
          if (!x || typeof x !== 'object') return false;
          const id = String(x.id || '').toLowerCase();
          const name = String(x.name || '').toLowerCase();
          if (base.ids.indexOf(id) >= 0) return true;
          return base.names.some((n) => name.indexOf(String(n).toLowerCase()) >= 0);
        }) || null;
        return {
          tabId: base.id,
          id: (hit && hit.id) || base.id,
          name: (hit && hit.name) || base.name,
          configured: !!(hit && hit.configured === true),
          status: hit ? String(hit.status || 'unknown') : 'unknown',
          listed: !!hit,
          endpoint: String((hit && hit.endpoint) || ''),
          model: String((hit && hit.model) || ''),
          modelSpace: String((hit && hit.modelSpace) || ''),
          hasKey: !!(hit && hit.hasKey === true),
          keyMasked: String((hit && hit.keyMasked) || ''),
        };
      });
      const current = rows.find((x) => x.tabId === active) || rows[0];
      return h('div', { className: 'sc-mem-card' },
        h('div', { className: 'sc-mem-card-hd' },
          h('h4', null, '服务商模型'),
          h(MemSource, { phase: modelsRes.phase, at: modelsRes.at, note: 'GET /surfcore-api/memory/vector/models' }),
          h('span', { className: 'sc-spacer' }),
          h('button', { className: 'sc-btn ghost', onClick: modelsRes.reload, disabled: modelsRes.phase === 'loading' }, '刷新')),
        h('div', { className: 'hint' }, '四家服务商固定入口；Endpoint/模型/索引标识来自 /vector/models 已保存值，Key 永不回显。'),
        modelsRes.phase === 'loading' && !modelsRes.data ? h(MemLoading, { label: '正在读取服务商状态…' }) : null,
        modelsRes.phase !== 'loading' && !modelsRes.data ? h(MemErrorBlock, { phase: modelsRes.phase, error: modelsRes.error, onRetry: modelsRes.reload }) : null,
        h('div', { className: 'sc-mem-provider' }, rows.map((p) => h('button', {
          key: p.tabId,
          className: 'sc-mem-sub' + (active === p.tabId ? ' on' : ''),
          onClick: () => setActive(p.tabId),
        }, p.name, p.configured ? h('i', { className: 'dot' }) : null))),
        current.listed ? null : h('div', { className: 'sc-mem-banner warn' },
          can('providerConfig')
            ? 'GET /vector/models 没返回「' + current.name + '」；状态未知，但配置接口仍按契约可用。'
            : 'GET /vector/models 没返回「' + current.name + '」，且后端未开启 providerConfig（capabilities.providerConfig=false）；当前不能保存服务商配置。'),
        h(ProviderForm, { key: current.tabId, provider: current, api, overview, controlAvailable, can, onChanged }),
        h('div', { className: 'sc-mem-note' }, '接口：POST /providers/:id/config · POST /providers/:id/test（Key 只写不回显）。'));
    }

    function ProviderForm(props) {
      const provider = props.provider;
      const api = props.api || memApi;
      const overview = props.overview || null;
      const controlAvailable = props.controlAvailable === true;
      const can = typeof props.can === 'function' ? props.can : () => controlAvailable;
      const onChanged = typeof props.onChanged === 'function' ? props.onChanged : () => {};
      const [endpoint, setEndpoint] = useState(String(provider.endpoint || ''));
      const [model, setModel] = useState(String(provider.model || ''));
      const [apiKey, setApiKey] = useState('');
      const [space, setSpace] = useState(String(provider.modelSpace || (overview && overview.config && overview.config.modelSpace) || ''));
      const [formError, setFormError] = useState('');
      const [savedConfigured, setSavedConfigured] = useState(null);
      const save = useMemoryAction();
      const test = useMemoryAction();
      const configured = savedConfigured !== null ? savedConfigured : provider.configured === true;
      const status = provider.listed ? (MEM_PROVIDER_STATUS[provider.status] || provider.status) : '状态未知';
      const saveBlocked = !!(save.phase === 'failed' && save.error && save.error.notWired);
      const testBlocked = !!(test.phase === 'failed' && test.error && test.error.notWired);
      const canConfig = can('providerConfig');
      const canTest = can('providerTest');
      const canEdit = canConfig && !save.busy && !test.busy && !saveBlocked;

      useEffect(() => {
        setEndpoint(String(provider.endpoint || ''));
        setModel(String(provider.model || ''));
        setSpace(String(provider.modelSpace || (overview && overview.config && overview.config.modelSpace) || ''));
        setFormError('');
        // 只跟随后端回读值；不覆盖用户正在输入的 Key
      }, [provider.id, provider.endpoint, provider.model, provider.modelSpace]);

      const doSave = () => {
        if (!canEdit) return;
        setFormError('');
        const ep = endpoint.trim();
        const md = model.trim();
        if (!ep) { setFormError('先填 Endpoint（服务商文档里的 embeddings 地址）'); return; }
        if (!/^https?:\/\//i.test(ep)) { setFormError('Endpoint 需要以 http:// 或 https:// 开头'); return; }
        if (!md) { setFormError('先填模型名'); return; }
        const body = { endpoint: ep, model: md };
        if (space.trim()) body.modelSpace = space.trim();
        if (apiKey.trim()) body.apiKey = apiKey.trim();
        save.run('保存服务商配置', () => api.saveProvider(provider.id, body)).then((res) => {
          if (!res || !res.ok) return;
          setApiKey('');
          setSavedConfigured(!(res.data && res.data.configured === false));
          onChanged();
        });
      };
      const doTest = () => {
        if (!canTest || !configured) return;
        test.run('测试服务', () => api.testProvider(provider.id)).then((res) => {
          if (res && res.ok) onChanged();
        });
      };
      const result = test.phase === 'success' ? test.data || test.raw || {} : null;
      const dim = result && result.dim != null ? Number(result.dim) : null;
      const latency = result && result.latencyMs != null ? Number(result.latencyMs) : null;
      const resultText = result
        ? ('测试通过' + (dim ? ' · ' + dim + ' 维' : '') + (latency != null ? ' · ' + latency + ' ms' : '') + (!dim && latency == null ? '（后端没返回维度/延迟）' : ''))
        : '';
      return h('div', null,
        h('div', { className: 'sc-mem-card-hd', style: { marginTop: 10 } },
          h('h4', null, provider.name),
          h(MemPill, { tone: configured ? 'ok' : 'off' }, configured ? '已配置' : '未配置'),
          h(MemPill, { tone: provider.status === 'ready' ? 'ok' : (provider.status === 'error' || provider.status === 'no-index') ? 'warn' : 'off' }, status),
          h('span', { className: 'sc-spacer' }),
          h('span', { className: 'sc-mem-note', style: { marginTop: 0 } }, '接口：POST /providers/' + provider.id + '/config')),
        h('div', { className: 'sc-mem-field' },
          h('label', null, 'Endpoint'),
          h('input', {
            value: endpoint, disabled: !canEdit, placeholder: 'https://…/v1/embeddings', autoComplete: 'off',
            onChange: (e) => setEndpoint(e.target.value),
          })),
        h('div', { className: 'sc-mem-field' },
          h('label', null, '模型名'),
          h('input', {
            value: model, disabled: !canEdit, placeholder: 'embedding model', autoComplete: 'off',
            onChange: (e) => setModel(e.target.value),
          })),
        h('div', { className: 'sc-mem-field' },
          h('label', null, 'API Key（只写不回显）'),
          h('input', {
            type: 'password', value: apiKey, disabled: !canEdit, autoComplete: 'new-password',
            placeholder: configured ? '********（已保存；留空不修改）' : '未配置',
            onChange: (e) => setApiKey(e.target.value),
          })),
        h('div', { className: 'sc-mem-field' },
          h('label', null, '索引标识 modelSpace（可选）'),
          h('input', {
            value: space, disabled: !canEdit, placeholder: '例如 bge-m3@1024-cloud-v1', autoComplete: 'off',
            onChange: (e) => setSpace(e.target.value),
          })),
        h('div', { className: 'hint' }, 'Endpoint/模型/索引标识已按后端已保存值回填；Key 只写不回显，留空 = 不修改。保存不会切换当前索引；测试按 id 直测，不切 active。'),
        formError ? h('div', { className: 'sc-mem-inline-err' }, formError) : null,
        h('div', { className: 'sc-mem-actions' },
          h('button', { className: 'sc-btn', disabled: !canEdit || saveBlocked, onClick: doSave }, save.busy ? '保存中…' : '保存'),
          h('button', {
            className: 'sc-btn ghost',
            disabled: !canTest || !configured || testBlocked,
            title: !configured ? '先保存配置再测试' : (canTest ? '接口：POST /surfcore-api/memory/providers/:id/test' : '后端未开启这个动作（capabilities.providerTest=false）'),
            onClick: doTest,
          }, test.busy ? '测试中…' : '测试服务')),
        save.error ? h(MemErrorBlock, {
          phase: save.error.notWired ? 'unavailable' : (save.phase === 'unknown' ? 'unknown' : 'failed'),
          error: save.error, compact: true, onRetry: saveBlocked ? null : doSave,
        }) : null,
        save.phase === 'success' ? h('div', { className: 'sc-mem-inline-ok' }, '已保存 · ' + fmtClock(save.at)) : null,
        test.error ? h(MemErrorBlock, {
          phase: test.error.notWired ? 'unavailable' : (test.phase === 'unknown' ? 'unknown' : 'failed'),
          error: test.error, compact: true, onRetry: testBlocked ? null : doTest,
        }) : null,
        test.phase === 'success' ? h('div', { className: 'sc-mem-inline-ok' }, resultText) : null,
        !controlAvailable ? h('div', { className: 'sc-mem-banner warn' }, '后端待补充：controlAvailable=false，保存/测试禁用。')
          : (!canConfig ? h('div', { className: 'sc-mem-banner warn' }, '后端未开启服务商配置（capabilities.providerConfig=false），保存禁用。') : null));
    }

    /* ── 8 项可调设置 ─────────────────────────────────────────────── */
    function MemorySettingsPanel(props) {
      const api = props.api || memApi;
      const overview = props.overview || null;
      const controlAvailable = props.controlAvailable === true;
      const can = typeof props.can === 'function' ? props.can : () => controlAvailable;
      const onChanged = typeof props.onChanged === 'function' ? props.onChanged : () => {};
      const resource = props.resource || { phase: 'idle', data: null, error: null, at: 0, reload: () => {} };
      const apiFields = resource.data && Array.isArray(resource.data.fields) ? resource.data.fields : null;
      const fallback = KERNEL_DATA.settings.filter((s) => s.block === 'memory').map((s) => ({
        key: s.key,
        label: s.label,
        description: s.description,
        cost: s.cost,
        type: Array.isArray(s.options) && s.options.length ? 'choice' : 'text',
        options: Array.isArray(s.options) ? s.options : [],
        value: undefined,
        isDefault: s.isDefault,
        group: null,
        warning: null,
        fallback: true,
      }));
      const hasApiData = !!resource.data;
      const fallbackAllowed = !hasApiData && (resource.phase === 'unavailable' || resource.phase === 'failed' || resource.phase === 'unknown' || resource.phase === 'idle');
      const fields = hasApiData ? (apiFields || []) : (fallbackAllowed ? fallback : []);
      const usingFallback = fallbackAllowed;
      const readFailed = !hasApiData && (resource.phase === 'failed' || resource.phase === 'unknown' || resource.phase === 'unavailable');
      return h('div', { className: 'sc-mem-card' },
        h('div', { className: 'sc-mem-card-hd' },
          h('h4', null, '可调设置 · ' + fields.length + ' 项'),
          h(MemSource, { phase: resource.phase, at: resource.at, note: 'GET /surfcore-api/memory/settings' }),
          h('span', { className: 'sc-spacer' }),
          h('button', { className: 'sc-btn ghost', onClick: resource.reload, disabled: resource.phase === 'loading' }, '刷新')),
        usingFallback ? h('div', { className: 'sc-mem-banner warn' }, '当前值没读到（后端待接入）。下面只显示构建时的设置声明，控件全部禁用；不拿快照值冒充实时。') : null,
        resource.phase === 'loading' && !hasApiData ? h(MemLoading, { label: '正在读取设置…' }) : null,
        readFailed && !usingFallback ? h(MemErrorBlock, { phase: resource.phase, error: resource.error, onRetry: resource.reload }) : null,
        !hasApiData && resource.phase === 'empty' ? h(MemEmpty, null, '后端没有返回设置项。') : null,
        hasApiData && !fields.length ? h(MemEmpty, null, '后端没有返回设置项。') : null,
        fields.length
          ? h('div', null, fields.map((field) => h(MemorySettingRow, {
            key: field.key, field, api, overview, controlAvailable, can, onChanged,
          })))
          : null,
        h('div', { className: 'sc-mem-note' }, '接口：memory.mode → POST /mode；memory.vector.* → POST /vector/config；memory.maxRecords 后端标 writable，但 v1 没有保存路由（待补充）；memory.dedupeDays / initialDays 为 writable:false，只读。'));
    }

    function memSettingWriter(api, overview, field, value) {
      if (field.key === 'memory.mode') return api.setMode(String(value));
      if (String(field.key).indexOf('memory.vector.') === 0) {
        const cfg = Object.assign({}, (overview && overview.config) || {});
        const body = {
          enabled: cfg.enabled !== false,
          modelSpace: cfg.modelSpace || 'default',
          batchSize: Number(cfg.batchSize) || 8,
          maxChars: Number(cfg.maxChars) || 1200,
        };
        if (field.key === 'memory.vector.enabled') body.enabled = value === true || String(value) === 'true';
        else if (field.key === 'memory.vector.modelSpace') body.modelSpace = String(value).trim();
        else if (field.key === 'memory.vector.batchSize') body.batchSize = Number(value);
        else if (field.key === 'memory.vector.maxChars') body.maxChars = Number(value);
        return api.setVectorConfig(body);
      }
      return Promise.resolve({
        ok: false,
        error: field.key === 'memory.maxRecords'
          ? memErr('memory.settings-route-missing', '后端标注这一项可写，但 v1 没有保存路由', '等后端补 POST /settings 后再保存；现在不会假装写入', { retryable: false, notWired: true })
          : memErr('memory.settings-not-wired', '这一项还没有保存接口', '契约 v1 只开放 memory.mode 与 memory.vector.*；等后端补设置写入', { retryable: false, notWired: true }),
      });
    }

    function MemorySettingRow(props) {
      const field = props.field || {};
      const api = props.api || memApi;
      const overview = props.overview || null;
      const controlAvailable = props.controlAvailable === true;
      const can = typeof props.can === 'function' ? props.can : () => controlAvailable;
      const onChanged = typeof props.onChanged === 'function' ? props.onChanged : () => {};
      const key = String(field.key || '');
      const [draft, setDraft] = useState(field.value);
      const [invalid, setInvalid] = useState('');
      const action = useMemoryAction();
      useEffect(() => { setDraft(field.value); setInvalid(''); }, [field.value]);
      const hasEndpoint = key === 'memory.mode' || key.indexOf('memory.vector.') === 0;
      const capKey = key === 'memory.mode' ? 'mode' : (key.indexOf('memory.vector.') === 0 ? 'vectorConfig' : '');
      const capBlocked = Boolean(capKey) && !can(capKey);
      const reason = field.fallback ? '待补充：当前值没读到（后端待接入）'
        : field.writable === false ? '后端只读（writable:false）：当前运行时没有这一项的生效点'
          : !hasEndpoint ? '后端标注可写，但 v1 没有保存路由（待补充）'
            : capBlocked ? '后端未开启这个动作（capabilities.' + capKey + '=false）'
              : !controlAvailable ? '后端待补充：controlAvailable=false'
                : !overview ? '读不到总配置（GET /overview），保存会丢字段'
                  : '';
      const dirty = !memSame(draft, field.value);
      const blocked = !!(action.phase === 'failed' && action.error && action.error.notWired);
      const disabled = !!reason || action.busy || !dirty || blocked;
      const doSave = () => {
        if (disabled) return;
        setInvalid('');
        if (key === 'memory.vector.modelSpace') {
          const next = String(draft == null ? '' : draft).trim();
          if (!next) { setInvalid('索引标识不能为空'); return; }
          if (next.length > 80) { setInvalid('索引标识最多 80 个字符'); return; }
        }
        if ((key === 'memory.vector.batchSize' || key === 'memory.vector.maxChars')
          && (!Number.isFinite(Number(draft)) || Number(draft) <= 0)) {
          setInvalid('需要一个正数');
          return;
        }
        action.run('保存 ' + (field.label || key), () => memSettingWriter(api, overview, field, draft)).then((res) => {
          if (res && res.ok) onChanged();
        });
      };
      const options = Array.isArray(field.options) ? field.options : [];
      const isBool = typeof field.value === 'boolean' || (options.length === 2 && options.every((x) => typeof x === 'boolean'));
      let editor = null;
      if (field.fallback) {
        editor = h('span', { className: 'sc-mem-unknown' }, '值待接入');
      } else if (isBool) {
        editor = h('button', {
          type: 'button',
          className: 'sc-mem-switch' + (draft === true ? ' on' : ''),
          disabled: !!reason || action.busy,
          role: 'switch',
          'aria-checked': draft === true,
          onClick: () => setDraft(draft !== true),
        }, h('i'), h('span', null, draft === true ? '开启' : '关闭'));
      } else if (options.length) {
        editor = h('div', { className: 'sc-mem-seg' }, options.map((option) => h('button', {
          type: 'button',
          key: String(option),
          className: memSame(option, draft) ? 'on' : '',
          disabled: !!reason || action.busy,
          onClick: () => setDraft(typeof field.value === 'number' ? Number(option) : option),
        }, String(option))));
      } else {
        editor = h('input', {
          className: 'sc-mem-input',
          value: draft === undefined || draft === null ? '' : String(draft),
          disabled: !!reason || action.busy,
          onChange: (e) => setDraft(typeof field.value === 'number' ? Number(e.target.value) : e.target.value),
        });
      }
      return h('div', { className: 'sc-mem-setrow' + (reason ? ' locked' : '') },
        h('div', { className: 'info' },
          h('div', { className: 'k' }, field.label || key,
            field.isDefault ? h('i', { className: 'tag' }, '默认') : null,
            field.group ? h('i', { className: 'tag grp' }, MEM_GROUP_LABEL[field.group] || field.group) : null),
          field.description ? h('div', { className: 'd' }, field.description) : null,
          field.cost ? h('div', { className: 'c' }, field.cost) : null,
          field.warning ? h('div', { className: 'w' }, field.warning) : null,
          reason ? h('div', { className: 'r' }, reason) : null),
        h('div', { className: 'ctl' }, editor,
          h('div', { className: 'row' },
            h('button', { className: 'sc-btn ghost', disabled, onClick: doSave }, action.busy ? '保存中…' : '保存'),
            dirty && !reason ? h('button', { className: 'sc-btn ghost', disabled: action.busy, onClick: () => setDraft(field.value) }, '撤销') : null),
          invalid ? h('div', { className: 'sc-mem-inline-err' }, invalid) : null,
          action.phase === 'success' ? h('div', { className: 'sc-mem-inline-ok' }, '已保存 · ' + fmtClock(action.at)) : null,
          action.error ? h(MemErrorBlock, {
            phase: action.error.notWired ? 'unavailable' : (action.phase === 'unknown' ? 'unknown' : 'failed'),
            error: action.error, compact: true, onRetry: blocked ? null : doSave,
          }) : null));
    }

    /* ── 记忆页：布局 + 顶部数据 + tab + 弹窗 ─────────────────────── */
    function MemoryPage(props) {
      const block = props.block || { name: '记忆', en: 'MEMORY' };
      const onBack = typeof props.onBack === 'function' ? props.onBack : () => {};
      const client = props.api || memApi;
      const [screen, setScreen] = useState('main');
      const [tab, setTab] = useState('vector');
      const [modeOpen, setModeOpen] = useState(false);
      const [activeJob, setActiveJob] = useState(null);
      const [modeConfirmed, setModeConfirmed] = useState(null);
      const overview = useMemoryLoad((signal) => client.overview(signal), []);
      const settings = useMemoryLoad((signal) => client.settings(signal), []);

      useEffect(() => {
        // 后端刷新回来的 mode 是权威值：一旦 overview 更新，就丢掉 POST 后的临时确认值
        setModeConfirmed(null);
      }, [overview.data]);

      if (screen === 'guide') return h(MemoryGuidePage, { onGuideVisible: props.onGuideVisible, onBack: () => setScreen('main') });

      const ov = overview.data;
      const controlAvailable = !!(ov && ov.controlAvailable === true);
      const capabilities = (ov && ov.capabilities && typeof ov.capabilities === 'object') ? ov.capabilities : null;
      const can = (key) => {
        if (overview.phase !== 'ready') return false;
        if (key === 'modelsImport' || key === 'modelsDetach' || key === 'modelsSelect') return capabilities?.[key] === true;
        return controlAvailable && (!capabilities || capabilities[key] !== false);
      };
      const mode = modeConfirmed || (ov && ov.mode) || null;
      const readPhase = overview.phase;
      const refreshAll = () => { overview.reload(); settings.reload(); };
      const badge = ov ? ('读取方式 · ' + memModeLabel(mode))
        : readPhase === 'unavailable' ? '后端待接入'
          : readPhase === 'unknown' ? '状态未知'
            : readPhase === 'failed' ? '读取失败'
              : readPhase === 'empty' ? '没有数据' : '读取中';

      return h('div', { className: 'sc-page sc-memory' },
        h('div', { className: 'top' },
          h('h2', { style: { color: 'hsl(205 95% 80%)' } }, block.name),
          h('span', { className: 'en' }, block.en),
          h('span', { className: 'sc-badge' }, badge)),
        h(ModelResourceEntry),
        h('div', { className: 'note' }, '查看向量索引状态、嵌入模型和可见记录。'),

        h('div', { className: 'sc-mem-actions' },
          h('button', { className: 'sc-btn ghost', onClick: () => setScreen('guide') }, '使用说明'),
          h('button', {
            className: 'sc-btn',
            disabled: !can('mode'),
            title: can('mode') ? '接口：POST /surfcore-api/memory/mode' : (controlAvailable ? '后端未开启这个动作（capabilities.mode=false）' : '后端待接入：overview.controlAvailable=false'),
            onClick: () => setModeOpen(true),
          }, '记忆读取方式 · ' + (ov ? memModeLabel(mode) : '未知')),
          h('button', { className: 'sc-btn ghost', onClick: refreshAll, disabled: readPhase === 'loading' }, '刷新状态')),

        ov ? h('div', { className: 'sc-mem-toolbar' },
          h(MemSource, { phase: overview.phase, at: overview.at, note: 'GET /surfcore-api/memory/overview' }),
          h('span', { className: 'sc-spacer' }),
          ov.updatedAt ? h('span', { className: 'sc-mem-count' }, '后端更新于 ' + fmtClock(ov.updatedAt)) : null) : null,

        !ov && (readPhase === 'loading' || readPhase === 'loading-more')
          ? h(MemLoading, { label: '正在读取记忆状态…' })
          : null,
        !ov && readPhase !== 'loading' && readPhase !== 'loading-more'
          ? h('div', null,
            h(MemErrorBlock, { phase: readPhase, error: overview.error, onRetry: overview.reload, compact: true }),
            h('div', { className: 'sc-mem-banner warn' }, '后端待接入：下面是各面板的待接入状态，数据没读到，按钮全部禁用；页面不会读快照冒充实时。'),
            h(MemorySnapshotNote, { M: MEMORY, onRetry: overview.reload }))
          : null,

        ov && !controlAvailable
          ? h('div', { className: 'sc-mem-banner warn' },
            ov.kernelStarted === false
              ? (can('modelsImport') ? '记忆尚未启动。可以先关联本地模型，启动记忆后再选用和建立索引。' : '记忆尚未启动：' + MEMORY_START_GUIDE)
              : '当前记忆配置只读。模型管理以各项操作的可用状态为准。')
          : null,
        ov && Number(ov.vector?.records) > 0 && Number(ov.vector?.indexed) === 0
          ? h('div', { className: 'sc-mem-banner warn' }, '向量记忆已有 ' + ov.vector.records + ' 条记录，但已索引 0 条：Embedding 服务/索引还没跑起来。先到「向量记忆 → 总配置」启动服务并建索引。')
          : null,

        h('div', { className: 'sc-mem-tabs' },
          h('button', { className: 'sc-mem-tab' + (tab === 'vector' ? ' on' : ''), onClick: () => setTab('vector') }, '向量记忆')),

        tab === 'vector' ? h(VectorPane, {
          api: client,
          overview: ov,
          overviewPhase: overview.phase,
          controlAvailable,
          can,
          activeJob,
          tasks: props.tasks,
          onActiveJob: setActiveJob,
          onRefreshOverview: overview.reload,
        }) : null,

        h(MemorySettingsPanel, {
          api: client,
          resource: settings,
          overview: ov,
          controlAvailable,
          can,
          onChanged: refreshAll,
        }),

        modeOpen ? h(MemoryModeDialog, {
          api: client,
          current: mode,
          controlAvailable,
          capabilities,
          onClose: () => setModeOpen(false),
          onSaved: (next) => { setModeConfirmed(next); refreshAll(); setModeOpen(false); },
        }) : null,

        h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'));
    }

    /* ── 语音控制面：连接 / 模型 / 服务商 / 导入 / 试合成 ───────────── */
    function VoiceModelCard(props) {
      const m = props.model || {};
      const active = props.active === m.modelId;
      const state = String(m.state || 'missing');
      const tone = m.configError ? 'warn' : state === 'loaded' ? 'ok' : state === 'missing' ? 'warn' : 'off';
      const busy = props.busy === true;
      const act = (label, onClick, opts) => {
        const o = opts || {};
        return h('button', {
          className: 'sc-btn' + (o.ghost ? ' ghost' : ''),
          disabled: busy || o.disabled === true,
          title: o.title || '',
          onClick,
        }, label);
      };
      return h('div', { className: 'sc-voicec-card ' + (m.kind === 'cloud' ? 'cloud' : 'local') },
        h('div', { className: 'hd' },
          h('div', null,
            h('h3', null, m.label || m.modelId || '未命名模型'),
            h('div', { className: 'sub' }, voiceKindLabel(m.kind) + ' · ' + String(m.modelId || '—') + (m.voiceId ? ' · ' + m.voiceId : ''))),
          h('div', { className: 'badges' },
            h(MemPill, { tone }, m.configError ? '配置待恢复' : voiceModelStateLabel(state)),
            active ? h(MemPill, { tone: 'ok' }, '当前') : null)),
        m.configError ? h(MemErrorBlock, { phase: 'failed', compact: true, error: {
          code: m.configError.code, message: m.configError.error, hint: m.configError.hint,
        } }) : null,
        state === 'missing' ? h('div', { className: 'sc-voicec-warn' }, '模型记录在，但工件目录不在；需要导入模型工件，或选择改名/移动后的目录。') : null,
        h('div', { className: 'sc-voicec-actions' },
          ['missing', 'idle'].includes(state) ? act('导入 ZIP', () => props.onImport && props.onImport(m)) : null,
          state === 'missing' ? act('重新定位目录', () => props.onRelink && props.onRelink(m), { ghost: true, title: '选择改名/移动后的模型目录' }) : null,
          state !== 'missing' && state !== 'loaded' ? act('启动', () => props.onLoad(m)) : null,
          state === 'loaded' ? act('试合成', () => props.onTest(m)) : null,
          state !== 'missing' ? act('重新定位目录', () => props.onRelink && props.onRelink(m), { ghost: true, title: '选择改名/移动后的模型目录' }) : null,
          state === 'loaded' || m.configError ? act('停止', () => props.onUnload(m), { ghost: true }) : null,
          act('解除关联', () => props.onDetach(m), { ghost: true, disabled: !!m.configError || !['missing', 'idle', 'failed'].includes(m.state), title: '保留模型文件、语音环境和服务商配置' }),
          !active ? act('设为当前', () => props.onSelect(m), { ghost: true }) : null));
    }

    function VoiceProviderPanel(props) {
      const providers = Array.isArray(props.providers) ? props.providers : [];
      const action = useMemoryAction();
      const emptyForm = () => ({
        id: 'cloud', kind: 'cloud', vendor: 'volcano',
        endpoint: 'http://127.0.0.1:8767', voiceId: 'age12-cloud',
        appId: '', accessKey: '', resourceId: 'seed-icl-2.0', speaker: '',
      });
      const [open, setOpen] = useState(false);
      const [editing, setEditing] = useState('');
      const [form, setForm] = useState(emptyForm());
      const [saveNotice, setSaveNotice] = useState(null);
      const current = providers.find((p) => p.id === editing) || null;
      const isVolcano = (p) => p && (p.vendor === 'volcano' || (!p.vendor && p.id === 'cloud'));
      const providerName = (p) => isVolcano(p) ? '火山引擎 · 声音复刻 2.0' : String(p.id || '服务商');
      const beginAdd = () => {
        const p = providers[0] || null;
        setEditing('');
        setForm(p ? {
          id: p.id, kind: 'cloud', vendor: p.vendor || 'volcano',
          endpoint: p.endpoint || 'http://127.0.0.1:8767', voiceId: p.voiceId || 'age12-cloud',
          appId: '', accessKey: '', resourceId: p.resourceId || 'seed-icl-2.0', speaker: p.speaker || '',
        } : emptyForm());
        setSaveNotice(null);
        setOpen(true);
      };
      const beginEdit = (p) => {
        setEditing(p.id);
        setForm({
          id: p.id, kind: 'cloud', vendor: p.vendor || 'volcano',
          endpoint: p.endpoint || 'http://127.0.0.1:8767', voiceId: p.voiceId || 'age12-cloud',
          appId: '', accessKey: '', resourceId: p.resourceId || 'seed-icl-2.0', speaker: p.speaker || '',
        });
        setSaveNotice(null);
        setOpen(true);
      };
      const set = (key, value) => setForm((prev) => Object.assign({}, prev, { [key]: value }));
      const save = () => {
        const body = {
          id: form.id.trim() || 'cloud',
          kind: 'cloud',
          vendor: 'volcano',
          endpoint: form.endpoint.trim(),
          voiceId: form.voiceId.trim() || 'age12-cloud',
          resourceId: form.resourceId.trim() || 'seed-icl-2.0',
          speaker: form.speaker.trim(),
        };
        if (form.appId.trim()) body.appId = form.appId.trim();
        if (form.accessKey.trim()) body.accessKey = form.accessKey.trim();
        action.run('保存火山引擎配置', () => voiceControlApi.saveProvider({ provider: body })).then((res) => {
          if (!res || !res.ok) return;
          setForm((prev) => Object.assign({}, prev, { appId: '', accessKey: '' }));
          if (props.onChanged) props.onChanged();
          const data = res.data || {};
          if (data.applied === false) {
            setSaveNotice({ tone: 'warn', text: '配置已保存，但还没应用到模型：' + String(data.applyError || '先导入/重新定位云端模型') + (data.applyHint ? '；' + String(data.applyHint) : '') });
          } else if (data.applied === true) {
            setSaveNotice({ tone: 'ok', text: '配置已写入 config.toml / voice.json，但当前 8767 仍在用旧配置；点上方「重启云端服务」才生效。' });
          } else {
            setSaveNotice({ tone: 'ok', text: '配置已保存。' });
          }
        });
      };
      const restartCloud = () => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm('重启云端语音服务会中断当前云端语音；确定？')) return;
        const modelId = (providers[0] && providers[0].id) || 'cloud';
        setSaveNotice(null);
        action.run('重启云端语音服务', async () => {
          const stopped = await voiceControlApi.unload({ modelId });
          if (!stopped.ok) return stopped;
          return voiceControlApi.load({ modelId });
        }).then((res) => {
          if (props.onChanged) props.onChanged();
          if (res && res.ok) {
            setSaveNotice({ tone: 'ok', text: '云端服务已重启；新配置已加载。' });
          }
        });
      };
      const remove = (p) => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('删除服务商 ' + p.id + '？保存的凭证也会删除。')) return;
        action.run('删除服务商', () => voiceControlApi.deleteProvider({ id: p.id })).then((res) => {
          if (res && res.ok && props.onChanged) props.onChanged();
        });
      };
      const consoleUrl = 'https://console.volcengine.com/speech/new/overview?projectName=default';
      const applicationUrl = 'https://console.volcengine.com/speech/app';
      const folder = useMemoryAction();
      const openSource = () => folder.run('打开音色源文件目录', voiceControlApi.openSourceFolder);
      return h('div', { className: 'sc-sect' },
        h('div', { className: 'sc-sect-hd' },
          h('h3', null, '服务商模型'),
          h('div', { className: 'sc-voicec-actions' },
            h('a', {
              className: 'sc-btn ghost', href: consoleUrl, target: '_blank', rel: 'noopener noreferrer',
              title: '打开火山引擎语音控制台，查 AppID / 音色复刻 ID',
            }, '打开火山引擎控制台'),
            h('button', { className:'sc-btn ghost', onClick:openSource, disabled:folder.busy }, folder.busy ? '正在打开目录…' : '打开音色源文件目录'),
            providers.length ? h('button', { className: 'sc-btn ghost', onClick: restartCloud, disabled: action.busy }, action.busy ? '重启中…' : '重启云端服务') : null,
            providers.length
              ? h('button', { className: 'sc-btn', onClick: () => beginEdit(providers[0]) }, '配置火山引擎')
              : h('button', { className: 'sc-btn', onClick: beginAdd }, '添加火山引擎'))),
        h('div', { className: 'sc-voicec-note' }, '当前服务商：火山引擎 · 声音复刻 2.0（本地 voxd-cloud / 8767）。'),
        folder.phase === 'success' ? h('div', {className:'sc-voicec-note', role:'status'}, '已请求系统打开音色目录，请选择 all.wav。') : null,
        folder.error ? h(MemErrorBlock, {phase:folder.phase, error:folder.error, onRetry:openSource}) : null,
        providers.length ? h('div', { className: 'sc-voicec-providers' },
          providers.map((p) => h('div', { key: p.id, className: 'sc-voicec-provider' },
            h('div', { className: 'hd' },
              h('b', null, providerName(p)),
              h(MemPill, { tone: p.configured ? 'ok' : 'warn' }, p.configured ? '已配置' : '未配置'),
              h('span', null, 'id ' + String(p.id))),
            h('div', { className: 'meta' },
              h('span', null, 'API ' + String(p.endpoint || '—')),
              h('span', null, 'AppID ' + (p.hasAppId ? String(p.appIdMasked || '已保存') : '未配置')),
              h('span', null, 'AccessKey ' + (p.hasAccessKey || p.hasKey ? String(p.accessKeyMasked || p.keyMasked || '已保存') : '未配置')),
              h('span', null, 'Resource ' + String(p.resourceId || '—')),
              h('span', null, '音色复刻 ' + String(p.speaker || '未配置'))),
            h('div', { className: 'sc-voicec-actions' },
              h('button', { className: 'sc-btn ghost', onClick: () => beginEdit(p) }, '配置'),
              h('button', { className: 'sc-btn danger', onClick: () => remove(p), disabled: action.busy }, '删除'))))) : h('div', { className: 'sc-voicec-note' }, '还没有服务商；云端模型需要先添加火山引擎配置。'),
        saveNotice ? h('div', { className: 'sc-voicec-notice ' + (saveNotice.tone === 'ok' ? 'ok' : 'err') },
          saveNotice.text,
          h('button', { className: 'sc-btn ghost', onClick: () => setSaveNotice(null) }, '关闭')) : null,
        open ? h('div', { className: 'sc-voicec-form' },
          h('label', { className: 'sc-voicec-field' }, h('span', null, 'API / Endpoint'), h('input', { className: 'sc-mem-input', value: form.endpoint, onChange: (e) => set('endpoint', e.target.value), disabled: action.busy })),
          h('label', { className: 'sc-voicec-field' }, h('span', null, 'AppID'), h('input', { className: 'sc-mem-input', value: form.appId, placeholder: current && current.hasAppId ? '已保存 ' + String(current.appIdMasked || '') + '（留空保留）' : '火山引擎 AppID', onChange: (e) => set('appId', e.target.value), disabled: action.busy })),
          h('label', { className: 'sc-voicec-field' }, h('span', null, 'AccessKey（应用 Access Token）'), h('input', { className: 'sc-mem-input', type: 'password', value: form.accessKey, placeholder: current && (current.hasAccessKey || current.hasKey) ? '已保存 ' + String(current.accessKeyMasked || current.keyMasked || '') + '（留空保留）' : '语音应用的 Access Token', onChange: (e) => set('accessKey', e.target.value), disabled: action.busy })),
          h('label', { className: 'sc-voicec-field' }, h('span', null, 'Resource ID'), h('input', { className: 'sc-mem-input', value: form.resourceId, onChange: (e) => set('resourceId', e.target.value), disabled: action.busy })),
          h('label', { className: 'sc-voicec-field' }, h('span', null, '音色复刻 ID（speaker）'), h('input', { className: 'sc-mem-input', value: form.speaker, placeholder: '火山声音复刻 ID，不是 age12-cloud', onChange: (e) => set('speaker', e.target.value), disabled: action.busy })),
          h('div', { className: 'sc-voicec-actions' },
            h('button', { className: 'sc-btn', onClick: save, disabled: action.busy || !form.endpoint.trim() }, action.busy ? '保存中…' : '保存配置')),
          action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error, onRetry: save }) : null,
          h('div', { className: 'sc-voicec-note' }, '保存不会立即生效：8767 启动时读取 config.toml / voice.json。保存后点「重启云端服务」，或停止再启动云端模型。'),
          h('div', { className: 'sc-voicec-note' },
            '去哪找：',
            h('a', { href: consoleUrl, target: '_blank', rel: 'noopener noreferrer' }, '火山引擎语音控制台'),
            '（复刻音色） · ',
            h('a', { href: applicationUrl, target: '_blank', rel: 'noopener noreferrer' }, '查看语音应用凭据'),
            '（AppID / Access Token）')) : null);
    }

    function VoiceRelinkDialog(props) {
      const pickPath = useModelPathPicker();
      const model = props.model || null;
      const action = useMemoryAction();
      const [dir, setDir] = useState('');
      const [browseError, setBrowseError] = useState(null);
      const [picking, setPicking] = useState(false);
      useEffect(() => {
        setDir('');
        setBrowseError(null);
        setPicking(false);
      }, [model]);
      const pick = async () => {
        setPicking(true);
        setBrowseError(null);
        const res = await pickPath({ mode: 'dir', title: '选择改名/移动后的模型目录' });
        setPicking(false);
        if (res && res.ok) { setDir(res.path); return; }
        if (res && res.cancelled) return;
        setBrowseError(res && res.error ? res.error : voiceControlErr('VOICE_BROWSE_FAILED', '系统文件选择器不可用', '重试或换一个位置'));
      };
      const submit = () => {
        if (!model || !dir.trim()) return;
        action.run('重新定位模型目录', () => voiceControlApi.relink({ modelId: model.modelId, dir: dir.trim() })).then((res) => {
          if (res && res.ok && props.onChanged) props.onChanged();
        });
      };
      const result = action.phase === 'success' ? action.data : null;
      const busy = action.busy;
      return h('div', { className: 'sc-modal-mask', onClick: busy ? null : props.onClose },
        h('div', { className: 'sc-modal sc-voicec-modal', onClick: (e) => e.stopPropagation() },
          h('h3', null, model ? '重新定位 ' + (model.label || model.modelId) : '重新定位模型目录'),
          h('div', { className: 'sub' }, '只更新目录指针，不复制、不移动文件；会校验 manifest 和文件哈希。'),
          model ? h('div', { className: 'sc-voicec-note' }, '模型标识：' + String(model.modelId) + ' · ' + voiceKindLabel(model.kind)) : null,
          model && model.state === 'loaded' ? h('div', { className: 'sc-voicec-warn' }, '当前已启动；重新定位只改目录，需要停止再启动后才会使用新目录。') : null,
          model ? h('label', { className: 'sc-voicec-field' },
            h('span', null, '模型目录'),
            h('div', { className: 'sc-voicec-pickrow' },
              h('input', { className: 'sc-mem-input', readOnly: true, value: dir, placeholder: '点右侧按钮选择目录', disabled: busy }),
              h('button', { className: 'sc-btn ghost', onClick: pick, disabled: busy || picking }, picking ? '选择中…' : '选择目录'))) : null,
          browseError ? h('div', { className: 'sc-voicec-notice err' },
            h('span', null, String(browseError.message || '选择失败') + ' · ' + String(browseError.hint || '重试')),
            h('button', { className: 'sc-btn ghost', onClick: () => setBrowseError(null) }, '关闭')) : null,
          h('div', { className: 'sc-voicec-note' }, '只对现有模型记录重新关联目录；不会新建模型。'),
          busy ? h(MemLoading, { label: '正在校验目录和哈希…' }) : null,
          action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error, onRetry: submit }) : null,
          result ? h('div', { className: 'sc-voicec-note' }, '已重新定位；模型状态已刷新。') : null,
          h('div', { className: 'sc-modal-actions' },
            h('button', { className: 'sc-btn ghost', onClick: props.onClose, disabled: busy }, '关闭'),
            h('button', { className: 'sc-btn', onClick: submit, disabled: !model || busy || !dir.trim() }, busy ? '校验中…' : '确认重新定位'))));
    }

    function VoiceImportDialog(props) {
      const pickPath = useModelPathPicker();
      const seed = props.seed || null;
      const action = useMemoryAction();
      const [form, setForm] = useState({ sourceDir: '', targetDir: '' });
      const [browseError, setBrowseError] = useState(null);
      const [picking, setPicking] = useState('');
      const [deleteSource, setDeleteSource] = useState(false);
      const [force, setForce] = useState(false);
      const requestRef = useRef(null);
      useEffect(() => {
        setForm({ sourceDir: '', targetDir: '' });
        setBrowseError(null);
        setDeleteSource(false);
        setForce(false);
      }, [seed]);
      const set = (key, value) => setForm((prev) => Object.assign({}, prev, { [key]: value }));
      const expectedZip = seed && seed.kind === 'cloud'
        ? 'voice-cloud-offline-v1.0.0-win-x64.zip'
        : 'voice-local-offline-v1.0.0-win-x64.zip';
      const modelDirName = String(seed && seed.modelId ? seed.modelId : 'model').replace(/[^A-Za-z0-9._-]+/g, '_');
      const targetRoot = form.targetDir.trim().replace(/[\\/]+$/, '');
      const targetDir = targetRoot ? targetRoot + '\\' + modelDirName : '';
      const pick = async (mode, field, title) => {
        setPicking(field);
        setBrowseError(null);
        const res = await pickPath({ mode, title });
        setPicking('');
        if (res && res.ok) {
          set(field, res.path);
          if (field === 'targetDir') setForce(false);
          return;
        }
        if (res && res.cancelled) return;
        setBrowseError(res && res.error ? res.error : voiceControlErr('VOICE_BROWSE_FAILED', '系统文件选择器不可用', '重试或换一个位置'));
      };
      const submit = (forceOverride) => {
        if (!seed) return;
        if (deleteSource && typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm('导入成功后会删除原 .zip，无法恢复。确定？')) return;
        const payload = {
          sourceDir: form.sourceDir.trim(),
          targetDir,
          force: forceOverride === true || force,
          deleteSource: deleteSource === true,
          model: { id: seed.modelId, kind: seed.kind === 'cloud' ? 'cloud' : 'local', voiceId: seed.voiceId || '', label: seed.label || '' },
        };
        const fingerprint = JSON.stringify(payload);
        if (!requestRef.current || requestRef.current.fingerprint !== fingerprint) requestRef.current = { fingerprint, id: 'voice_' + Date.now() + '_' + Math.random().toString(36).slice(2) };
        action.run('提交后台导入', () => voiceControlApi.submitImport({ payload, requestId: requestRef.current.id })).then((res) => {
          if (!res || !res.ok) return;
          setForce(false);
          if (props.tasks) props.tasks.reload();
          if (res.data && res.data.sourceDeleted === true) {
            setForm((prev) => Object.assign({}, prev, { sourceDir: '' }));
          }
          if (props.onChanged) props.onChanged();
        });
      };
      const result = action.phase === 'success' ? action.data : null;
      const busy = action.busy;
      const sourceIsZip = /\.zip$/i.test(form.sourceDir);
      const targetExists = action.error && action.error.code === 'voice-model.target-exists';
      return h('div', { className: 'sc-modal-mask', onClick: busy ? null : props.onClose },
        h('div', { className: 'sc-modal sc-voicec-modal', onClick: (e) => e.stopPropagation() },
          h('h3', null, seed ? '导入 ' + (seed.label || seed.modelId) : '导入模型'),
          seed ? h('div', { className: 'sub' }, '选择官方模型 .zip，安装到本地目录。模型标识已由卡片带过来，不需要再填。') : null,
          seed ? h('div', { className: 'sc-voicec-note' }, '将导入：' + String(seed.label || seed.modelId) + ' · ' + String(seed.modelId) + ' · ' + voiceKindLabel(seed.kind) + (seed.voiceId ? ' · ' + seed.voiceId : '')) : null,
          seed ? h('label', { className: 'sc-voicec-field' },
            h('span', null, '模型文件'),
            h('div', { className: 'sc-voicec-pickrow' },
              h('input', { className: 'sc-mem-input', readOnly: true, value: form.sourceDir, placeholder: '点右侧按钮选择 .zip', disabled: busy }),
              h('button', { className: 'sc-btn ghost', onClick: () => pick('file', 'sourceDir', '选择语音模型 .zip'), disabled: busy || !!picking }, picking === 'sourceDir' ? '选择中…' : '选择 .zip')),
            h('div', { className: 'sc-voicec-note' }, '建议选择：' + expectedZip)) : null,
          seed ? h('label', { className: 'sc-voicec-field' },
            h('span', null, '安装根目录'),
            h('div', { className: 'sc-voicec-pickrow' },
              h('input', { className: 'sc-mem-input', readOnly: true, value: form.targetDir, placeholder: '点右侧按钮选择安装根目录', disabled: busy }),
              h('button', { className: 'sc-btn ghost', onClick: () => pick('dir', 'targetDir', '选择模型安装根目录'), disabled: busy || !!picking }, picking === 'targetDir' ? '选择中…' : '选择目录')),
            h('div', { className: 'sc-voicec-note' }, targetDir ? '实际安装到：' + targetDir + '（自动建模型子目录，不污染根目录）' : '会为模型自动建独立子目录，不直接铺在根目录。')) : null,
          browseError ? h('div', { className: 'sc-voicec-notice err' },
            h('span', null, String(browseError.message || '选择失败') + ' · ' + String(browseError.hint || '重试')),
            h('button', { className: 'sc-btn ghost', onClick: () => setBrowseError(null) }, '关闭')) : null,
          seed ? h('label', { className: 'sc-voicec-checkline' },
            h('input', { type: 'checkbox', checked: deleteSource, disabled: busy || !sourceIsZip, onChange: (e) => setDeleteSource(e.target.checked) }),
            '导入成功后删除原 .zip（不可恢复）') : null,
          seed ? h('div', { className: 'sc-voicec-note' }, '只在导入成功后删除；删除失败不影响安装。') : null,
          seed ? h('div', { className: 'sc-voicec-note' }, '提交后在右下角查看进度，可以关闭弹窗或切换页面；正式替换前可申请取消。') : h('div', { className: 'sc-voicec-warn' }, '缺少模型标识；请从模型卡片的「导入」进入。'),
          busy ? h(MemLoading, { label: '正在提交后台任务…' }) : null,
          action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error, onRetry: submit }) : null,
          targetExists ? h('div', { className: 'sc-voicec-warn' },
            h('div', null, '安装目录已有内容。新模型校验通过后才替换，旧目录会保留为备份；失败时尝试恢复旧模型。'),
            h('button', {
              className: 'sc-btn danger',
              onClick: () => {
                if (typeof window !== 'undefined' && typeof window.confirm === 'function'
                  && !window.confirm('确认替换安装目录？新模型先校验，旧目录会保留为备份。')) return;
                setForce(true);
                submit(true);
              },
            }, '覆盖并重试')) : null,
          result ? h('div', { className: 'sc-voicec-note' }, result.job ? '后台任务已接收，请在右下角查看结果。接收任务不代表安装完成。' : result.sourceDeleted === true
            ? '导入成功；原 .zip 已删除。'
            : result.sourceDeleted === false && result.sourceDeleteError
              ? '导入成功；但原 .zip 删除失败：' + String(result.sourceDeleteError)
              : '导入成功；后端模型状态已刷新。') : null,
          result && result.warning ? h('div', { className: 'sc-voicec-warn' },
            String(result.warning.message || '导入已提交，仍有事项需要处理') + ' · ' + String(result.warning.hint || '检查导入恢复标记')) : null,
          h('div', { className: 'sc-modal-actions' },
            h('button', { className: 'sc-btn ghost', onClick: props.onClose, disabled: busy }, '关闭'),
            h('button', { className: 'sc-btn', onClick: () => submit(), disabled: !seed || busy || !!result?.job || !form.sourceDir.trim() || !form.targetDir.trim() }, busy ? '提交中…' : '后台导入'))));
    }

    function VoiceSynthDialog(props) {
      const action = useMemoryAction();
      const [text, setText] = useState('你好呀，语音模型已经装好了。');
      const [playing, setPlaying] = useState(false);
      const [playPending, setPlayPending] = useState(false);
      const [playError, setPlayError] = useState('');
      const audioRef = useRef(null);
      const urlRef = useRef('');
      const requestRef = useRef(null);
      const result = action.phase === 'success' ? action.data : null;
      const audioData = result && result.bytes && Array.isArray(result.bytes.data) ? result.bytes.data : null;
      const byteCount = audioData ? audioData.length : (result && typeof result.bytes === 'number' ? result.bytes : null);
      const stopAudio = () => {
        const audio = audioRef.current;
        if (audio) { audio.onended = null; audio.onerror = null; try { audio.pause(); } catch (error) { /* 忽略 */ } }
        audioRef.current = null;
        setPlaying(false);
        setPlayPending(false);
      };
      const cleanupAudio = () => {
        stopAudio();
        if (urlRef.current) {
          try { URL.revokeObjectURL(urlRef.current); } catch (error) { /* 忽略 */ }
          urlRef.current = '';
        }
        audioRef.current = null;
      };
      const close = () => { requestRef.current?.abort(); cleanupAudio(); props.onClose(); };
      useEffect(() => () => { requestRef.current?.abort(); cleanupAudio(); }, []);
      const run = () => {
        if (!text.trim() || action.busy || requestRef.current) return;
        cleanupAudio();
        setPlayError('');
        action.run('试合成', () => {
          const controller = new AbortController(); requestRef.current = controller;
          return voiceControlApi.probe({ modelId: props.model.modelId, text: text.trim(), signal: controller.signal })
            .finally(() => { if (requestRef.current === controller) requestRef.current = null; });
        });
      };
      const play = () => {
        if (!audioData || !audioData.length) { setPlayError('后端没有返回可播放的音频数据'); return; }
        cleanupAudio();
        try {
          const mimeType = /^audio\/[a-z0-9.+-]+$/i.test(result.mimeType || '') ? result.mimeType : 'application/octet-stream';
          const blob = new Blob([new Uint8Array(audioData)], { type: mimeType });
          const url = URL.createObjectURL(blob);
          urlRef.current = url;
          const audio = new Audio(url);
          audioRef.current = audio;
          audio.onended = () => { if (audioRef.current === audio) stopAudio(); };
          audio.onerror = () => { if (audioRef.current === audio) { stopAudio(); setPlayError('音频播放失败，可以重试播放；不必重新合成'); } };
          setPlayPending(true);
          const p = audio.play();
          Promise.resolve(p).then(() => { if (audioRef.current === audio) { setPlaying(true); setPlayPending(false); } }, () => {
            if (audioRef.current === audio) { stopAudio(); setPlayError('浏览器未能播放，请再点一次播放；不必重新合成'); }
          });
          setPlayError('');
        } catch (error) {
          cleanupAudio();
          setPlayError('无法创建音频播放：' + String(error && error.message ? error.message : error));
        }
      };
      return h('div', { className: 'sc-modal-mask', onClick: close, onContextMenu: (event) => { event.preventDefault(); event.stopPropagation(); close(); } },
        h('div', { className: 'sc-modal', onClick: (e) => e.stopPropagation() },
          h('h3', null, '试合成 · 不发消息'),
          h('div', { className: 'sub' }, String(props.model.label || props.model.modelId) + '：只在本机试听，不发送到任何聊天。'),
          props.model.kind === 'local' ? h('div', { className: 'sc-voicec-warn' }, '本地音色引擎启动后通常还要 1–3 分钟加载；刚启动就试合成会失败，请稍等再试。') : null,
          h('label', { className: 'sc-voicec-field' }, h('span', null, '文本'), h('input', { className: 'sc-mem-input', value: text, maxLength: 200, disabled: action.busy, onChange: (e) => setText(e.target.value) })),
          h('div', { className: 'sc-voicec-note' }, audioData ? '后端返回了音频数据；点「播放试音」在本机播放。' : '合成后返回字节/时长；如果后端没有带音频数据，播放按钮会禁用。'),
          action.busy ? h(MemLoading, { label: '正在合成…' }) : null,
          action.busy ? h('div', { className: 'sc-voicec-note' }, '可以关闭窗口停止等待；服务商可能仍在处理请求，关闭不保证取消计费。') : null,
          action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error, onRetry: run }) : null,
          playError ? h('div', { className: 'sc-voicec-warn' }, playError) : null,
          result ? h('div', { className: 'sc-voicec-result' },
            h('span', null, '字节 ' + String(byteCount != null ? byteCount : '?')),
            h('span', null, '时长 ' + (result.durationMs != null ? String(result.durationMs) + ' ms' : '?'))) : null,
          h('div', { className: 'sc-modal-actions' },
            h('button', { className: 'sc-btn ghost', onClick: close }, action.busy ? '停止等待并关闭' : '关闭'),
            h('button', { className: 'sc-btn', onClick: playing ? stopAudio : play, disabled: action.busy || playPending || !audioData }, playPending ? '正在准备播放…' : playing ? '停止播放' : '播放试音'),
            h('button', { className: 'sc-btn', onClick: run, disabled: action.busy || !text.trim() }, action.busy ? '合成中…' : '开始试合成'))));
    }

    function VoiceControlPage(props) {
      const statusRes = useMemoryLoad((signal) => voiceControlApi.status({ signal }), []);
      const taskVersion = (props.tasks?.items || []).map((j)=>j.jobId+':'+j.state).join('|');
      useEffect(()=>{ statusRes.reload(); },[taskVersion]);
      const action = useMemoryAction();
      const [notice, setNotice] = useState(null);
      useEffect(() => { if (action.phase === 'unknown' && statusRes.phase === 'ready' && statusRes.at > action.at) action.reset(); }, [statusRes.at, statusRes.phase]);
      const [testModel, setTestModel] = useState(null);
      const [importSeed, setImportSeed] = useState(null);
      const [importOpen, setImportOpen] = useState(false);
      const [relinkTarget, setRelinkTarget] = useState(null);
      const [relinkOpen, setRelinkOpen] = useState(false);
      const aliveRef = useRef(true);
      useEffect(() => () => { aliveRef.current = false; }, []);
      const models = statusRes.data && Array.isArray(statusRes.data.models) ? statusRes.data.models : [];
      const providers = statusRes.data && Array.isArray(statusRes.data.providers) ? statusRes.data.providers : [];
      const active = statusRes.data && statusRes.data.active ? String(statusRes.data.active) : '';
      const activeModel = models.find((m) => m.modelId === active) || null;
      const loadedModels = models.filter((m) => m.state === 'loaded');
      const reload = () => statusRes.reload();
      const runModel = (label, fn, successText) => {
        setNotice(null);
        return action.run(label, fn).then((res) => {
          if (res && res.ok) {
            if (aliveRef.current) setNotice({ tone: 'ok', text: successText || (label + '完成') });
            statusRes.reload();
          }
          return res;
        });
      };
      const loadModel = async (m) => {
        const others = loadedModels.filter((x) => x.modelId !== m.modelId);
        if (others.length && typeof window !== 'undefined' && typeof window.confirm === 'function') {
          const names = others.map((x) => x.label || x.modelId).join('、');
          if (!window.confirm('语音模型互斥：启动 ' + (m.label || m.modelId) + ' 会先停止 ' + names + '。继续？')) return;
        }
        setNotice(null);
        const res = await action.run('启动 ' + (m.label || m.modelId), async () => {
          for (const other of others) {
            const stopped = await voiceControlApi.unload({ modelId: other.modelId });
            if (!stopped.ok) return stopped;
          }
          const loaded = await voiceControlApi.load({ modelId: m.modelId });
          if (!loaded.ok) return loaded;
          return voiceControlApi.select({ modelId: m.modelId });
        });
        statusRes.reload();
        if (res && res.ok && aliveRef.current) setNotice({ tone: 'ok', text: '已启动并切换为当前模型。本地音色引擎可能还需 1–3 分钟加载，期间试合成会失败。' });
        return res;
      };
      const unloadModel = (m) => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('停止会关闭这个模型服务；确定？')) return;
        runModel('停止 ' + (m.label || m.modelId), () => voiceControlApi.unload({ modelId: m.modelId }), '已停止。');
      };
      const detachModel = (m) => runModel('解除关联', () => voiceControlApi.detach({ modelId: m.modelId }), '已解除关联，模型文件和语音环境已保留。');
      const selectModel = (m) => runModel('设为当前：' + (m.label || m.modelId), () => voiceControlApi.select({ modelId: m.modelId }), '已切换当前模型。');
      const enforceSingle = () => {
        if (loadedModels.length < 2) return;
        const keep = loadedModels.find((x) => x.modelId === active) || loadedModels[0];
        const drop = loadedModels.filter((x) => x.modelId !== keep.modelId);
        if (!drop.length) return;
        if (typeof window !== 'undefined' && typeof window.confirm === 'function'
          && !window.confirm('只保留 ' + (keep.label || keep.modelId) + '，停止 ' + drop.map((x) => x.label || x.modelId).join('、') + '？')) return;
        setNotice(null);
        action.run('停止其他模型', async () => {
          for (const item of drop) {
            const stopped = await voiceControlApi.unload({ modelId: item.modelId });
            if (!stopped.ok) return stopped;
          }
          return { ok: true };
        }).then((res) => {
          statusRes.reload();
          if (res && res.ok && aliveRef.current) setNotice({ tone: 'ok', text: '已只保留当前模型。' });
          return res;
        });
      };
      const onChanged = () => statusRes.reload();
      const openImport = (seed) => { if (!seed) return; setImportSeed(seed); setImportOpen(true); };
      const openRelink = (model) => { if (!model) return; setRelinkTarget(model); setRelinkOpen(true); };
      const badgeText = statusRes.data ? '已连接' : statusRes.phase === 'loading' ? '连接中' : '未连接';
      const badgeTone = statusRes.data ? 'ok' : statusRes.phase === 'loading' ? 'warn' : 'warn';

      const header = h('div', { className: 'top' },
        h('h2', { style: { color: 'hsl(' + String((props.block && props.block.hue) || 190) + ' 95% 80%)' } }, (props.block && props.block.name) || '语音'),
        h('span', { className: 'en' }, (props.block && props.block.en) || 'VOICE'),
        h(MemPill, { tone: badgeTone }, badgeText),
        h('span', { className: 'sc-spacer' }),
        h(MemSource, { phase: statusRes.phase, at: statusRes.at, note: '/surfcore-api/voice' }),
        h('button', { className: 'sc-btn ghost', onClick: reload, disabled: statusRes.phase === 'loading' }, '刷新'));
      const shell = (body) => h('div', { className: 'sc-page' }, header, h(ModelResourceEntry), body, h('button', { className: 'sc-backlink', onClick: props.onBack }, '← 返回'));

      if (statusRes.phase === 'loading' && !statusRes.data) return shell(h(MemLoading, { label: '正在读取语音控制面…' }));
      if (!statusRes.data && statusRes.error) {
        const e = statusRes.error;
        const serviceUnavailable = e.code === 'VOICE_CONTROL_UNAVAILABLE';
        return shell(h('div', null,
          serviceUnavailable ? h('div', { className: 'sc-voicec-unavailable' },
            h('b', null, '语音服务还未就绪'),
            h('div', { className: 'sc-voicec-note' }, e.message || '语音服务暂时不可用'),
            h('div', { className: 'sc-voicec-note' }, e.hint || '稍后重试；如果持续这样，请联系管理员'),
            h('div', { className: 'sc-voicec-actions' }, h('button', { className: 'sc-btn', onClick: reload }, '重试')))
            : h(MemErrorBlock, { phase: statusRes.phase, error: e, onRetry: reload }),
          h('div', { className: 'sc-voicec-note' }, '语音服务由宿主自动管理；不需要用户配置地址或令牌。')));
      }
      if (!statusRes.data) return shell(h('div', { className: 'sc-voicec-empty' }, '控制面没有返回状态；点刷新重试。'));

      return shell(h('div', null,
        h('div', { className: 'sc-voicec-status' },
          h('div', { className: 'hd' },
            h('b', null, activeModel ? '当前：' + (activeModel.label || activeModel.modelId) : '当前未选择模型'),
            h(MemPill, { tone: activeModel && activeModel.state === 'loaded' ? 'ok' : 'off' }, activeModel ? voiceModelStateLabel(activeModel.state) : '未选择')),
          h('div', { className: 'meta' }, '模型 ' + models.length + ' · 服务商 ' + providers.length + ' · 同源 /surfcore-api/voice')),
        notice ? h('div', { className: 'sc-voicec-notice ok' }, notice.text, h('button', { className: 'sc-btn ghost', onClick: () => setNotice(null) }, '关闭')) : null,
        loadedModels.length > 1 ? h('div', { className: 'sc-voicec-warn' },
          h('div', null, '检测到 ' + loadedModels.length + ' 个模型同时启动；语音模型应互斥，只保留一个。'),
          h('button', { className: 'sc-btn danger', onClick: enforceSingle }, '只保留当前模型')) : null,
        action.error ? h('div', { className: 'sc-voicec-notice err' }, h(MemErrorBlock, { phase: action.phase, error: action.error, onRetry: action.phase === 'unknown' ? reload : action.reset, retryLabel: action.phase === 'unknown' ? '刷新状态' : '关闭' })) : null,
        statusRes.error && statusRes.data ? h('div', { className: 'sc-voicec-notice err' }, h(MemErrorBlock, { phase: statusRes.phase, error: statusRes.error, compact: true, onRetry: reload })) : null,
        h('div', { className: 'sc-sect' },
          h('div', { className: 'sc-sect-hd' }, h('h3', null, '模型')),
          models.length ? h('div', { className: 'sc-voicec-grid' }, models.map((m) => h(VoiceModelCard, {
            key: m.modelId, model: m, active, onDetach: detachModel, busy: action.busy || action.phase === 'unknown' || statusRes.phase !== 'ready',
            onLoad: loadModel, onUnload: unloadModel, onSelect: selectModel, onTest: setTestModel, onImport: openImport, onRelink: openRelink,
          }))) : h('div', { className: 'sc-voicec-empty' }, '暂无已登记的模型。'),
          statusRes.phase === 'ready' && Array.isArray(statusRes.data.models) ? h('div', { className: 'sc-voicec-actions' }, [
            { modelId: 'local', kind: 'local', voiceId: 'loli12-gsv', label: '本地音色' },
            { modelId: 'cloud', kind: 'cloud', voiceId: 'age12-cloud', label: '服务商音色' },
          ].filter(seed => !models.some(m => m.modelId === seed.modelId)).map(seed => h('button', {
            key: seed.modelId, className: 'sc-btn', disabled: action.busy || action.phase === 'unknown', onClick: () => openImport(seed),
          }, seed.kind === 'local' ? '导入本地语音 ZIP' : '导入服务商语音 ZIP'))) : null),
        h(VoiceProviderPanel, { providers, onChanged }),
        testModel ? h(VoiceSynthDialog, { model: testModel, onClose: () => setTestModel(null) }) : null,
        importOpen && importSeed ? h(VoiceImportDialog, { seed: importSeed, tasks: props.tasks, onClose: () => setImportOpen(false), onChanged }) : null,
        relinkOpen && relinkTarget ? h(VoiceRelinkDialog, { model: relinkTarget, onClose: () => setRelinkOpen(false), onChanged }) : null));
    }

    const lexiconApi = createLexiconApi(memRequest);
    function LexiconCandidate({ item, disabled, onReview }) {
      const [meaning, setMeaning] = useState('');
      return h('div', { className: 'sc-sect sc-lexicon-card' },
        h('h3', null, item.word),
        h('div', { className: 'sc-mem-count' }, '出现 ' + (item.hits || 1) + ' 次'),
        item.context ? h('p', null, item.context) : h('p', { className: 'sc-mem-note' }, '没有附带语境，请确认你理解这个词再学习。'),
        Array.isArray(item.evidence) && item.evidence.some((e) => e.text) ? h('details', null, h('summary', null, '查看语料'),
          item.evidence.filter((e) => e.text).map((e, i) => h('p', { key: i }, String(e.text)))) : null,
        h('label', { className: 'sc-voicec-field' }, h('span', null, '这个词是什么意思？'),
          h('input', { className: 'sc-mem-input', 'aria-label': item.word + '的含义', value: meaning, maxLength: 120, disabled,
            placeholder: '填写含义，确认后才会用于表达', onChange: (event) => setMeaning(event.target.value) })),
        h('div', { className: 'sc-mem-toolbar' },
          h('button', { className: 'sc-btn primary', disabled: disabled || !meaning.trim(), onClick: () => onReview('confirm', item.word, meaning.trim()) }, '确认学习'),
          h('button', { className: 'sc-btn ghost', disabled, onClick: () => onReview('reject', item.word) }, '不学习')));
    }
    function LexiconPage({ onBack, api = lexiconApi }) {
      const [section, setSection] = useState('pending');
      const [query, setQuery] = useState(''), [draft, setDraft] = useState('');
      const [cursors, setCursors] = useState(['']);
      const action = useMemoryAction(); const alive = useRef(true), controller = useRef(null);
      const cursor = cursors[cursors.length - 1];
      const resource = useMemoryLoad((signal) => api.list({ section, q: query, cursor, limit: 25 }, signal), [section, query, cursor]);
      useEffect(() => { alive.current = true; return () => { alive.current = false; if (controller.current) controller.current.abort(); }; }, []);
      const fresh = resource.phase === 'ready' || resource.phase === 'empty';
      const data = fresh ? resource.data : null;
      const refresh = () => { action.reset(); if (cursor) setCursors(['']); else resource.reload(); };
      const review = (operation, word, meaning) => {
        if (!data || !data.writable || action.busy || action.phase === 'unknown') return;
        action.run(operation === 'confirm' ? '学习「' + word + '」' : '忽略「' + word + '」', () => {
          controller.current = new AbortController();
          return api[operation]({ word, meaning, revision: data.revision }, controller.current.signal);
        }).then((out) => {
          if (!alive.current || !out || !out.ok) return;
          if (cursor) setCursors(['']); else resource.reload();
        });
      };
      return h('div', { className: 'sc-page' },
        h('div', { className: 'top' }, h('h2', null, '词库'), h('span', { className: 'en' }, 'LEXICON')),
        h('div', { className: 'note' }, '审核遇到的词语。只有确认过含义的词，才会用于表达。'),
        h('div', { className: 'sc-mem-toolbar' },
          ['pending', 'confirmed'].map((value) => h('button', { key: value, className: 'sc-btn ' + (section === value ? 'primary' : 'ghost'), disabled: action.busy,
            onClick: () => { setSection(value); setCursors(['']); action.reset(); } }, value === 'pending' ? '待学习' : '已学会')),
          h('button', { className: 'sc-btn ghost', disabled: action.busy || resource.phase === 'loading', onClick: refresh }, '刷新')),
        h('div', { className: 'sc-mem-toolbar' },
          h('input', { className: 'sc-mem-input', 'aria-label': '筛选词语', value: draft, maxLength: 80, disabled: action.busy, placeholder: '搜索词语或含义', onChange: (event) => setDraft(event.target.value) }),
          h('button', { className: 'sc-btn ghost', disabled: action.busy, onClick: () => { setQuery(draft.trim()); setCursors(['']); } }, '筛选')),
        action.phase === 'submitting' ? h('div', { className: 'sc-mem-banner' }, '正在保存审核结果…') : null,
        action.phase === 'success' ? h('div', { className: 'sc-mem-banner' }, action.label + '：已保存') : null,
        action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error, onRetry: refresh, retryLabel: '刷新核对' }) : null,
        resource.error ? h(MemErrorBlock, { phase: resource.phase, error: resource.error, onRetry: refresh, retryLabel: '刷新词库' }) : null,
        resource.phase === 'loading' ? h('div', { className: 'sc-mem-state' }, '正在读取词库…') : null,
        data ? h('div', null,
          h('p', { className: 'sc-mem-count' }, '待学习 ' + data.counts.candidates + ' · 已学会 ' + data.counts.confirmed + ' · 本次筛选 ' + data.total + ' 项'),
          !data.writable ? h('div', { className: 'sc-mem-banner warn' }, '内核处于写保护，只能查看。请先处理状态文件错误，再重新启动。') : null,
          !data.items.length ? h('div', { className: 'sc-mem-state' }, query ? '没有匹配的词语。' : section === 'pending' ? '还没有待审核词语。遇到不熟悉的用语并产生候选后，会显示在这里。' : '还没有确认学会的词语。') : null,
          data.items.map((item) => section === 'pending'
            ? h(LexiconCandidate, { key: item.word, item, disabled: !data.writable || action.busy || action.phase === 'unknown', onReview: review })
            : h('div', { className: 'sc-sect sc-lexicon-card', key: item.word }, h('h3', null, item.word), h('p', null, item.meaning))),
          h('div', { className: 'sc-mem-toolbar' },
            h('button', { className: 'sc-btn ghost', disabled: cursors.length <= 1 || action.busy, onClick: () => setCursors((prev) => prev.slice(0, -1)) }, '上一页'),
            h('span', { className: 'sc-mem-count' }, '第 ' + cursors.length + ' 页'),
            h('button', { className: 'sc-btn ghost', disabled: !data.nextCursor || action.busy, onClick: () => setCursors((prev) => prev.concat(data.nextCursor)) }, '下一页'))) : null,
        h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'));
    }

    /* __BRAIN_PAGE__ */
    /* __REFLEX_PAGE__ */
    /* __PICTURES_PAGE__ */
    /* __IMAGE_PAGE__ */
    /* __SENSES_PAGE__ */

    /* 区块页（真数据：能力 + 设置） */
    function BlockPage(props) {
      const { block, onBack } = props;
      if (block.id === 'reflex') return h(ReflexPage, { onBack });
      if (block.id === 'memory') return h(MemoryPage, { block, onBack, tasks: props.tasks, onGuideVisible: props.onMemoryGuideVisible });
      if (block.id === 'voice') return h(VoiceControlPage, { block, onBack, tasks: props.voiceTasks });
      if (block.id === 'lexicon') return h(LexiconPage, { onBack });
      if (block.id === 'expression') return h(BrainPage, { onBack });
      if (block.id === 'image-generation') return h(ImageGenerationPage, { onBack, tasks: props.imageTasks, modelTasks: props.imageModelTasks });
      if (block.id === 'sticker') return h(PictureLibraryPage, { onBack });
      if (block.id === 'sense-vision' || block.id === 'sense-hearing') return h(SensesPage, { key: block.id, kind: block.id === 'sense-vision' ? 'vision' : 'hearing', tasks: props.sensesTasks, modelTasks: props.senseModelTasks, draft: props.sensesDraft, onOpenSense: props.onOpenSense, onBack });
      const caps = capOf(block.id);
      const sets = settingsOf(block.id);
      const done = caps.filter((c) => c.status === 'done').length;
      return h('div', { className: 'sc-page' },
        h('div', { className: 'top' },
          h('h2', { style: { color: `hsl(${block.hue} 95% 80%)` } }, block.name),
          h('span', { className: 'en' }, block.en),
          h('span', { className: 'sc-badge' }, `${done}/${caps.length} 已做`)),
        h('div', { className: 'note' }, block.note),

        h('div', { className: 'sc-sect' },
          h('h3', null, '它能做什么'),
          caps.length ? h('div', { className: 'sc-caps' },
            caps.map((c, i) => h('div', { key: `${c.name}-${i}`, className: `sc-cap ${c.status}` },
              h('span', { className: 'd' }),
              h('div', null, c.name, c.evidence ? h('span', { className: 'ev' }, c.evidence) : null))),
          ) : h('div', { className: 'sc-empty' }, '（这一块还没有登记能力）')),

        h('div', { className: 'sc-sect' },
          h('h3', null, '可调设置'),
          sets.length ? h('div', { className: 'sc-set' },
            sets.map((s) => h('div', { key: s.key, className: 'sc-item' },
              h('div', { className: 'k' }, s.label),
              h('div', { className: 'v' }, String(s.value), s.isDefault ? h('small', null, '默认') : h('small', null, '已改')),
              s.options.length ? h('div', { className: 'o' },
                s.options.map((o) => h('span', { key: String(o), className: o === s.value ? 'cur' : '' }, String(o)))) : null,
              h('div', { className: 'c' }, s.cost))))
          : h('div', { className: 'sc-empty' }, '这一块暂时没有可调项（设置项在「设置」里）')),

        h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'),
      );
    }

    /* ┢�┢� 组页：一个入口下的区块（意识/记忆/感官/其他） ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    function GroupPage(props) {
      const { group, onOpen, onOpenGroup, onBack } = props;
      if (group.id === SETTINGS_GROUP.id) return h(KernelAbilitiesPage,{onBack});
      const blocks = group.blocks.map((id) => BLOCKS.find((b) => b.id === id)).filter(Boolean);
      const childGroups = (group.groups || []).map(findGroup).filter(Boolean);
      return h('div', { className: 'sc-page' },
        h('div', { className: 'top' },
          h('h2', { style: { color: `hsl(${group.hue} 95% 80%)` } }, group.name),
          h('span', { className: 'en' }, group.en),
          h('span', { className: 'sc-badge' }, `${blocks.length + childGroups.length} 项`)),
        h('div', { className: 'note' }, group.note),
        h('div', { className: 'sc-group-grid' },
          blocks.map((bk) => h('button', {
            key: bk.id, className: 'sc-subblock', onClick: () => onOpen(bk.id), title: bk.note,
          },
            h('span', { className: 'nm' }, bk.name),
            h('span', { className: 'en' }, bk.en),
            h('span', { className: 'g-sub' }, bk.note))),
          childGroups.map((g) => h('button', { key: g.id, className: 'sc-subblock', onClick: () => onOpenGroup(g.id) },
            h('span', { className: 'nm' }, g.name), h('span', { className: 'en' }, g.en), h('span', { className: 'g-sub' }, '生图 · 图储')))),
        h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'),
      );
    }

    /* ┢�┢� 星环：��配�?┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    function Galaxy(props) {
      const { adapters, phase, onOpen } = props;
      const canvasRef = useRef(null);
      useStars(canvasRef);
      const nodesRef = useRef([]);
      const [hovered, setHovered] = useState(null);
      const hoveredRef = useRef(null);
      hoveredRef.current = hovered;

      useEffect(() => {
        let raf = 0; let stopped = false;
        let last = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        let elapsed = 0;
        const loop = () => {
          if (stopped) return;
          const nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
          const dt = Math.min(0.1, Math.max(0, (nowMs - last) / 1000));
          last = nowMs;
          elapsed += dt * (hoveredRef.current ? 0.18 : 1);
          const el = nodesRef.current;
          for (let i = 0; i < adapters.length; i += 1) {
            const node = el[i];
            if (!node) continue;
            let laneIdx = 0;
            let idxInLane = i;
            while (laneIdx < LANES.length - 1 && idxInLane >= LANES[laneIdx].cap) {
              idxInLane -= LANES[laneIdx].cap;
              laneIdx += 1;
            }
            const lane = LANES[laneIdx];
            const base = (idxInLane / lane.cap) * Math.PI * 2;
            const angle = base + (elapsed / lane.periodSec) * Math.PI * 2 * lane.dir;
            node.style.left = `${50 + (Math.cos(angle) * lane.r / 560) * 100}%`;
            node.style.top = `${50 + (Math.sin(angle) * lane.r / 560) * 100}%`;
          }
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => { stopped = true; cancelAnimationFrame(raf); };
      }, [adapters.length]);   /* 只认数量：数组每次渲染都是新引用，会把计时器重置�?0 */

      const laneSizes = LANES.map((l) => `${(l.r / 560) * 200}%`);

      return h('div', { className: 'sc-galaxy' },
        h('canvas', { ref: canvasRef, style: { position: 'absolute', inset: 0, width: '100%', height: '100%' } }),
        h('div', { className: 'sc-neb' }),
        h('div', { className: 'sc-dust' }),
        LANES.map((l, i) => h('div', {
          key: `lane-${i}`,
          className: `sc-lane${i === 0 ? ' solid' : ''}`,
          style: { width: laneSizes[i], height: laneSizes[i], animation: `sc-spin ${l.periodSec}s linear infinite ${i % 2 ? 'reverse' : ''}` },
        })),
        h('div', { className: 'sc-core-adapt' },
          h('div', { className: 'ring' }),
          h('div', { className: 'big' }, '大适配器'),
          h('div', { className: 'sub' }, 'BIG ADAPTER'),
          h('div', { className: 'note' }, phase==='ready'?`轨道上的模块 ${adapters.length} 个`:phase==='loading'?'正在读取模块…':'模块列表暂时无法确认'),
          h('div', { className: 'sub', style: { marginTop: 8 } }, phase==='ready'?`运行中 ${adapters.filter(a=>a.state==='running').length} 个`:'')),
        adapters.map((a, i) => h('div', {
          key: a.id,
          ref: (el) => { nodesRef.current[i] = el; },
          className: `sc-node${a.state==='running' ? '' : ' off'}`,
          onMouseEnter: () => setHovered(a.id),
          onMouseLeave: () => setHovered(null),
          role:'button',tabIndex:0,'aria-label':'进入模块 '+a.id,
          onKeyDown:e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOpen(a.id);}},
          onClick: () => onOpen(a.id),
          title: `${a.name} v${a.version}`,
        },
          h('span', { className: 'sc-o' }),
          h('span', { className: 'sc-nm' }, h('b', null, a.name), h('i', null, `v${a.version}`)))),
        hovered ? (() => {
          const a = adapters.find((x) => x.id === hovered);
          if (!a) return null;
          return h('div', { className: 'sc-card' },
            h('h4', null, a.name),
            h('div', { className: 'kv' }, h('span', null, '发布人'), h('b', null, a.publisher)),
            h('div', { className: 'kv' }, h('span', null, '版本'), h('b', null, `v${a.version}`)),
            h('div', { className: 'kv' }, h('span', null, '状态'), h('b', null, moduleStateLabel(a.state))),
            h('button', { className: 'go', onClick: () => onOpen(a.id) }, '进入模块 →'));
        })() : null,
        h('div', { className: 'sc-legend' },
          h('div', null, h('i'), '运行中'),
          h('div', null, h('i', { className: 'off' }), '其他状态'),
          h('div', null, `轨道容量 ${LANE_TOTAL} 位（3 圈）· 更多自动进外层星团`)),
      );
    }

    /* ┢�┢� 扩展栏：可展弢�/收起；导�?zip；加�?收回轨道 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    function Rail(props) {
      const {open,onToggle,hidden,onToggleHidden,list} = props;
      const removal=useRef(null), [removing,setRemoving]=useState(''), [message,setMessage]=useState('');
      useEffect(()=>()=>removal.current?.abort(),[]);
      async function remove(row) {
        if (removal.current || !window.confirm('卸载「'+row.identity.name+'」？运行中的模块会先停用，旧文件会保留在隔离目录。')) return;
        const ctrl=new AbortController(); removal.current=ctrl; setRemoving(row.packId); setMessage('正在卸载…');
        try {
          const result=await memRequest('/remove',{base:'/surfcore-api/packs',domain:'packs',label:'卸载扩展',method:'POST',
            signal:ctrl.signal,body:{name:row.identity.name,digest:row.digest,ack:true}});
          if (!ctrl.signal.aborted) {
            const receipt=result.raw??result.data;
            setMessage(result.ok && receipt?.state==='removed' && receipt.packId===row.packId ? '已卸载 '+row.identity.name :
              [result.error?.message || '卸载结果暂时无法确认',result.error?.hint].filter(Boolean).join(' · '));
            notifyModuleChange();
          }
        } finally {removal.current=null;setRemoving('');}
      }
      return h('div',{className:'sc-rail'+(open?' open':'')},
        h('button',{type:'button',className:'sc-rail-tab',onClick:onToggle,'aria-expanded':open},'扩展'),
        open && h('div',{className:'sc-rail-body'},
          h('div',{className:'sc-rail-hd'},h('span',{className:'t'},'扩展 / EXTENSIONS'),
            h(ExtensionZipInstall),
            h('button',{type:'button',className:'x','aria-label':'收起扩展列表',onClick:onToggle},'✕')),
          h('div',{className:'sc-rail-list','aria-label':'已导入模块'},
            !hidden && h('p',{className:'sc-rail-tip'},'轨道选择无法读取。选择一颗星球恢复轨道，其余星球可逐个加入。'),
            list.rows.map(row=>{
              return h('div',{className:'sc-item',key:row.packId},h('div',{className:'col'},
                h('div',{className:'nm'},row.identity.name),h('div',{className:'mt'},row.identity.publisher+' · v'+row.identity.version)),
                h('button',{className:'act',onClick:()=>onToggleHidden(row.packId)},!hidden?'恢复并加入轨道':hidden.includes(row.packId)?'加入轨道':'收回'),
                h('button',{className:'act warn',disabled:!!removing,onClick:()=>remove(row)},'卸载'));
            }),
            message && h('p',{className:'sc-rail-tip',role:'status'},message),
            !list.rows.length && h('p',{className:'sc-rail-tip',role:'status'},
              list.phase==='ready'?'尚未导入模块':list.phase==='loading'?'正在读取模块列表…':
                [list.error?.message || '暂时无法读取模块列表。',list.error?.hint,list.error?.code].filter(Boolean).join(' · '),
              list.phase==='unknown' && h('button',{className:'act',onClick:list.refresh},'刷新列表')))));
    }

    /* ┢�┢� 模块页（占位�?┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    /* ┢�┢� 兜底 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    class Boundary extends React.Component {
      constructor(props) { super(props); this.state = { error: null }; }
      static getDerivedStateFromError(error) { return { error }; }
      componentDidCatch(error) { console.error('[surfcore-ui] 渲染失败', error); }
      render() {
        if (!this.state.error) return this.props.children;
        const e = this.state.error;
        return h('div', { style: { padding: '24px 26px', color: '#fecaca', fontSize: 12, lineHeight: 1.8 } },
          h('div', { style: { fontSize: 13, letterSpacing: '.16em', color: '#fca5a5', marginBottom: 8 } }, 'SURFCORE UI 渲染失败'),
          h('pre', { style: { whiteSpace: 'pre-wrap', color: '#fda4af' } }, String(e && e.stack ? e.stack : e)),
          h('button', {
            style: { marginTop: 12, padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(248,113,113,.5)', background: 'transparent', color: '#fecaca', cursor: 'pointer' },
            onClick: () => this.setState({ error: null }),
          }, '重试'));
      }
    }

    /* ┢�┢� 面板 ┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢�┢� */
    const backgroundSceneForView = (currentView) => currentView === 'kernel' ? 'home'
      : ['inside', 'group', 'block', 'nexus', 'worldview'].includes(currentView) ? 'kernel' : 'extensions';

    const BG_LIVE_STILL = (() => {
      try { return (typeof window !== 'undefined' && typeof window.matchMedia === 'function') ? window.matchMedia('(prefers-reduced-motion: reduce)') : null; }
      catch { return null; }
    })();
    /* 四方向原速视频控制器；仅前端表现，不涉及内核运行状态。 */
    /* __SHIFT_LIB__ */
    /* __BACKGROUND_VIDEO_LIB__ */

    function BackgroundTaskTray({ visible, children }) {
      const [collapsed, setCollapsed] = useState(false);   /* 画框宽度固定，默认展开，不再看窗口宽度 */
      if (!visible) return null;
      return h('div', { className: 'sc-background-docks', onContextMenu: e => e.stopPropagation() },
        h('button', { className: 'sc-btn ghost sc-background-toggle', 'aria-expanded': !collapsed, onClick: () => setCollapsed(!collapsed) }, collapsed ? '展开后台面板' : '收起后台面板'),
        h('div', { style: { display: collapsed ? 'none' : 'contents' } }, children));
    }

    function Panel({ onDismiss, detailTarget } = {}) {
      const viewportRef = useRef(null);
      useFrameFit(viewportRef);
      const frameRef = useRef(null);
      const memoryTasks = useMemoryTasks();
      const voiceTasks = useVoiceTasks();
      const imageTasks = useImageTasks();
      const imageModelTasks = useImageModelTasks();
      const sensesTasks = useSensesTasks();
      const senseModelTasks = useSenseModelTasks();
      const sensesDraft = useSensesDraft();
      /* 视图栈：kernel �?inside �?block �?kernel �?adapters �?module */
      const [view, setView] = useState('kernel');
      const [memoryNode, setMemoryNode] = useState('世界观');
      const [reflexFace, setReflexFace] = useState('consciousness');
      const [phase, setPhase] = useState(null);
      const [closing, setClosing] = useState(false);   // 关闭内核时的前倾动画
      const [railOpen, setRailOpen] = useState(false);
      const [hidden, setHidden] = useState(readHiddenPlanets);
      useEffect(()=>{
        const sync=e=>{if(e.key==='surfcore.hidden'||e.key===null)setHidden(readHiddenPlanets());};
        window.addEventListener('storage',sync);return ()=>window.removeEventListener('storage',sync);
      },[]);
      const [blockId, setBlockId] = useState(null);
      const [memoryGuideVisible, setMemoryGuideVisible] = useState(false);
      const inMemoryGuide = view === 'block' && blockId === 'memory' && memoryGuideVisible;
      const [groupId, setGroupId] = useState(null);
      const [moduleId, setModuleId] = useState(null);
      const [now, setNow] = useState(() => new Date());
      const [tick, setTick] = useState(0);

      const SHIFT = useMemo(() => createVideoShift(BG_SHIFT), []);
      const shiftVideoRefs = useRef({});
      const shiftRef = useRef(null);
      const backgroundHandoff = useRef(null);
      const [shift, setShift] = useState(null);
      const [shiftError, setShiftError] = useState(null);
      const warmScene = backgroundSceneForView(view);
      const activeVideoKey = shift ? shift.key : null;
      useEffect(() => {
        if (BG_LIVE_STILL && BG_LIVE_STILL.matches) return;
        if (SHIFT) SHIFT.warm(shiftVideoRefs.current,warmScene,activeVideoKey);
      }, [warmScene,activeVideoKey]);
      /* Idle warms the finite route set; active playback freezes it until destination presentation. */
      useEffect(() => () => {
        if (shiftRef.current) { shiftRef.current.stop(); shiftRef.current = null; }
        if (SHIFT) SHIFT.dispose(shiftVideoRefs.current);
      }, []);
      const interruptShift = () => {
        if (!shiftRef.current) return;
        shiftRef.current.stop(); shiftRef.current = null; setShift(null);
      };
      const startShift = (fromScene, toScene, nextView) => {
        if (shiftRef.current) return true;
        setShiftError(null);
        if (BG_LIVE_STILL && BG_LIVE_STILL.matches) { setView(nextView); return true; }
        try {
          if (!SHIFT || !SHIFT.has(fromScene, toScene)) return false;
          const route=SHIFT.select(fromScene,toScene);
          const key = SHIFT.keyFor(route);
          const video = shiftVideoRefs.current[key];
          if (!video) return false;
          setShift({ key, scene: fromScene, leaving: true, dim: true, playing: false });
          const job = SHIFT.run(video, fromScene, toScene, {
            start: () => setShift(s => s ? {...s, playing:true} : s),
            swap: () => { setView(nextView); setShift((s) => (s ? { ...s, scene: toScene } : s)); },
            enter: () => setShift(s => s ? {...s, leaving:false, dim:false} : s),
            handoff: complete => { backgroundHandoff.current=complete;setShift(s => s ? {...s, awaitingBackground:true} : s); },
            fade: () => setShift(s => s ? {...s, fading:true} : s),
            error: error => setShiftError(error),
            done: () => { backgroundHandoff.current=null;shiftRef.current = null; setShift(null); },
          },route.variant);
          if (!job) { setShift(null); return false; }
          shiftRef.current = job;
          return true;
        } catch {
          interruptShift(); setShift(null); setView(nextView);
          setShiftError({code:'video.setup',message:'转场视频未能启动',hint:'页面已切换，可返回后重试。'});
          return true;
        }
      };

      useEffect(() => {
        const t1 = setInterval(() => { if (!shiftRef.current) setNow(new Date()); }, 1000);
        const t2 = setInterval(() => { if (!shiftRef.current) setTick((n) => n + 1); }, 1000);
        return () => { clearInterval(t1); clearInterval(t2); };
      }, []);

      const block = useMemo(() => BLOCKS.find((b) => b.id === blockId) || null, [blockId]);
      const group = useMemo(() => findGroup(groupId), [groupId]);
      const interiorView = ['worldview','group','module'].includes(view) || (view === 'block' && !['memory','voice'].includes(blockId));
      const list=useInstalledModules(view==='adapters'||view==='module');
      const planets=useMemo(()=>list.rows.map(row=>({...row.identity,id:row.packId,digest:row.digest,state:row.state,enableReady:row.enableReady,blockers:row.blockers,warnings:row.warnings,missingKernelJudgeLevels:row.missingKernelJudgeLevels,nativeControlConflicts:row.nativeControlConflicts})),[list.rows]);
      const moduleAdapter=planets.find(item=>item.id===moduleId);
      const moduleDetail=useModuleDetail(view==='module' ? moduleAdapter : null,list);
      const runtime=useModuleRuntime(list,moduleAdapter);
      const settings=useCapabilitySettings(list,moduleId,moduleDetail);
      const controls=moduleControls(moduleAdapter?.state,list.writeReady,moduleAdapter?.enableReady,runtime.pending);
      const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

      const back = () => {
        if (phase) return;
        if (closing) return;
        if (view === 'kernel') { if (onDismiss) onDismiss(); return; }
        if (view === 'worldview') { setView('nexus'); return; }
        if (view === 'nexus') { setView('inside'); return; }
        if (view === 'module') { setView('adapters'); return; }
        if (view === 'adapters') {
          if (railOpen) { setRailOpen(false); return; }
          if (startShift('extensions', 'home', 'kernel')) return;
          setView('kernel'); return;
        }
        if (view === 'block') { setView(groupId ? 'group' : 'inside'); return; }
        if (view === 'group') { if (group?.parent) setGroupId(group.parent); else setView('inside'); return; }
        if (view === 'inside') {
          // 关闭内核：前倾回正 + 淡出，然后回到外层
          if (startShift('kernel', 'home', 'kernel')) return;   // 能放转场就放；放不了才走下面原来的办法
          setClosing(true);
          setTimeout(() => { setView('kernel'); setClosing(false); }, 430);
        }
      };

      // 点内核：不再做"放大"转场，直接进内层；后仰/发光/投影升起由内层动画完成
      const goInside = () => {
        if (phase || shiftRef.current) return;
        if (startShift('home', 'kernel', 'inside')) return;
        setView('inside');
      };
      const goOutside = () => {
        if (phase || shiftRef.current) return;
        if (startShift('home', 'extensions', 'adapters')) return;
        setPhase('out');
        setTimeout(() => { setView('adapters'); setPhase(null); }, 560);
      };
      useEffect(() => {
        if (view !== 'nexus') return;
        const leave = e => {
          const frame = document.querySelector('.sc-nexus-frame');
          if (e.origin !== location.origin || !frame || e.source !== frame.contentWindow) return;
          if (e.data === 'surfcore:nexus-back') setView('inside');
          const tag = e.data === 'surfcore:nexus-worldview' ? '世界观' : e.data?.type === 'surfcore:nexus-memory' ? e.data.node : null;
          if (nexusNodeTags.includes(tag)) { setMemoryNode(tag); setView('worldview'); }
        };
        window.addEventListener('message',leave); return () => window.removeEventListener('message',leave);
      },[view]);
      const openBlock = (id) => { setBlockId(id); setView('block'); };
      const openGroup = (id) => {
        const g = findGroup(id);
        if (!g || g.pending) return;
        if (g.blocks.length === 1 && !g.groups?.length) {
          setGroupId(null);
          setBlockId(g.blocks[0]);
          setView('block');
          return;
        }
        setGroupId(id);
        setView('group');
      };
      const openModule = (id) => {
        setModuleId(id);
        setView('module');
        // The effective capability digest may have changed since the orbit was drawn.
        void list.refresh();
      };

      const toggleHidden = (id) => {
        setHidden((prev) => {
          if (!prev && list.phase!=='ready') return prev;
          const next = !prev ? list.rows.map(row=>row.packId).filter(other=>other!==id) : prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
          try { localStorage.setItem('surfcore.hidden', JSON.stringify(next)); } catch { return null; }
          return next;
        });
      };

      const visible = planets.filter((a) => hidden && !hidden.includes(a.id));
      const activeScene = shift ? shift.scene : backgroundSceneForView(view);   // 视频前段就准备好目标页背景

      const crumb = view === 'kernel' || view === 'inside' ? 'KERNEL'
        : view === 'worldview' ? 'NEXUS / '+memoryNode : view === 'nexus' ? 'KERNEL / NEXUS' : view === 'group' ? `KERNEL / ${group ? group.en : ''}`
          : view === 'block' ? `KERNEL / ${group ? group.en + ' / ' : ''}${block ? block.en : ''}`
            : view === 'adapters' ? 'ADAPTERS'
              : (moduleAdapter ? moduleAdapter.name.toUpperCase() : 'MODULE');

      return h(React.Fragment, null,
        h('style', null, CSS),
        h(Boundary, null, h('div', {
          className: 'sc-root', role: 'region', 'aria-label': 'SurfCore 主画框', tabIndex: 0,
          ref: viewportRef,
          onContextMenu: (e) => {
            if (isEditableContextTarget(e.target)) return;
            e.preventDefault();
            back();
          },   /* 全局右键 = 返回；输入控件内保留原生菜单 */
        }, h('div', { ref:frameRef, className: 'sc-frame-slot' }, h('div', { 'aria-busy':!!shift, className: 'sc-frame' + (shift ? ' shifting' : '') + (shift && shift.playing ? ' shift-playing' : '') + (shift && shift.reveal ? ' shift-reveal' : '') + (shift && shift.fading ? ' shift-fading' : '') + (shift && shift.dim ? ' shift-dim' : '') },   /* 固定画框：下面的内容都排在它里面 */
          h(BackgroundVideos,{scene:activeScene,playing:!shift||!shift.playing||!!shift.awaitingBackground,warming:!shift,onPresented:()=>backgroundHandoff.current?.()}),
          SHIFT ? h('div', { className:'sc-shift-video', 'aria-hidden':true }, BG_SHIFT.routes.map(route => {
            const key=SHIFT.keyFor(route);
            return h('video',{key,'data-route':key,'data-variant':route.variant,'data-active':String(activeVideoKey===key),ref:el=>{if(el)shiftVideoRefs.current[key]=el},muted:true,playsInline:true,preload:'auto',disablePictureInPicture:true,tabIndex:-1});
          })) : null,
          shiftError ? h('div', {className:'sc-shift-error',role:'status','data-code':shiftError.code}, shiftError.message+'。'+shiftError.hint, h('button',{className:'sc-btn ghost',onClick:()=>setShiftError(null)},'关闭')) : null,
          h(LightPaths),
          h('div', { className: 'sc-grid' }),
          h('div', { className: 'sc-scan' }),
          h('div', { className: 'sc-hud' },
            h('span', { className: 'sc-mark' }),
            h('span', { className: 'sc-title' }, 'SURFCORE'),
            h('span', { className: 'sc-badge' }, crumb),
            view !== 'kernel' ? h('button', { className: 'sc-crumb', onClick: back }, '← 返回') : null,
            h('span', { className: 'sc-spacer' }),
            h('span', { className: 'sc-clock' }, clock),
            h('span', { className: 'sc-badge', style: { color: '#67e8f9' }, title: '仅表示界面已载入；内核和模型状态以各功能页为准' }, '界面就绪'),
            h('span', { className: 'sc-build' }, BUILD),
            onDismiss ? h('button', { className: 'sc-hide-panel', 'aria-label': '收起 SurfCore', title: '收起 SurfCore', onClick: onDismiss }, '−') : null),

          h('div', { className: 'sc-stage' + (interiorView ? ' sc-interior' : '') + (shift && shift.leaving ? ' shift-leave' : '') },
            view === 'kernel' ? h('div', { className: `sc-zoomwrap${phase ? ` ${phase}` : ''}` },
              h('div', { className: 'sc-kernel-in' },
                h(KernelOuter, { onInside: goInside, onOutside: goOutside, tick }))) : null,
            view === 'inside' ? h('div', { className: 'sc-tiltwrap' },
              h('div', { className: 'sc-tilt' + (closing ? ' out' : '') },
                h(KernelDeck, { readHidden:readHiddenPlanets, onOpenNexus:() => setView('nexus'), onOpenGroup: openGroup, reflexFace, onReflexFlip: () => setReflexFace(face => face === 'reflex' ? 'consciousness' : 'reflex') }))) : null,
            view === 'worldview' ? h(WorldviewPage,{key:memoryNode,node:memoryNode,onBack:back}) : null,
            view === 'nexus' ? h('iframe',{className:'sc-nexus-frame',title:'自主意识行为环',src:'/surfcore-api/nexus/'}) : null,
            view === 'group' && group ? h('div', { className: 'sc-enter', style: { position: 'absolute', inset: 0 } },
              h(GroupPage, { group, onOpen: openBlock, onOpenGroup: openGroup, onBack: back })) : null,
            view === 'block' && block ? h('div', { className: 'sc-enter', style: { position: 'absolute', inset: 0 } },
              h(BlockPage, { block, onBack: back, onMemoryGuideVisible: setMemoryGuideVisible, tasks: memoryTasks, voiceTasks, imageTasks, imageModelTasks, sensesTasks, senseModelTasks, sensesDraft, onOpenSense: kind => openBlock('sense-' + kind) })) : null,
            view === 'adapters' ? h('div', { className: 'sc-enter', style: { position: 'absolute', inset: 0 } },
              h('div', { className: 'sc-adapters' },
                h(Rail, {
                  list,open: railOpen,
                  onToggle: () => setRailOpen((v) => !v),
                  hidden,
                  onToggleHidden: toggleHidden,
                }),
                h('div', { style: { position: 'relative', flex: 1, minWidth: 0 } },
                  h(Galaxy, { adapters: visible, phase:list.phase, onOpen: openModule })))) : null,
            view === 'module' ? h(ModulePage, { key:moduleId,adapter: moduleAdapter,list,detail:moduleDetail,controls,runtime,settings,onBack: back }) : null),

          h(BackgroundTaskTray, { visible: memoryTasks.items.length || memoryTasks.phase === 'unknown' || voiceTasks.items.length || imageTasks.items.length || imageTasks.pendingKey || imageModelTasks.operations.length || imageModelTasks.pendingKey || sensesTasks.items.length || sensesTasks.pendingKey || senseModelTasks.operations.length || senseModelTasks.pendingKey },
            h(MemoryTaskDock, { tasks: memoryTasks }),h(VoiceTaskDock, { tasks: voiceTasks }),h(ImageTaskDock, { tasks: imageTasks }),h(ImageModelTaskDock, { tasks: imageModelTasks }),h(SensesTaskDock, { tasks: sensesTasks }),h(LocalModelTaskDock, { tasks: senseModelTasks, label: '感官' })),
          h('div', { className: 'sc-flow' },
            h('span', { className: 'sc-pill' }, '四段刚性'),
            h('span', null, view === 'adapters'
              ? '星环 = 大适配器的接口位 · 每个点是一个小适配器 · 名字与版本读自它自己的 pack.json'
              : view === 'block'
                ? ['reflex', 'memory', 'voice', 'lexicon', 'expression', 'sticker', 'image-generation'].includes(blockId) ? '操作结果以当前内核返回的状态为准' : '这一页的数据来自能力清单与内核设置声明（构建时打进来）'
                : view === 'group'
                  ? (group?.id === SETTINGS_GROUP.id ? '右键返回内核页' : '这一组只是区块入口；点进去才是该块的能力/设置')
                  : '中心 = 内核 · 外环 = 适配器星环 · 右键任何地方返回')),
        ))),
          h(ButlerPanelAnchor, {frameRef}, view === 'kernel' && !shift && h(VersionNotice), h(ButlerShell, {
            route: inMemoryGuide ? 'block:memory:guide' : view==='group' ? 'group:'+group?.id : view==='block' ? 'block:'+block?.id : view,
            pageName: inMemoryGuide ? '记忆使用说明' : ({kernel:'主界面', inside:'内核', adapters:'扩展', module:'模块能力清单', nexus:'自主意识', worldview:memoryNode, group:group?.name, block:block?.name})[view] || '当前页面',
          })),
          h(ButlerInterceptions,{detailTarget})),
      );
    }

    return {
      __panel: Panel,
      __pages: { ImageGenerationPage, ImageJobCard, ImageConfiguration, ImageResearchPage, PictureLibraryPage, PictureCard, BrainPage, KernelPower, MemoryPage, MemoryGuidePage, NarrativePane, VectorPane, VectorConfigTab, LocalModelsTab, ProviderModelsTab, MemorySettingsPanel, MemoryModeDialog, MemorySnapshotNote, MemRecordRow, LibraryPane, MemorySpacePane, MemorySpaceCanvas, MemSourceTag, VoiceControlPage, VoiceModelCard, VoiceProviderPanel, VoiceImportDialog, VoiceRelinkDialog, VoiceSynthDialog, LexiconPage, LexiconCandidate },
      __backgroundScene: backgroundSceneForView,
      __memoryApi: memApi,
      __memoryRequest: memRequest,
      __memoryHooks: { useMemoryLoad, useMemoryAction, useMemoryJob, useMemoryTasks, useVoiceTasks },
      __memoryTaskDock: MemoryTaskDock,
      __voiceTaskDock: VoiceTaskDock,
      __lexiconApi: lexiconApi,
      __memorySpace: { project: memSpaceProject, layout: memSpaceLayout, color: memSpaceColor, limit: MEM_SPACE_LIMIT },
      __guards: { isEditableContextTarget },
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'surfcore-floating', order: 10,
        }, FloatingShell));
      },
    };
  },
});
