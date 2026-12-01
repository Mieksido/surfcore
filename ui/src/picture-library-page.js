/* 生成器内联到既有工厂；导航、调研与图储不直接认识内核文件。 */
function ImageResearchPage({ onBack, embedded = false }) {
  const [source, setSource] = useState('local');
  const local = localImageCandidates;
  const providers = [
    { name: '通义万相 · wan2.6-t2i', detail: '已确认官方文生图模型；编辑另有 wan2.6-image。地区、密钥与接口需配套；计费和任务查询按所选服务商契约。', license: 'API服务，按服务条款与模型规则使用；本轮未调用收费接口。', url: 'https://help.aliyun.com/zh/model-studio/wan2-6-t2i' },
    { name: 'Seedream', detail: '已查到官方生图API资料；具体模型、地区、透明背景与组图能力需逐版本核对，不把检索摘要当作接入验收。', license: 'API服务，按服务商条款使用；已提供兼容协议接线，具体模型尚未真实验收。', url: 'https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh' },
  ];
  return h('div', { className: embedded ? 'sc-image-research' : 'sc-page' },
    h('div', { className: 'top' }, h('h3', null, '模型调研参考'), h('span', { className: 'sc-badge' }, '资料参考 · 具体模型待验收')),
    h('p', { className: 'note' }, '本地候选按16GB、8GB、6GB、4GB排列，另列2GB实验档和纯CPU备选。2GB仅有历史运行记录，尚未完成适配验收；低显存通常需要把部分计算或权重放到CPU和系统内存，可能很慢。均未在本机实测，模型ZIP由用户自行导入，不随插件分发。'),
    h('div', { className: 'sc-mem-toolbar' }, ['local', 'provider'].map((key) => h('button', { key, className: 'sc-btn ' + (source === key ? 'primary' : 'ghost'), onClick: () => setSource(key) }, key === 'local' ? '本地模型' : '服务商模型'))),
    (source === 'local' ? local : providers).map((it) => h('div', { key: it.name, className: 'sc-sect' },
      h('h3', null, (source === 'local' ? it.tier + (/GB$/.test(it.tier) ? '显存档' : '') + ' · ' : '') + it.name), h('p', null, it.detail), h('p', { className: 'note' }, it.license),
      h('a', { href: it.url, target: '_blank', rel: 'noreferrer', style: { color: '#9fe7ff' } }, '查看来源资料'))),
    h('p', { className: 'note' }, '生成成功后的图片交给同一图储保存。识图能力不能替代生图能力；查看本区资料不会启动模型或下载。'),
    !embedded ? h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回') : null);
}

const picturesApi = createPicturesApi(memRequest);
function PictureLibraryPage({ onBack, api = picturesApi }) {
  const [query, setQuery] = useState(''), [draft, setDraft] = useState(''), [usage, setUsage] = useState('all');
  const [page, setPage] = useState({ offset: 0, revision: null });
  const [file, setFile] = useState(null), [title, setTitle] = useState(''), [tags, setTags] = useState('');
  const [purpose, setPurpose] = useState('image'), [publicUse, setPublicUse] = useState(false), [notice, setNotice] = useState('');
  const action = useMemoryAction(), active = useRef(null), alive = useRef(true), reading = useRef(null);
  const resource = useMemoryLoad((signal) => api.list({ q: query, usage, offset: page.offset, revision: page.revision, limit: 24 }, signal), [query, usage, page]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; active.current?.abort(); if (reading.current?.readyState === 1) reading.current.abort(); }; }, []);
  const fresh = resource.phase === 'ready' || resource.phase === 'empty';
  const data = fresh ? resource.data : null;
  const blocked = action.busy || action.phase === 'unknown' || !data?.writable;
  const reload = () => { action.reset(); setNotice(''); setPage({ offset: 0, revision: null }); };
  const perform = (label, fn) => {
    if (blocked) return;
    return action.run(label, async () => {
      const ctrl = new AbortController(); active.current = ctrl;
      try { return await fn(ctrl.signal); } finally { if (active.current === ctrl) active.current = null; }
    }).then((out) => { if (alive.current && out?.ok) { setNotice(out.data?.duplicate ? '这张图片已经收藏，没有重复保存。' : '已保存到图储。'); setPage({ offset: 0, revision: null }); } return out; });
  };
  const add = () => perform('收藏图片', async (signal) => {
    if (!file || !file.size || file.size > 4 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) return { ok: false, error: { code: 'pictures.file', message: '请选择4MiB以内的PNG/JPEG/WebP/GIF图片', hint: '压缩图片后重试', retryable: false } };
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader(); reading.current = reader;
      const abort = () => reader.abort(); signal.addEventListener('abort', abort, { once: true });
      const finish = () => { signal.removeEventListener('abort', abort); if (reading.current === reader) reading.current = null; };
      reader.onload = () => { finish(); resolve(String(reader.result).split(',')[1] || ''); };
      reader.onerror = () => { finish(); reject(new Error('图片读取失败，请重新选择文件')); };
      reader.onabort = () => { finish(); reject(new Error('图片读取已取消')); };
      if (signal.aborted) { finish(); reject(new Error('图片读取已取消')); return; }
      reader.readAsDataURL(file);
    });
    return api.add({ base64, title: title.trim() || file.name.slice(0, 80), tags: tags.split(/[,，]/).map((v) => v.trim()).filter(Boolean), usage: purpose,
      visibility: publicUse ? 'public' : 'private', revision: data.revision }, signal);
  });
  return h('div', { className: 'sc-page sc-picture-page' },
    h('div', { className: 'top' }, h('h2', null, '图储'), h('span', { className: 'en' }, 'PICTURE LIBRARY')),
    h('p', { className: 'note' }, '收藏生成图片或外界值得保留的图片，表达时从这里取用。原件只存一份；普通图片与表情素材分别管理。'),
    h('div', { className: 'sc-mem-toolbar' },
      h('input', { className: 'sc-mem-input', value: draft, maxLength: 80, placeholder: '搜索名称、标签或备注', 'aria-label': '搜索图储', onChange: (e) => setDraft(e.target.value) }),
      h('button', { className: 'sc-btn', disabled: action.busy, onClick: () => { setQuery(draft.trim()); setPage({ offset: 0, revision: null }); } }, '搜索'),
      h('select', { className: 'sc-mem-input', value: usage, 'aria-label': '图片用途筛选', disabled: action.busy, onChange: (e) => { setUsage(e.target.value); setPage({ offset: 0, revision: null }); } },
        h('option', { value: 'all' }, '全部收藏'), h('option', { value: 'image' }, '普通图片'), h('option', { value: 'sticker' }, '表情素材')),
      h('button', { className: 'sc-btn ghost', disabled: action.busy, onClick: reload }, '刷新')),
    !fresh ? h(MemErrorBlock, { phase: resource.phase, error: resource.error, onRetry: reload }) : null,
    action.error ? h(MemErrorBlock, { phase: action.phase, error: action.error, onRetry: reload, retryLabel: '刷新核对' }) : null,
    notice ? h('p', { role: 'status' }, notice) : null,
    data ? h('div', { className: 'sc-sect' },
      h('h3', null, '收藏图片'),
      !data.writable ? h('p', null, '当前图储只读，请先处理内核状态错误。') : null,
      h('div', { className: 'sc-voicec-grid' },
        h('label', { className: 'sc-voicec-field' }, h('span', null, '图片文件'), h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', disabled: blocked, onChange: (e) => { const f = e.target.files?.[0] || null; setFile(f); if (f) setTitle(f.name.slice(0, 80)); } })),
        h('label', { className: 'sc-voicec-field' }, h('span', null, '名称'), h('input', { className: 'sc-mem-input', value: title, maxLength: 80, disabled: blocked, onChange: (e) => setTitle(e.target.value) })),
        h('label', { className: 'sc-voicec-field' }, h('span', null, '标签（逗号分隔，最多8个）'), h('input', { className: 'sc-mem-input', value: tags, maxLength: 200, disabled: blocked, onChange: (e) => setTags(e.target.value) })),
        h('label', { className: 'sc-voicec-field' }, h('span', null, '用途'), h('select', { className: 'sc-mem-input', value: purpose, disabled: blocked, onChange: (e) => setPurpose(e.target.value) }, h('option', { value: 'image' }, '普通图片'), h('option', { value: 'sticker' }, '表情素材')))),
      h('label', null, h('input', { type: 'checkbox', checked: publicUse, disabled: blocked, onChange: (e) => setPublicUse(e.target.checked) }), '允许公开表达（未勾选时仅主人私密场景可用）'),
      h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn primary', disabled: blocked || !file, onClick: add }, action.busy ? '保存中…' : '收藏到图储')),
      h('p', { className: 'note' }, '不自动抓取平台图片；外部模块以后将图片交入内核。生图成功后也会自动存入同一图储。')) : null,
    data ? h('div', { className: 'sc-sect' }, h('h3', null, '已有收藏 · ' + data.total),
      data.items.length ? h('div', { className: 'sc-picture-grid' }, data.items.map((it) => h(PictureCard, { key: it.id, item: it, api, disabled: blocked, snapshotAt: resource.at,
        onSave: patch => perform('修改收藏说明', signal => api.update({ id: it.id, revision: data.revision, ...patch }, signal)),
        onVisibility: () => perform('修改使用范围', (signal) => api.update({ id: it.id, visibility: it.visibility === 'public' ? 'private' : 'public', revision: data.revision }, signal)) }))) : h('p', null, query ? '没有符合条件的图片。' : '还没有收藏图片。'),
      h('div', { className: 'sc-mem-toolbar' },
        h('button', { className: 'sc-btn ghost', disabled: action.busy || !page.offset, onClick: () => setPage({ offset: Math.max(0, page.offset - 24), revision: data.revision }) }, '上一页'),
        h('button', { className: 'sc-btn ghost', disabled: action.busy || data.nextOffset === null, onClick: () => setPage({ offset: data.nextOffset, revision: data.revision }) }, '下一页'))) : null,
    h('button', { className: 'sc-backlink', onClick: onBack }, '← 返回'));
}
function PictureCard({ item, api, disabled, onVisibility, onSave, snapshotAt }) {
  const [broken, setBroken] = useState(false);
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState(null), active = useRef(true), saving = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { setBroken(false); }, [item.id, item.available, snapshotAt]);
  const parsedTags = (draft?.tags || '').split(/[,，]/).map(value => value.trim()).filter(Boolean);
  const valid = !!draft?.title.trim() && draft.title.length <= 80 && parsedTags.length <= 8 && parsedTags.every(tag => tag.length <= 24);
  const change = (key, value) => setDraft(old => ({ ...old, [key]: value }));
  const save = async () => {
    if (saving.current || disabled || !valid) return;
    saving.current = true;
    try { const out = await onSave({ title: draft.title.trim(), tags: parsedTags, usage: draft.usage }); if (active.current && out?.ok) setEditing(false); }
    finally { saving.current = false; }
  };
  const origin = { generated: '生成图片', imported: '手动收藏', external: '外界图片', unknown: '旧收藏 · 来源未记录' }[item.origin] || '来源未知';
  return h('div', { className: 'sc-sect', 'data-picture': item.id },
    item.available && !broken ? h('img', { src: api.imageUrl(item.id), alt: item.title, loading: 'lazy', onError: () => setBroken(true), className: 'sc-picture-preview' }) : h('p', null, '原件不可用，收藏说明已保留'),
    h('h3', null, item.title), h('p', { className: 'note' }, origin + ' · ' + (item.usage === 'sticker' ? '表情素材' : '普通图片')),
    h('p', null, (item.tags || []).join(' · ')), h('p', null, item.visibility === 'public' ? '可公开表达' : '仅主人私密场景'),
    editing ? h('div', { className: 'sc-picture-editor', 'aria-label': '编辑收藏说明' },
      h('label', { className: 'sc-voicec-field' }, '图片名称', h('input', { className: 'sc-mem-input', value: draft.title, maxLength: 80, disabled, onChange: e => change('title', e.target.value) })),
      h('label', { className: 'sc-voicec-field' }, '图片标签', h('input', { className: 'sc-mem-input', value: draft.tags, maxLength: 200, disabled, onChange: e => change('tags', e.target.value) })),
      h('label', { className: 'sc-voicec-field' }, '图片用途', h('select', { className: 'sc-mem-input', 'aria-label': '图片用途', value: draft.usage, disabled, onChange: e => change('usage', e.target.value) }, h('option', { value: 'image' }, '普通图片'), h('option', { value: 'sticker' }, '表情素材'))),
      h('p', { className: 'note' }, '标签用逗号分隔，最多8个、每个24字。改成表情素材后可供表达挑选；使用范围另行设置。'),
      !valid ? h('p', { role: 'alert' }, '填写1–80字的名称，检查标签数量与长度。') : null,
      h('div', { className: 'sc-mem-toolbar' }, h('button', { className: 'sc-btn', disabled: disabled || !valid, onClick: save }, '保存说明'), h('button', { className: 'sc-btn ghost', disabled, onClick: () => setEditing(false) }, '取消编辑'))) :
      h('button', { className: 'sc-btn ghost', disabled, onClick: () => { setDraft({ title: item.title, tags: item.tags.join('，'), usage: item.usage }); setEditing(true); } }, '编辑名称与用途'),
    h('button', { className: 'sc-btn ghost', disabled: disabled || editing, onClick: onVisibility }, item.visibility === 'public' ? '改为私密' : '允许公开表达'));
}
