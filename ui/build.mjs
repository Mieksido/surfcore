/**
 * 构建 client.js：只打包界面所需的清单与能力信息（壳只陈列，不推断）
 *   ① 已安装模块随宿主列表读取（行星与扩展栏共享）
 *   ② docs/persona-core/capability-map.json  内核各区块的真实能力与状态
 *   ③ kernel/settings/limits.js          可调设置声明（默认值/代价）
 * 记忆正文属于用户私有数据，只能通过宿主接口读取，禁止进入静态构建产物。
 *
 * 跑法：node build.mjs [--root <目标工程根目录>]
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Script } from 'node:vm';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const i = args.indexOf('--root');
const root = path.resolve(i >= 0 ? args[i + 1] : path.join(here, '..'));

const readJson = (p, fallback) => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); }
  catch { return fallback; }
};

/* ── ② 内核区块的真实能力（从能力清单里取） ─────────────────────── */
const capMap = readJson(path.join(root, 'docs', 'persona-core', 'capability-map.json'), { modules: [] });
const KERNEL_MODULES = (capMap.modules ?? []).filter((m) => m.layer === 'kernel');

/** 区块 → 它对应的内核模块（识图没有自己的模块，算在表达层） */
const BLOCK_MODULES = {
  purpose: ['kernel.purpose'],
  memory: ['kernel.memory'],
  attention: ['kernel.attention'],
  expression: ['kernel.brain', 'kernel.expression', 'kernel.conversation'],
  voice: ['kernel.voice'],
  vision: ['kernel.expression'],
  'sense-vision': ['kernel.senses'],
  'sense-hearing': ['kernel.senses'],
  lexicon: ['kernel.lexicon'],
  sticker: ['kernel.sticker'],
  'image-generation': ['kernel.image-generation'],
  closure: ['kernel.closure'],
  settings: ['kernel.settings'],
  support: ['kernel.support', 'kernel.store'],
};

const blocks = {};
for (const [blockId, moduleIds] of Object.entries(BLOCK_MODULES)) {
  const caps = [];
  for (const modId of moduleIds) {
    const mod = KERNEL_MODULES.find((m) => m.id === modId);
    if (!mod) continue;
    for (const c of mod.capabilities ?? []) {
      caps.push({ name: String(c.name), status: String(c.status), evidence: String(c.evidence ?? '') });
    }
  }
  blocks[blockId] = { capabilities: caps, modules: moduleIds };
}

/* ── ③ 可调设置声明；用户当前值由管理接口读取 ─────────────────── */
let settingsDecl = [];
try {
  const mod = await import(pathToFileURL(path.join(root, 'kernel', 'settings', 'limits.js')).href);
  settingsDecl = mod.KERNEL_SETTINGS ?? [];
} catch (error) {
  console.warn(`读不到内核设置声明：${error.message}`);
}

/* ── ③b 记忆快照 ────────────────────────────────────────────────
 * 用户记忆正文、索引和当前模型都不进入 client.js；实时数据只经 Host API 读取。
 */
const memory = { controlAvailable: false };

const settings = settingsDecl.map((f) => ({
  key: String(f.key),
  label: String(f.label),
  description: String(f.description ?? ''),
  cost: String(f.cost ?? ''),
  options: Array.isArray(f.options) ? f.options : [],
  value: f.defaultValue,
  isDefault: true,
  block: String(f.key).startsWith('memory.') ? 'memory' : 'settings',
}));

