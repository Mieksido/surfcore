/* 选择材料属于界面草稿；只有提交后的任务才是后端事实。 */
function SensePicturePicker({ items, blocked, onAdd }) {
  const [query, setQuery] = useState(''), [draft, setDraft] = useState(''), [page, setPage] = useState({ offset: 0, revision: null });
  const result = useMemoryLoad(signal => picturesApi.list({ q: query, usage: 'all', limit: 8, ...page }, signal), [query, page]);
  const fresh = result.phase === 'ready' || result.phase === 'empty', data = fresh ? result.data : null;
  const reload = () => setPage({ offset: 0, revision: null });
  return h('section', { 'aria-label': '选择图储图片' },
    h('div', { className: 'sc-mem-toolbar' }, h('input', { className: 'sc-mem-input', 'aria-label': '查找识别用图片', placeholder: '搜索名称、标签', value: draft, maxLength: 80, disabled: blocked, onChange: e => setDraft(e.target.value) }),
      h('button', { className: 'sc-btn ghost', disabled: blocked, onClick: () => { setQuery(draft.trim()); reload(); } }, '搜索收藏'),
      h('button', { className: 'sc-btn ghost', disabled: blocked, onClick: reload }, '刷新收藏')),
    !fresh ? h(MemErrorBlock, { phase: result.phase, error: result.error, onRetry: reload }) : null,
    data && !data.items.length ? h('p', null, query ? '没有匹配的收藏图片。' : '图储还没有图片，可先选择本机文件。') : null,
    data ? h('div', { className: 'sc-picture-grid' }, data.items.map(item => {
      const added = items.some(v => v.type === 'picture' && v.mediaId === item.mediaId);
      return h(SensePictureChoice, { key: item.id, item, added, blocked: blocked || items.length >= 4, onAdd });
    })) : null,
    data ? h('div', { className: 'sc-mem-toolbar' },
      h('button', { className: 'sc-btn ghost', disabled: blocked || !page.offset, onClick: () => setPage({ offset: Math.max(0, page.offset - 8), revision: data.revision }) }, '上一组图片'),
      h('span', null, '共 ' + data.total + ' 张收藏'),
      h('button', { className: 'sc-btn ghost', disabled: blocked || data.nextOffset === null, onClick: () => setPage({ offset: data.nextOffset, revision: data.revision }) }, '下一组图片')) : null);
}
function SensePictureChoice({ item, added, blocked, onAdd }) {
  const [broken, setBroken] = useState(false);
  return h('article', { className: 'sc-mem-card', 'data-sense-picture': item.id },
    item.available && !broken ? h('img', { className: 'sc-picture-preview', src: picturesApi.imageUrl(item.id), alt: item.title, loading: 'lazy', onError: () => setBroken(true) }) : h('p', null, '原件不可用'),
    h('b', { style: { overflowWrap: 'anywhere' } }, item.title),
    h('p', { className: 'note' }, (item.visibility === 'private' ? '私密收藏' : '可用于公开表达') + ' · ' + (item.usage === 'sticker' ? '表情素材' : '普通图片')),
    h('button', { className: 'sc-btn ghost', disabled: blocked || added || !item.available || broken || !/^m_[a-f0-9]{16}$/.test(item.mediaId),
      onClick: () => onAdd({ type: 'picture', key: item.mediaId, id: item.id, mediaId: item.mediaId, title: item.title }) }, added ? '已加入材料' : '加入识别材料'));
}
function SenseMaterials({ kind, items, blocked, onChange, onBusy }) {
  const [library, setLibrary] = useState(false), [error, setError] = useState(null), max = kind === 'vision' ? 4 : 1;
  const [makeCopy, setMakeCopy] = useState(false), [preparing, setPreparing] = useState(false);
  const hasVideo = items.some(item => item.type === 'video');
  const processing = useRef(null), generation = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; processing.current?.abort(); }; }, []);
  const add = next => {
    const combined = [...items, ...next], checked = validateSenseMaterials(kind, combined);
    if (!checked.ok) { setError(checked.error); return; }
    setError(null); onChange(combined);
  };
  const selectFiles = async files => {
    if (processing.current || blocked || !files.length) return;
    if (items.length + files.length > max) { setError({ code: 'senses.materials.count', message: '请选择' + (kind === 'vision' ? '1–4张图片' : '一段音频'), hint: '移除多余材料后再选择', retryable: false }); return; }
    if (!makeCopy) { add(files.map(file => ({ type: 'file', key: crypto.randomUUID(), title: file.name, file }))); return; }
    const token = ++generation.current, ctrl = new AbortController(); processing.current = ctrl; setPreparing(true); onBusy(true); setError(null);
    const next = [];
    try {
      for (const file of files) {
        const out = await (kind === 'vision' ? makeSenseImageCopy : makeSenseAudioCopy)(file, { signal: ctrl.signal });
        if (!mounted.current || token !== generation.current || ctrl.signal.aborted) return;
        if (!out.ok) { setError(out.error); return; }
        next.push({ type: 'file', key: crypto.randomUUID(), title: file.name, file, preparedFile: out.preparedFile, copyInfo: out.info });
      }
      add(next);
    } finally {
      if (mounted.current && token === generation.current) { processing.current = null; setPreparing(false); onBusy(false); }
    }
  };
  const cancel = () => { generation.current++; processing.current?.abort(); processing.current = null; setPreparing(false); onBusy(false); setError(null); };
  const size = bytes => bytes < 1024 * 1024 ? (bytes / 1024).toFixed(2) + ' KiB' : (bytes / 1024 / 1024).toFixed(2) + ' MiB';
  return h('div', { className: 'sc-sense-materials' },
    h('p', { className: 'note' }, kind === 'vision' ? '一次可对照1–4张图片，每张最大4MiB。可混合选择本机文件和图储图片，按下面的顺序发送。' : '一段音频，最大8MiB/120秒。'),
    h('label', null, h('input', { type: 'checkbox', checked: makeCopy, disabled: blocked || preparing, onChange: e => setMakeCopy(e.target.checked) }), kind === 'vision' ? ' 制作识别副本（保留原图）' : ' 制作识别副本（保留原音频）'),
    makeCopy && kind === 'vision' ? h('p', { className: 'note' }, '仅用于接下来选择的PNG/JPEG：原图最多20MiB；本机制作最长边2048的副本，原图和副本都保存在独立媒体目录。模型只接收副本。细小文字可能变模糊，可不勾选并使用4MiB以内的原图。') : null,
    kind === 'hearing' ? h('p', { className: 'note' }, makeCopy ? '接下来选择的MP3/M4A/FLAC/WAV/Ogg Opus会在本机转换成识别用WAV。最长120秒、原音频最多8MiB；原件与副本都保存在独立媒体目录。模型只接收副本。当前宿主不支持的编码会提示重新导出。' : '可直接选择16位PCM WAV/Ogg Opus；其他格式请先勾选「制作识别副本」。') : null,
    h('label', { className: 'sc-voicec-field' }, kind === 'vision' ? '添加图片文件' : '添加音频文件',
      h('input', { className: 'sc-mem-input', 'aria-label': '选择识别文件', type: 'file', multiple: kind === 'vision', disabled: blocked || preparing || hasVideo || items.length >= max,
        accept: kind === 'vision' ? '.png,.jpg,.jpeg,.webp,.gif' : makeCopy ? '.mp3,.m4a,.flac,.wav,.ogg,.opus' : '.wav,.ogg,.opus', onChange: e => {
          const files = Array.from(e.target.files || []); e.target.value = ''; void selectFiles(files);
        } })),
    preparing ? h('div', { className: 'sc-mem-toolbar', role: 'status' }, h('span', null, '正在本机制作副本，尚未上传或识别…'), h('button', { className: 'sc-btn ghost', onClick: cancel }, kind === 'vision' ? '取消图片处理' : '取消音频处理')) : null,
    kind === 'vision' ? h('button', { className: 'sc-btn ghost', disabled: blocked || hasVideo, onClick: () => setLibrary(v => !v) }, library ? '收起图储选择' : '从图储选择') : null,
    kind === 'vision' && library && !hasVideo ? h(SensePicturePicker, { items, blocked, onAdd: item => add([item]) }) : null,
    kind === 'vision' ? h(SenseVideoPicker, { blocked: blocked || preparing, hasMaterials: items.length > 0, onAdd: item => add([item]), onBusy }) : null,
    error ? h(MemErrorBlock, { phase: 'failed', error }) : null,
    h('p', null, hasVideo ? '本次识别材料：一段视频的 ' + items[0].frames.length + ' 帧画面' : '本次识别材料 ' + items.length + '/' + max),
    hasVideo ? h(SenseVideoPreview, { item: items[0] }) : null,
    items.map((item, at) => h('div', { className: 'sc-mem-toolbar', key: item.key, 'data-sense-material': item.key },
      h('span', { style: { overflowWrap: 'anywhere', minWidth: 0, flex: '1 1 180px' } }, (at + 1) + '. ' + item.title + ' · ' + (item.type === 'picture' ? '图储原件' : '本机文件'),
        item.copyInfo ? h('small', { style: { display: 'block' } }, item.copyInfo.kind === 'audio' ? '原音频 ' + size(item.file.size) + ' → WAV副本 ' + size(item.preparedFile.size) + ' · ' + (item.copyInfo.durationMs / 1000).toFixed(1) + '秒，提交时保留原音频'
          : item.copyInfo.unchanged ? '原图已较小，直接使用原图 · ' + size(item.file.size) : '原图 ' + size(item.file.size) + ' → 识别副本 ' + size(item.preparedFile.size) + '（' + item.copyInfo.width + '×' + item.copyInfo.height + '），提交时保留两份') : null),
      h('button', { className: 'sc-btn ghost', disabled: blocked, 'aria-label': '移除材料' + (at + 1), onClick: () => { setError(null); onChange(items.filter(v => v.key !== item.key)); } }, '移除'))),
    items.length ? h('button', { className: 'sc-btn ghost', disabled: blocked, onClick: () => { setError(null); onChange([]); } }, '清空识别材料') : null,
    kind === 'vision' ? h('p', { className: 'note' }, '选用图储图片不会修改收藏用途或公开范围。开始识别时仍会核对原件；使用服务商时需要单独确认上传。') : null);
}
