const reflexApi = createReflexApi(memRequest);
const reflexModsApi = createReflexModsApi(memRequest);
function ReflexModeCard({ onOpenNexus, onOpen, refreshKey, face, onFlip }) {
  const state = useMemoryLoad(signal => reflexApi.status(signal), [refreshKey]);
  const confirmed = state.phase === 'ready' && state.data?.mode === 'reflex';
  const flipped = face === 'reflex';
  const nexus = useMemoryLoad(signal => memRequest('/status', { base: '/surfcore-api/nexus', domain: 'nexus', label: '自主意识', signal }), [refreshKey, flipped], {enabled: !flipped});
  const available = nexus.phase === 'ready' && nexus.data?.available === true;
  const panelReady = nexus.phase === 'ready' && typeof nexus.data?.available === 'boolean';
  const nexusMissing = nexus.error?.code === 'nexus.api-not-mounted';
  const nexusLabel = available ? '打开行为环' : nexus.phase === 'ready' && nexus.data?.available === false ? (nexus.data.reason?.message || (confirmed && state.data.state === 'stopped' ? '内核未启动' : '尚无可用的行为环会话')) : nexus.phase === 'loading' ? '正在读取行为环状态…' : nexusMissing ? '当前宿主未加载 Nexus 接口' : '行为环状态未知';
  const verifiedTools = nexus.data?.practice?.state === 'verified' ? nexus.data.practice.capabilities : null;
  const toolStatus = !Array.isArray(verifiedTools) ? '实践能力未知'
    : verifiedTools.length ? `实践能力已核验（${verifiedTools.length}项）` : '当前没有获准使用的工具';
  const readiness = available ? [nexus.data.modelRoute?.state === 'verified' ? `云端路由已核验 · ${nexus.data.modelRoute.provider}/${nexus.data.modelRoute.model}` : '模型路由未知', toolStatus].join(' · ') : panelReady ? nexusLabel+' · 查看行为环' : nexusLabel;
  const target = flipped ? '自主意识' : '条件反射';
  return h('div', null,
    h('button', { className: 'sc-menu sc-group sc-reflex-card' + (flipped ? ' is-reflex' : ''), 'data-system': 'consciousness', disabled: flipped ? !confirmed : nexusMissing,
      'aria-label': flipped ? '条件反射设置' : '打开自主意识行为环', title: flipped ? '条件反射设置' : (nexus.data?.reason?.hint || nexusLabel), onClick: flipped ? onOpen : onOpenNexus },
      h('span', { className: 'sc-reflex-inner' },
        h('span', { className: 'sc-reflex-face sc-reflex-front', 'aria-hidden': flipped }, h('span', { className: 'nm' }, '自主意识'), h('span', { className: 'g-sub' }, readiness)),
        h('span', { className: 'sc-reflex-face sc-reflex-back', 'aria-hidden': !flipped }, h('span', { className: 'nm' }, '条件反射'),
          h('span', { className: 'g-sub' }, confirmed ? { running: '运行中 · 设置目的与响应规则', stopped: '内核未启动 · 查看设置', blocked: '状态异常 · 查看处理指引' }[state.data.state] : state.phase === 'loading' ? '正在读取状态…' : '状态未确认')))),
    h('div', { className: 'sc-reflex-switch' },
      h('button', { className: 'sc-reflex-switch-btn', type: 'button', onClick: onFlip, 'aria-label': '翻到' + target, title: '翻到' + target + '卡片',
        'aria-pressed': flipped },
        h('svg', { className: 'sc-reflex-switch-icon', viewBox: '0 0 32 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('path', { d: 'M3 7h25l-6-5M29 17H4l6 5' })))),
    !flipped && nexusMissing && h('p',{className:'note'},'重新加载 SurfCore 后端后，再读取行为环状态。'),
    !flipped && nexus.error ? h('button', { className: 'sc-btn ghost', onClick: nexus.reload }, '重新读取行为环状态') : null,
    flipped && state.error ? h('button', { className: 'sc-btn ghost', onClick: state.reload, title: state.error.message + '；' + state.error.hint }, '模式读取失败 · 重试') : null);
}
function ReflexForm({ data, onSaved, onBusy }) {
  const [config, setConfig] = useState(() => structuredClone(data.config));
  const action = useMemoryAction(), ctrl = useRef(null), mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; ctrl.current?.abort(); }, []);
  useEffect(() => { onBusy(action.busy); return () => onBusy(false); }, [action.busy, onBusy]);
  const blocked = action.busy || action.phase === 'unknown' || !data.writable;
  const set = (section, key, value) => setConfig(old => ({ ...old, [section]: { ...old[section], [key]: value } }));
  const checkbox = (section, key, label) => h('label', { className: 'sc-voicec-field' }, h('span', null,
    h('input', { type: 'checkbox', checked: config[section][key], disabled: blocked, onChange: e => set(section, key, e.target.checked) }), ' ' + label));
  const number = (section, key, label, unit = 1, min = 0, max = 10000) => h('label', { className: 'sc-voicec-field' }, h('span', null, label),
    h('input', { className: 'sc-mem-input', type: 'number', value: Number.isFinite(config[section][key]) ? config[section][key] / unit : '', min, max, step: unit === 1 ? 1 : 'any', disabled: blocked,
      onChange: e => set(section, key, e.target.value === '' ? NaN : Number(e.target.value) * unit) }));
  const time = (key, label) => h('label', { className: 'sc-voicec-field' }, h('span', null, label),
    h('input', { className: 'sc-mem-input', type: 'time', value: config.purpose[key], disabled: blocked, onChange: e => set('purpose', key, e.target.value) }));
  const save = () => action.run('保存条件反射设置', async () => {
    const cancellation = new AbortController(); ctrl.current = cancellation;
    try {
      const out = await reflexApi.configure(config, data.revision, cancellation.signal);
      if (out?.ok && mounted.current && !cancellation.signal.aborted) onSaved();
      return out;
    } finally { if (ctrl.current === cancellation) ctrl.current = null; }
  });
  const valid = validateReflexConfig(config).ok;
  return h('div', null,
    h('section', { className: 'sc-mem-card sc-sect' }, h('h3', null, '目的机制'),
      h('p', { className: 'note' }, '在已有对话允许的场合，考虑分享或跟进话题。开启不会定时寻找联系人或直接外发。'),
      checkbox('purpose', 'enabled', '允许额外主动话题'),
      h('div', { className: 'sc-voicec-grid' }, time('quietStart', '安静时段开始'), time('quietEnd', '安静时段结束'),
        number('purpose', 'maxPerDay', '每天最多主动几次', 1, 0, 100), number('purpose', 'minGapMs', '主动话题最少间隔（分钟）', 60000, 0, 10080),
        number('purpose', 'firstDelayMs', '每次启动后等待（分钟）', 60000, 0, 10080)),
      h('p', { className: 'note' }, '时间按运行内核的电脑时区计算；起止相同表示不设安静时段。只限制额外主动话题，正常回复不受影响。已有次数和冷却会保留；启动等待从本次内核启动时计算。')),
    h('section', { className: 'sc-mem-card sc-sect' }, h('h3', null, '什么时候回应'),
      h('p', { className: 'note' }, '私聊、主人消息和直接点名仍按原规则处理。下面控制其它触发条件。'),
      checkbox('attention', 'questions', '被问到问题时回应'), checkbox('attention', 'names', '文字提到名字时回应'),
      checkbox('attention', 'keywords', '命中关键词时回应'), checkbox('attention', 'ambient', '允许接入模块的活跃模式触发普通消息'),
      number('attention', 'largeThreshold', '达到多少人按大群处理', 1, 1, 1000000),
      h('p', { className: 'note' }, '大群不因普通闲聊唤醒；普通消息还需接入模块启用活跃模式。刷屏保护继续生效。')),
    h('section', { className: 'sc-mem-card sc-sect' }, h('h3', null, '避免回复太密'),
      h('div', { className: 'sc-voicec-grid' }, number('turnGuard', 'windowMs', '统计最近多少秒', 1000, 1, 86400),
        number('turnGuard', 'maxPerWindow', '同一人最多触发几轮', 1, 1, 10000), number('turnGuard', 'minGapMs', '两轮最少间隔（秒）', 1000, 0, 86400)),
      h('p', { className: 'note' }, '同一会话内分别统计每个人；间隔0表示不额外限制。改设置不会清空正在统计的轮次。')),
    h('section', { className: 'sc-mem-card sc-sect' }, h('h3', null, '什么时候收尾'),
      h('div', { className: 'sc-voicec-grid' }, number('closure', 'idleMs', '安静多久后按新一段聊天（分钟）', 60000, 1 / 60, 10080), number('closure', 'maxTurns', '多少轮后考虑收尾', 1, 1, 10000)),
      h('p', { className: 'note' }, '安静超过设定时长，再收到消息时重新计轮；明确道别或达到轮数会考虑收尾。不会到点自动发送消息。')),
    !valid ? h('p', { role: 'alert' }, '请填完整时间与有效数字；最少回复间隔不能超过统计时长。') : null,
    action.error ? h(MemErrorBlock, { error: action.error, phase: action.phase }) : null,
    action.phase === 'unknown' ? h('p', { role: 'alert' }, '保存结果未确认，请点上方「刷新并核对设置」；不会自动重发。') : null,
    h('button', { className: 'sc-btn', disabled: blocked || !valid, onClick: save }, action.busy ? '正在保存…' : '保存条件反射设置'));
}

function ReflexPage({ onBack }) {
  const load = useMemoryLoad(signal => reflexApi.status(signal), []), [notice, setNotice] = useState(''), [saving, setSaving] = useState(false);
  const data = load.phase === 'ready' ? load.data : null;
  return h('div', { className: 'sc-page sc-reflex-page' },
    h('div', { className: 'top' }, h('h2', null, '条件反射'), h('span', { className: 'en' }, 'REFLEX')),
    h('p', { className: 'note' }, '按已安装模块管理反射弧，组内靠上的优先。调整先留在草稿，应用结果以后台回执为准。'),
    !data && !load.error ? h('p', { role: 'status' }, '正在读取条件反射状态…') : null,
    load.error ? h(MemErrorBlock, { error: load.error, phase: load.phase, onRetry: load.reload }) : null,
    data?.error ? h(MemErrorBlock, { error: data.error, phase: 'failed' }) : null,
    data?.state === 'stopped' ? h('p', { className:'sc-rx-kernel-state',role: 'status' }, '内核未启动 · 可核对模块配置，运行状态另行确认') : null,
    data?.state === 'running' ? h('p', { className:'sc-rx-kernel-state',role: 'status' }, '条件反射运行中') : null,
    notice ? h('p', { role: 'status' }, notice) : null,
    h(ReflexGroups,{kernelState:data?.state}),
    h('details',{className:'sc-rx-core-settings'},h('summary',null,'内核通用响应规则'),
      h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn ghost', disabled: saving || load.phase === 'loading', onClick: () => { setNotice(''); load.reload(); } }, '刷新并核对设置')),
      data?.purpose ? h('p', { className: 'note' }, '今天已考虑主动话题 ' + data.purpose.countToday + ' 次。次数代表目的机制已产出意图，不等于外部消息已送达。') : null,
      data?.config?h(ReflexForm, { key: data.revision, data, onBusy: setSaving, onSaved: () => { setNotice('设置已保存，后台已确认生效。'); load.reload(); } }):null),
    h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'));
}