/* ── 生成 ──────────────────────────────────────────────────────── */
const stamp = process.env.SOURCE_DATE_EPOCH === undefined ? new Date() : new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000);
const pkg = JSON.parse(fs.readFileSync(path.join(here, 'version.json'), 'utf8'));
const buildTag = `UI v${pkg.version} · ${stamp.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/* Four original videos, embedded like existing art so the host needs no new asset route.
 * Missing/invalid media is a build failure, never a silent fallback to the old silhouettes. */
const videoDir = path.join(here, 'art', 'video-shift');
const videoManifest = JSON.parse(fs.readFileSync(path.join(videoDir, 'videos.json'), 'utf8'));
const expectedVideoRoutes = new Set(['home:kernel:normal','kernel:home:normal','home:extensions:normal','extensions:home:normal','home:kernel:easter']);
let videoBytes = 0;
const BG_SHIFT = { easterProbability:videoManifest.easterProbability, swapSeconds:videoManifest.swapSeconds, enterSeconds:videoManifest.enterSeconds, routes:videoManifest.routes.map(item => {
  const key = `${item.from}:${item.to}:${item.variant}`;
  const expectedDuration=item.from==='extensions'||item.to==='extensions'?1.5:2.3;
  if (!expectedVideoRoutes.delete(key) || !/^[a-z-]+\.mp4$/.test(item.file) || Math.abs(item.duration-expectedDuration)>.001) throw new Error(`转场视频配置错误：${key}`);
  const bytes = fs.readFileSync(path.join(videoDir, item.file)); videoBytes += bytes.length;
  if(crypto.createHash('sha256').update(bytes).digest('hex')!==item.sha256)throw new Error('转场视频摘要不符：'+key);
  return {from:item.from,to:item.to,variant:item.variant,duration:item.duration,width:item.width,height:item.height,src:'data:video/mp4;base64,'+bytes.toString('base64')};
}) };
if (expectedVideoRoutes.size) throw new Error('转场视频缺少方向：'+[...expectedVideoRoutes].join(', '));
const shiftLog = `内核2.3秒/扩展1.5秒+15%彩蛋，${(videoBytes / 1024 / 1024).toFixed(1)} MiB`;

const templatePath = path.join(here, 'client.template.js');
const template = fs.readFileSync(templatePath, 'utf8');
const sourceLibPath = path.join(here, 'src', 'lib', 'source.js');
if (!fs.existsSync(sourceLibPath)) { console.error(`找不到来源映射：${sourceLibPath}`); process.exit(1); }
const sourceLib = fs.readFileSync(sourceLibPath, 'utf8')
  .replace(/^export\s+/gm, '')
  .trim();
const voiceLibPath = path.join(here, 'src', 'lib', 'voice-control.js');
if (!fs.existsSync(voiceLibPath)) { console.error(`找不到语音控制面 API：${voiceLibPath}`); process.exit(1); }
const voiceLib = fs.readFileSync(voiceLibPath, 'utf8')
  .replace(/^export\s+/gm, '')
  .trim();
const lexiconLib = fs.readFileSync(path.join(here, 'src', 'lib', 'lexicon.js'), 'utf8').replace(/^export\s+/gm, '').trim();
const shiftLib = fs.readFileSync(path.join(here, 'src', 'lib', 'video-shift.js'), 'utf8').replace(/^export\s+/gm, '').trim();
const backgroundVideoDir = path.join(here, 'art', 'video-background');
const backgroundVideoManifest = JSON.parse(fs.readFileSync(path.join(backgroundVideoDir, 'videos.json'), 'utf8'));
const expectedScenes = new Set(['home','kernel','extensions','home-action-1','home-action-2']);
let backgroundVideoBytes = 0;
const BG_VIDEOS = { playbackRate:1, scenes:[...backgroundVideoManifest.scenes,...backgroundVideoManifest.actions].map(item => {
  if (!expectedScenes.delete(item.scene) || item.file !== item.scene+'.mp4' || !(item.duration>0) || !(item.width>0&&item.height>0) || Math.abs(item.width/item.height-4/3)>.001) throw new Error(`动态背景视频清单错误：${item.scene}`);
  const media = fs.readFileSync(path.join(backgroundVideoDir,item.file));
  if(crypto.createHash('sha256').update(media).digest('hex')!==item.sha256)throw new Error('动态背景视频摘要不符：'+item.scene);
  backgroundVideoBytes += media.length;
  return {scene:item.scene,duration:item.duration,width:item.width,height:item.height,loopCrossfadeMs:item.loopCrossfadeMs,poster:'data:image/webp;base64,'+fs.readFileSync(path.join(backgroundVideoDir,item.scene+'.webp')).toString('base64'),src:'data:video/mp4;base64,'+media.toString('base64')};
}) };
if (expectedScenes.size) throw new Error('动态背景视频缺少页面：'+[...expectedScenes].join(', '));
const backgroundVideoLib = ['background-video.js','ambient-action.js'].map(file=>fs.readFileSync(path.join(here,'src','lib',file),'utf8').replace(/^export\s+/gm,'').trim()).join('\n');
const brainLib = fs.readFileSync(path.join(here, 'src', 'lib', 'brain.js'), 'utf8').replace(/^export\s+/gm, '').trim();
const brainPage = fs.readFileSync(path.join(here, 'src', 'brain-page.js'), 'utf8');
const reflexLib = fs.readFileSync(path.join(here, '..', 'kernel', 'settings', 'reflex.js'), 'utf8').replace(/^export\s+/gm, '') + '\n'
  + fs.readFileSync(path.join(here, 'src', 'lib', 'reflex.js'), 'utf8').replace(/^import .*;\r?$/gm, '').replace(/^export\s+/gm, '') + '\n'
  + ['reflex-mods.js', 'reflex-groups.js', 'reflex-panel.js'].map(file =>
    fs.readFileSync(path.join(here, 'src', 'lib', file), 'utf8').replace(/^export\s+/gm, '')
  ).join('\n');
const reflexStyles = fs.readFileSync(path.join(here, 'src', 'reflex-groups.css'), 'utf8');
const reflexPage = 'const REFLEX_GROUP_CSS = ' + JSON.stringify(reflexStyles) + ';\n'
  + ['extension-zip-install.js','reflex-mods-page.js','reflex-page.js','reflex-panel.js','reflex-share.js','reflex-arc-board.js','reflex-groups.js'].map(file=>fs.readFileSync(path.join(here,'src',file),'utf8')).join('\n');
const picturesLib = fs.readFileSync(path.join(here, 'src', 'lib', 'pictures.js'), 'utf8').replace(/^export\s+/gm, '').trim();
const picturesPage = fs.readFileSync(path.join(here, 'src', 'picture-library-page.js'), 'utf8');
const imageLib = [fs.readFileSync(path.join(here, 'src', 'lib', 'image-generation.js'), 'utf8'), fs.readFileSync(path.join(here, 'src', 'lib', 'image-generation-research.js'), 'utf8')].map(x => x.replace(/^export\s+/gm, '').trim()).join('\n');
const imageTasksLib = fs.readFileSync(path.join(here, 'src', 'lib', 'image-tasks.js'), 'utf8').replace(/^export\s+/gm, '').trim();
const imagePage = fs.readFileSync(path.join(here, 'src', 'image-generation-page.js'), 'utf8');
const imageModelsLib = ['local-models.js', 'image-models.js', 'sense-models.js'].map(file => fs.readFileSync(path.join(here, 'src', 'lib', file), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export\s+/gm, '').trim()).join('\n');
const imageModelsPage = fs.readFileSync(path.join(here, 'src', 'image-models-page.js'), 'utf8');
// 感官 UI 的纯图片形状检查会内联进 client.js。正常构建从目标根目录读取；
// 私有记忆构建门禁使用只含清单的临时根目录，此时回退到源码目录，避免把
// 运行时状态或用户记忆当成 UI 构建输入。
const imageShapePath = path.join(root, 'kernel', 'memory', 'image-shape.js');
const imageShapeSource = fs.existsSync(imageShapePath)
  ? imageShapePath
  : path.join(here, '..', 'kernel', 'memory', 'image-shape.js');
const imageShapeLib = fs.readFileSync(imageShapeSource, 'utf8').replace(/^export\s+/gm, '');
const sensesLib = imageShapeLib + '\n' + ['senses.js', 'senses-tasks.js', 'senses-dialogue.js', 'senses-draft.js', 'senses-materials.js', 'image-copy.js', 'audio-copy.js', 'video-frames.js', 'sense-media.js'].map(file => fs.readFileSync(path.join(here, 'src', 'lib', file), 'utf8').replace(/^export\s+/gm, '').replace(/^import \{ inspectImageShape \} from [^\n]+;\r?$/m, '').trim()).join('\n');
const sensesPage = ['senses-dialogue.js', 'senses-video.js', 'senses-materials.js', 'sense-media.js', 'senses-page.js'].map(file => fs.readFileSync(path.join(here, 'src', file), 'utf8')).join('\n');
for (const ph of ['__BUILD__', '__KERNEL_DATA__', '__BG_SHIFT__', '__BG_VIDEOS__', '__BACKGROUND_VIDEO_LIB__', '__SHIFT_LIB__', '__MEMORY_DATA__', '__SOURCE_LIB__', '__VOICE_CONTROL_LIB__', '__LEXICON_LIB__', '__IMAGE_LIB__', '__IMAGE_PAGE__']) {
  if (!template.includes(ph)) { console.error(`模板缺占位符 ${ph}`); process.exit(1); }
}

const butlerArt = Object.fromEntries(['logo','avatar','dialog','modal','interception','wink','cuddle','quiet','smile','pout','cookie','yawn','cake','portrait','full-portrait','three-views','full-portrait-hd','wink-hd','three-views-hd'].map(key => [key,
  'data:image/webp;base64,' + fs.readFileSync(path.join(here,'art','butler',key + '.webp')).toString('base64')]));
butlerArt['tea-header'] = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(here,'art','butler','tea-header.jpg')).toString('base64');
// Electron loads the UI from a file origin. Ship the approved PNG bytes with the
// client just like the launcher, using the public release allowlist as input.
const paperDirectory = 'ui/art/octivia-paper/';
const releaseFiles = JSON.parse(fs.readFileSync(path.join(here, '../tools/core-release-files.json'), 'utf8'));
const paperImages = Object.fromEntries(releaseFiles
  .filter(file => /^ui\/art\/octivia-paper\/(?:av\/)?[a-z0-9_-]+\.png$/.test(file))
  .map(file => [file.slice(paperDirectory.length),
    'data:image/png;base64,' + fs.readFileSync(path.join(here, '..', file)).toString('base64')]));
const covenantFile = path.join(here, '..', 'docs', 'persona-core', '外接模块开发者公约.md');
const covenantUrl = 'data:text/markdown;charset=utf-8;base64,' + fs.readFileSync(covenantFile).toString('base64');
const paperSource = name => fs.readFileSync(path.join(here,'src','octivia-paper',name),'utf8');
const out = template
  .replace('/* __INTERIOR_THEME__ */', () => fs.readFileSync(path.join(here,'src','interior-theme.css'),'utf8'))
  .replace('/* __BUTLER_SHELL__ */', () => 'const BUTLER_ART = ' + JSON.stringify(butlerArt) + ';\n' + ['butler-duties.js','butler-art-viewer.js','butler-guide.js','butler-about.js','butler-interceptions.js','practice-coding.js','butler-shell.js'].map(file=>fs.readFileSync(path.join(here,'src',file),'utf8')).join('\n'))
  .replace('/* __OCTIVIA_BOOK__ */', () => 'const developerCovenantUrl = ' + JSON.stringify(covenantUrl) + ';\nconst paperImages = ' + JSON.stringify(paperImages) + ';\nconst asset = name => paperImages[name];\n' + ['tab-layout.js','overview-overlays.js','launcher.js','book.js'].map(paperSource).join('\n'))
  .replace('/* __BUTLER_STYLES__ */', () => fs.readFileSync(path.join(here,'src','butler-shell.css'),'utf8') + '\n@scope (.sc-paper-host) {\n' + ['book.css','paper.css','duties.css'].map(paperSource).join('\n') + '\n}\n' + paperSource('host.css'))
  .replace('/* __SOURCE_LIB__ */', () => sourceLib)
  .replace('/* __VOICE_CONTROL_LIB__ */', () => voiceLib)
  .replace('/* __LEXICON_LIB__ */', () => lexiconLib)
  .replace('/* __BRAIN_LIB__ */', () => brainLib)
  .replace('/* __BRAIN_PAGE__ */', () => brainPage)
  .replace('/* __REFLEX_LIB__ */', () => reflexLib)
  .replace('/* __REFLEX_PAGE__ */', () => reflexPage)
  .replace('/* __PICTURES_LIB__ */', () => picturesLib)
  .replace('/* __PICTURES_PAGE__ */', () => picturesPage)
  .replace('/* __IMAGE_LIB__ */', () => imageLib + '\n' + imageTasksLib + '\n' + imageModelsLib)
  .replace('/* __IMAGE_PAGE__ */', () => imageModelsPage + '\n' + imagePage)
  .replace('/* __SENSES_LIB__ */', () => sensesLib)
  .replace('/* __FLOATING_SHELL__ */', () => fs.readFileSync(path.join(here, 'src/lib/floating-shell.js'), 'utf8'))
  .replace('/* __SENSES_PAGE__ */', () => sensesPage)
  .replace('/* __SHIFT_LIB__ */', () => shiftLib)
  .replace('/* __BACKGROUND_VIDEO_LIB__ */', () => backgroundVideoLib+'\n'+fs.readFileSync(path.join(here,'src','background-videos.js'),'utf8'))
  .replace('/* __WORLDVIEW_PAGE__ */', () => fs.readFileSync(path.join(here,'src','worldview-page.js'),'utf8'))
  .replace('/* __KERNEL_ABILITIES__ */', () => fs.readFileSync(path.join(here,'src','kernel-abilities.js'),'utf8'))
  .replace('/* __MODULE_PLANETS__ */', () => fs.readFileSync(path.join(here,'src','module-planets.js'),'utf8'))
  .replace('__KERNEL_DATA__', () => JSON.stringify({ blocks, settings }, null, 2))
  .replace('__MEMORY_DATA__', () => JSON.stringify(memory))
  .replace(() => JSON.stringify(BG_SCENES))
  .replace('__BUILD__', () => JSON.stringify(buildTag))
  .replace('__BUTLER_UI_VERSION__', () => JSON.stringify(pkg.version))
  .replace('__BG_SHIFT__', () => JSON.stringify(BG_SHIFT))
  .replace('__BG_VIDEOS__', () => JSON.stringify(BG_VIDEOS));

// 先确认整个产物可解析，再替换正在使用的UI文件。
new Script(out, { filename: 'client.js' });
fs.writeFileSync(path.join(root, 'client.js'), out, 'utf8');

/* 一致性门禁：单包 UI 的模块注册 id 必须等于包名。
 * 否则 DSH client-modules 会按包名查不到工厂，回退重复加载并触发
 * duplicate factory registration（2026-11-13 真机事故）。
 */
const rootPkg = readJson(path.join(root, 'package.json'), {});
const moduleId = /id:\s*'([^']+)'/.exec(out)?.[1] || '';
if (rootPkg.name && moduleId !== rootPkg.name) {
  console.error(`[build-ui] 模块 id (${moduleId || '空'}) 不等于包名 (${rootPkg.name})`);
  process.exit(1);
}

console.log('已生成 client.js');
console.log(`  内核区块 ${Object.keys(blocks).length} 个，能力 ${Object.values(blocks).reduce((n, b) => n + b.capabilities.length, 0)} 条`);
console.log(`  可调设置 ${settings.length} 项`);
console.log('  记忆正文：未写入 client.js（由宿主接口读取）');
console.log(`  循环背景 ${(backgroundVideoBytes / 1024 / 1024).toFixed(1)} MiB，三页24fps视频`);
console.log(`  切页转场 ${shiftLog}`);
console.log(`  构建标识：${buildTag}`);
