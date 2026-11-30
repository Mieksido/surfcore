const BUTLER_SECTIONS = [
  ['职能','你可以选哪些一级能力交给我监管，把这组选择存成预设。我看这次操作会不会越过你定的底线。即使我放行，也要鲸鱼娘自己愿意才会做。停止监管后，就由她自己决定。'],
  ['使用','主人，右页是您刚才那一页的完整说明，括号里写着第几句和总句数。想听我一句一句讲，就合上书，把鼠标移到我的头像上，点「本页使用说明」。要下载本地模型，可以翻旁边的「获取资源」书签。'],
  ['开发','翻开右页，您可以阅读《开发者须知》，并下载制作外接模块用的《开发者公约》。'],
  ['社区','打开社区平板，浏览工坊和作品详情。'],
  ['公告','打开公告平板，查看维护者发布的消息。'],
  ['关于','查看 SurfCore 和已安装模块的版本，也可以在这里检查 SurfCore 更新。'],
];
const BUTLER_INFO_TITLES = {butlerIntro:'关于管家系统', surfcoreIntro:'关于 SurfCore'};

function ButlerHorizontalReader({label, children}) {
  const reader = useRef(null);
  useEffect(() => {
    const el = reader.current;
    const wheel = event => {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
      if (el.scrollWidth <= el.clientWidth) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY * unit;
    };
    el.addEventListener('wheel', wheel, {passive:false});
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return h('div', {className:'sc-maid-horizontal', ref:reader, role:'region', 'aria-label':label, tabIndex:0}, children);
}

function ButlerOverview({onOpen}) {
  return h('div', {className:'sc-maid-reader sc-maid-overview'},
    h('div', {className:'sc-maid-section-list', role:'region', 'aria-label':'栏目说明', tabIndex:0}, h('dl', null, BUTLER_SECTIONS.map(([name,copy]) =>
      h('div', {key:name}, h('dt', null, name), h('dd', null, copy))))),
    h('div', {className:'sc-maid-info-actions'}, Object.entries(BUTLER_INFO_TITLES).map(([id,label]) =>
      h('button', {type:'button', key:id, 'aria-haspopup':'dialog', onClick:event=>onOpen(id,event.currentTarget)}, label))));
}

function ButlerInfoPopup({topic, closeButton, inline = false}) {
  const [art, setArt] = useState(null);
  const trigger = useRef(null);
  React.useLayoutEffect(() => {
    if (!art && trigger.current) trigger.current.focus({preventScroll:true});
  }, [art]);
  const thumbnail = (key, label) => h('button', {type:'button', className:'sc-maid-art-thumb',
    title:'点击放大', 'aria-label':'放大'+label, onClick:event=>{
      trigger.current = event.currentTarget;
      const img = trigger.current.querySelector('img');
      if (img.naturalHeight) setArt({key,label,ratio:img.naturalWidth/img.naturalHeight});
    }}, h('img', {src:BUTLER_ART[key], alt:label, draggable:false}));
  const returnToIntro = event => {
    event.preventDefault(); event.stopPropagation(); setArt(null);
  };
  return h(inline ? 'section' : ButlerPopup, {className:art?'sc-maid-info sc-maid-art-expanded':'sc-maid-info', ...(inline ? {} : {showArt:false}),
    ...(inline ? {} : {closeButton:art ? h('button', {type:'button', className:'sc-maid-close', 'aria-label':'返回介绍', title:'返回介绍', onClick:returnToIntro}, '×') : closeButton}),
    onKeyDown:event=>{ if (art && event.key==='Escape') returnToIntro(event); },
    onContextMenu:event=>{ if (art) returnToIntro(event); }},
    h('h2', null, art ? art.label : BUTLER_INFO_TITLES[topic]),
    art && inline && h('button',{onClick:returnToIntro},'返回介绍'),
    art && h(ButlerArtViewer, {art}),
    h('div', {hidden:!!art}, topic === 'surfcoreIntro' ? h('p', null, 'SurfCore 的介绍待补充。') :
      h(ButlerHorizontalReader, {label:'管家介绍'}, h('div', {className:'sc-maid-info-pages'},
        h('section', null, thumbnail('full-portrait','奥可缇维亚全身立绘'),
          h('div', null, h('h3', null, '奥可缇维亚'), h('p', null, '大小姐能够自由探索网络空间令人高兴，但她难免会做出一些出格的事情。主人可以将底线与法则交给我，我会在她即将犯错时好好地控制她。当然，她绝大多数的自主行为我都不会干涉。'))),
        h('section', null, thumbnail('wink','抱着小章鱼的奥可缇维亚'),
          h('p', null, '在各个页面，需要提醒时我会陪着你。想知道眼前的按钮怎么用，随时打开「使用」来找我。')),
        h('section', {className:'sc-maid-three-views'}, thumbnail('three-views','奥可缇维亚三视图：正面、侧面和背面'))))));
}
// Each entry is one spoken sentence. Both the book and the dialogue print these same lines.
const modelResourceHelp = '点「获取本地模型资源」，挑好网盘再点「默认浏览器打开」，我书里的「获取资源」书签也能找到同一份资源。';
const memoryInstallHelp = [
  '网盘的记忆目录里有一个运行时 ZIP 和三个可选的本地模型。',
  '主人，无论您用本地模型还是服务商模型，都请先下载 surfcore-embedding-runtime.zip，回到记忆页点「导入运行时ZIP」。',
  '想在本机算向量，从 BGE-small、BGE-M3 和 Qwen3-Embedding 三个模型里挑一个下载，点「导入ZIP模型包」，再启动并选用它。',
  '选服务商时，导入运行时后就可以配置服务商的嵌入模型，本地模型可以留在未启动状态。',
];
const senseResultsHelp = [
  '在「识别记录」里读完结果，觉得值得留下，再点「保存为私密记忆」。',
  '想让大小姐比较几份材料，就勾「用于提问」，视觉和听觉的结果加起来最多选五份。',
  '写好问题，确认把选中的识别文字交给大脑，再点「使用所选结果提问」，这次提问可能产生模型费用。',
  '下次想接着看答案，点「取回上次回答」就能读回本机留下的那一份。',
];
const pageHelp = {
  kernel: [
    '主人，点中央内核，我带您去看大小姐的大脑、记忆和感官。',
    '要给她添一个外接模块，请点围着内核的星环，扩展包从那里导入。',
    '初次使用时，可以先看我头像旁的「版本须知（必读）」，读完点「关闭」就回到这里。',
    '想把我挪到顺手的位置，按住我的头像拖过去就好，下次重新打开 DSH 我会回到左下角。',
    '把鼠标移到我头像上可以听本页说明，直接点头像就能翻开手册慢慢读。',
  ],
  inside: [
    '主人，点「启动内核」，就能看到大小姐各项功能的启动结果。',
    '遇到「状态未知」，先点「刷新状态」核对，读完出问题的那一项，再决定要不要「重试启动」。',
    '进「大脑」可以为各个会话选模型、改提示词，进「记忆」可以翻记录、选读取方式。',
    '想让大小姐看图或听写，请进「感官」，想听她说话或准备图片，请进「表达」。',
    '点「自主意识」能看她的行为环，卡片下方的双箭头可以翻到「条件反射」。',
    '进「自主意识」后往下看「信息流」，点开一条能看框架图，也能导出范本，改成您自己的流程再导入。',
    '想给大小姐添一项自己设计的本领，点「内核能力清单」，再用「导入内核、能力或界面包」选您做好的 JSON 文件。',
  ],
  adapters: [
    '主人，这里每颗模块星球都有自己的能力清单，点一颗就能看它能替大小姐做什么。',
    '要装完整模块，请展开左侧「扩展」，点标题旁的「导入」，选好模块包后点「检查 ZIP」。',
    '对照清单看过能力、反射弧和版本，再确认安装，同名模块正在运行时先去星球里停用它。',
    '安装途中断开连接，可以点「核对安装状态」看实际装了哪个版本。',
    '点「收回」能把星球从轨道上藏起来，想找回来就在列表里点「加入轨道」。',
    '如果确实要移除模块，再点它旁边的「卸载」，核对名称后确认。',
  ],
  module: [
    '主人，您点开哪颗星球，都可以这样读它的能力清单。',
    '一张卡写一项本领，先读名字和说明，看看用它会做什么，卡上的编号能帮您认准同一项能力。',
    '左栏收着禁用的能力，右栏列着启用的能力，模块本身有没有启动要看页首的状态。',
    '开关管这项本领能不能用，闸门等级管每次使用时由谁判断。',
    '一级能力交给我监管时，我按您定的条件看这一次操作，大小姐也会给出她自己的答复。',
    '二级能力由大小姐自己判断，您可以把我负责的一级条件留在管家手册的「职能」里管理。',
    '要改开关或等级，先看模块是否已停用，按钮可用后再改，等清单显示新的设置。',
    '要把一项能力升为一级，按提示填好这项能力的监管条件。',
    '想记住一套开关、等级和一级条件，在「能力预设」里给组合起名，点「保存当前组合」。',
    '下次选中那套组合再点「应用预设」，想添一项新本领就用「导入能力工具 ZIP」检查工具包。',
    '想看这颗星球的自动反应，请回内核翻到「条件反射」，按模块名找它的反射弧。',
  ],
  'block:expression': [
    '主人，大脑把大小姐要做的事分给各个会话，展开一张会话卡就能看它负责什么。',
    '在「编辑提示词」里，固定部分写每次都要遵守的要求，可变部分写本次要带进来的材料，改好点「保存提示词」。',
    '想自己添一个会话，展开「新建会话」，起好名字、填好提示词，再点「创建会话」。',
    '到页下方选好服务商和模型，点「加入可选模型」，上面的会话就能从列表里选它。',
    '回到要调整的那张卡，选模型并点「保存会话选择」，也可以让这个会话跟随 DSH 当前模型。',
    '如果您改的是大脑的模型设置，请点「保存设置」，测试模型会实际发出一次请求，服务商可能收费。',
    '要看眼下谁在处理事情，勾「只看正在处理的职责」，再点「刷新会话」核对。',
  ],
  'block:memory': [
    '主人，想翻大小姐记下的事，先看看「记忆读取方式」里选的是哪一套。',
    '切换读取方式后，两套记忆都会继续保存，点「刷新状态」能核对现在选用的方式。',
    '想知道一条记录从哪里来、在什么场合可以用，点「使用说明」看看原件、分析和来源标签。',
    modelResourceHelp, ...memoryInstallHelp,
    '导入完成后选好嵌入模型并建立索引，已编码和待编码的数量能告诉您还剩多少记忆要整理。',
  ],
  'block:memory:guide': [
    '主人，我陪您分清原件、分析与规律，这样回头找一条记忆时就知道该看哪儿了。',
    '普通记忆留着原来的材料和对它的分析，世界观留着大小姐从这些材料里学到的规律。',
    '来源标签记着材料来自哪里、当时是公开场合还是私聊，用到一条规律时也会考虑它的来源。',
    modelResourceHelp, ...memoryInstallHelp,
    '读完点「返回记忆」，或在说明正文上点右键，就能回去选模型和看索引进度。',
  ],
  'group:senses': [
    '主人，图片交给「视觉」，要把人说的话写下来，就进「听觉」。',
    '这两处各选各的模型，您可以一边用本地模型，另一边用服务商。',
    '点进视觉或听觉页的「获取本地模型资源」，选网盘下载对应模型包，再回到刚才那页导入、启动并选用。',
    '想一起问两份材料，可以在识别完成后分别勾选结果，再把问题交给大小姐。',
  ],
  'block:sense-vision': [
    '主人，把要看的图片交给视觉，您可以写下希望大小姐特别留意的地方。',
    modelResourceHelp,
    '从网盘下载视觉模型包后，回到本页导入，等本地模型启动好，再选用它来识图。',
    '若选择服务商，先核对图片和这次的上传授权，再点「开始识别」，服务商可能收费。',
    '在「识别记录」里看这次读出了什么，较早的结果可以点「查看历史」翻回去。',
    ...senseResultsHelp,
  ],
  'block:sense-hearing': [
    '主人，把有人声的音频交给听觉，我会带您找到转写出来的文字。',
    modelResourceHelp,
    '从网盘下载听觉模型包后，回到本页导入并启动，选用它，再挑要转写的音频。',
    '使用服务商时，核对音频并同意本次上传，再点「开始识别」，转写可能收费。',
    '如果等了一会儿还没看到结果，先点「刷新任务」，核对这段音频有没有提交成功。',
    ...senseResultsHelp,
  ],
  'group:voice': [
    '主人，想听大小姐开口说话，点「语音」，在那里能挑模型、输入文字，再听合成出来的声音。',
    '想给她准备一张图，点「生图与图储」，进去后可以选画新图或收藏现成的图。',
    '需要本地语音模型时，进语音页点「获取本地模型资源」，从网盘下载后回到语音页导入。',
  ],
  'block:voice': [
    '主人，先看页首当前选了哪个语音模型，下面的清单里可以挑您想听的声音。',
    modelResourceHelp,
    '要在本机合成，下载本地语音包后点「导入本地语音 ZIP」，要用火山引擎则下载云端包并点「导入服务商语音 ZIP」。',
    '要给大小姐复刻音色，在「服务商模型」点「打开音色源文件目录」，我会请系统打开装有 all.wav 的文件夹。',
    '点「打开火山引擎控制台」，进「声音复刻」，选声音复刻 2.0 和相应语种，再从刚才的文件夹选择 all.wav 上传。',
    '请先看控制台显示的开通条件和费用，确认复刻完成且音色可用于 API 后，记下这个音色的 speaker ID。',
    '回到这里点「添加火山引擎」或「配置火山引擎」，通过表单底部的「查看语音应用凭据」找到有权使用该音色的应用。',
    '把应用的 AppID 填进 AppID，把同一应用的 Access Token 填进 AccessKey，这套云端包用这两项凭据。',
    'API / Endpoint 指向本机云端语音服务，默认可保留，Resource ID 按已开通的资源核对，声音复刻 2.0 默认填 seed-icl-2.0。',
    '把复刻得到的 ID 填进「音色复刻 ID（speaker）」，点「保存配置」，看到已写入模型后点「重启云端服务」。',
    '云端模型启动后，您可以把它「设为当前」，接下来的试合成会使用您的服务商额度。',
    '选好模型后，打开它的试合成窗口，写一句您熟悉的话，再点「开始试合成」。',
    '等音频回来，点「播放试音」，您就能在这台电脑上听听它的读音和停顿。',
    '如果模型仍在加载，点「刷新」核对状态，等它准备好再试。',
  ],
  'group:pictures': [
    '主人，有画面想从头画，就进「生图」把它描述给大小姐听。',
    '手上已经有原图，就进「图储」收藏，给它取个以后搜得到的名字。',
    '想让大小姐在公开表达时用某张图，也是在图储里单独选那张图来设置。',
  ],
  'block:image-generation': [
    '主人，先选绘图模型，再在「画面描述」里写下主角、动作和背景。',
    '准备好就点「生成一张」，使用服务商模型时，这一次绘图可能收费。',
    '点「刷新模型与任务」可以看画到哪一步，等任务完成再看成图。',
    '「停止本机等待」只会让这里停下来，服务商那边可能还在画，重新提交前请先核对原任务。',
  ],
  'block:sticker': [
    '主人，挑一张想替大小姐收好的图片，点「收藏到图储」把它留下来。',
    '用「编辑名称与用途」记下它适合什么场合，日后用「搜索」就容易找到了。',
    '如果您愿意让大小姐在公开表达时用它，再为这一张图点「允许公开表达」。',
  ],
  'block:reflex': [
    '主人，想调大小姐平时遇事怎么回应，先在「搜索模块名」里找到负责这件事的模块。',
    '展开模块，左侧是未启用的反射弧，右侧是已启用的，点一条旁边的「设置」就能看它的参数。',
    '作者面板打不开时，点「使用通用表单」也能改，调好后关闭配置面板回到列表。',
    '开关、参数和顺序都定好后，先点「检查冲突」，检查通过再点「应用当前配置」。',
    '等页面确认配置生效，想留着这套搭配下次再用，就把它保存为预设。',
  ],
  'group:settings-tools': [
    '主人，这里可以搜索能力名称、编号或包名，看看大小姐手上登记了哪些本领。',
    '用来源筛选缩小范围，再看每一项列在启用还是禁用一侧。',
    '自己做一项本领时，请在 JSON 里用 surfcore.kernel-ability/1 声明它，给它一个唯一编号、名字、默认开关，以及执行步骤或受支持的 WASM。',
    '想把几项本领装在一起，用 surfcore.kernel-extension/1 写能力列表，随附的界面要指向同包的一项能力。',
    '做好后点「导入内核、能力或界面包」选这个 JSON，等页面回执，再点「刷新」按包名找它。',
  ],
  nexus: [
    '主人，这里是大小姐的行为环，点开一个记忆节点，就能看她在这一类里留下了什么。',
    '想知道她为什么会形成一个目的，可以对照「当前状态」和「理想」，看看她想让自己或周围发生什么变化。',
    '页首的人格卡可以从本机选择 Markdown 或 TXT 文件注入，替换前请核对您选的文件。',
    '下方的「信息流」列着保存好的流程，点开名字就能沿框架图看信息经过哪些节点。',
    '想自己做一份，可以先「导出 JSON 范本」，按范本写好自己的流程编号和节点连接，改好后点「导入信息流」。',
    '收到保存回执后点「刷新目录」，展开新流程核对框架图，模块就能按页面列出的标识选用它。',
  ],
  'block:lexicon': [
    '主人，遇到大小姐拿不准的说法，请先在「待学习」里挑一个词，读读它出现时的上下文。',
    '填好您认可的含义，再点「确认学习」，想略过这个词就点「不学习」。',
    '在「已学会」里能查到确认过的词，结果一时没回来就点「刷新」核对。',
  ],
};
const nodeIntroductions = {
  '世界观':'主人，这一页收着大小姐从经历里学到的规律，找相似的事情时可以回来对照。',
  '价值观':'主人，想知道大小姐作选择时在意什么，可以从这里翻她记下的价值判断。',
  '理想':'主人，这里记着大小姐希望自己和周围成为什么样，可以分别看个人状态和环境状态。',
  '当前状态':'主人，这里记着大小姐眼下的个人状态和环境状态，可以拿来对照理想里的同一项。',
  '目的':'主人，这里收着大小姐形成的目的，您可以找找她希望把哪件事从现状变成理想的样子。',
  '计划':'主人，这里能翻到带着「计划」标签的记忆，看看大小姐为目的记下了哪些安排。',
};
function butlerUsageSteps({route, pageName}) {
  if (pageHelp[route]) return pageHelp[route];
  if (route === 'worldview' && nodeIntroductions[pageName]) return [
    nodeIntroductions[pageName],
    '在「记忆条目」输入关键词再点「查询」，清除关键词就能回到完整列表。',
    '「标为过期」会把条目移到过期栏，想重新采用它时可以点「恢复为未过期」。',
    '切到「记忆空间星图」可以按过期状态筛选，看完点「返回行为环」。',
  ];
  return [
    `主人，您正在看「${pageName}」，这里列出了这一页登记的能力和设置。`,
    '在「它能做什么」读每项能力的说明，在「可调设置」核对当前取值，再点「返回」回上一级。',
  ];
}
function usageSentence(lines, index) {
  return `（${index + 1}/${lines.length}）“${lines[index]}”`;
}
function ButlerUsage({pageName, lines}) {
  return h('section', {className:'sc-maid-reader'}, h('h3', null, pageName),
    h('ol', {className:'sc-usage-lines'}, lines.map((line, index) => h('li', {key:line}, usageSentence(lines, index)))));
}
