/* 视频准备属于草稿；只在开始识别时持久保存。 */
function SenseVideoPicker({ blocked, hasMaterials, onAdd, onBusy }) {
  const [count, setCount] = useState(4), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const active = useRef(null), generation = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; active.current?.abort(); }; }, []);
  const select = async file => {
    if (!file || blocked || hasMaterials || active.current) return;
    const ctrl = new AbortController(), token = ++generation.current; active.current = ctrl; setBusy(true); setError(null); onBusy(true);
    try {
      const out = await makeSenseVideoFrames(file, { count, signal: ctrl.signal });
      if (!mounted.current || ctrl.signal.aborted || generation.current !== token) return;
      if (!out.ok) setError(out.error);
      else onAdd({ type: 'video', key: crypto.randomUUID(), title: file.name, file, frames: out.frames, videoInfo: out.info });
    } finally { if (mounted.current && token === generation.current) { active.current = null; setBusy(false); onBusy(false); } }
  };
  const cancel = () => { generation.current++; active.current?.abort(); active.current = null; setBusy(false); setError(null); onBusy(false); };
  return h('section', { className: 'sc-mem-card', 'aria-label': '视频抽帧' },
    h('b', null, '或选择一段视频'),
    h('p', { className: 'note', style: { whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip' } }, 'MP4/WebM，最多20MiB、120秒。在本机均匀抽取画面；识别只看这些画面，不听视频声音，也不能代表看过整段视频。'),
    h('div', { className: 'sc-mem-toolbar' },
      h('label', { className: 'sc-voicec-field' }, '抽取帧数', h('select', { className: 'sc-mem-input', 'aria-label': '抽取帧数', value: count, disabled: blocked || busy || hasMaterials, onChange: e => setCount(Number(e.target.value)) }, [1, 2, 3, 4].map(n => h('option', { key: n, value: n }, n + '帧')))),
      h('label', { className: 'sc-voicec-field', style: { minWidth: 0, flex: '1 1 240px' } }, '视频文件', h('input', { className: 'sc-mem-input', 'aria-label': '选择视频文件', type: 'file', accept: '.mp4,.webm', disabled: blocked || busy || hasMaterials, onChange: e => { const file = e.target.files?.[0]; e.target.value = ''; void select(file); } }))),
    hasMaterials ? h('p', { className: 'note' }, '视频与图片组二选一；要换一段视频，请先清空下方材料。') : null,
    busy ? h('div', { className: 'sc-mem-toolbar', role: 'status' }, '正在本机抽帧，尚未上传或识别…', h('button', { className: 'sc-btn ghost', onClick: cancel }, '取消视频处理')) : null,
    error ? h(MemErrorBlock, { phase: 'failed', error }) : null);
}
function SenseVideoPreview({ item }) {
  const [images, setImages] = useState([]);
  useEffect(() => { const next = item.frames.map(frame => ({ src: URL.createObjectURL(frame.file), atMs: frame.atMs })); setImages(next); return () => next.forEach(v => URL.revokeObjectURL(v.src)); }, [item]);
  return h('div', { 'aria-label': '抽帧预览' },
    h('p', { className: 'note', style: { whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip' } }, (item.videoInfo.durationMs / 1000).toFixed(2) + '秒 · ' + item.frames.length + '帧' + (item.videoInfo.merged ? '（相同画面已合并）' : '') + '。提交时保留原视频；模型只接收下方画面。时间为近似采样点。'),
    h('div', { className: 'sc-picture-grid' }, images.map((frame, i) => h('figure', { key: frame.src, style: { margin: 0, minWidth: 0 } },
      h('img', { src: frame.src, alt: '第' + (i + 1) + '帧预览', className: 'sc-picture-preview' }), h('figcaption', null, (frame.atMs / 1000).toFixed(3) + '秒')))));
}
