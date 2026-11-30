/* 任务里的材料取回入口；展开后才读，收起即释放媒体与请求。 */
const senseMediaApi = createSenseMediaApi(memRequest);
const senseMediaPicturesApi = createPicturesApi(memRequest);
function SenseMediaItem({ row, jobId, kind, writable }) {
  const [preview, setPreview] = useState(null), [previewError, setPreviewError] = useState(false), [title, setTitle] = useState('视觉材料 ' + row.position);
  const [collected, setCollected] = useState(''), [uncertain, setUncertain] = useState(false), [notice, setNotice] = useState('');
  const action = useMemoryAction(), active = useRef(null), mounted = useRef(true), objectUrl = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; active.current?.abort(); if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); }; }, []);
  const closePreview = () => { if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; setPreview(null); setPreviewError(false); };
  const run = (name, fn) => action.run(name, async () => {
    const ctrl = new AbortController(); active.current = ctrl;
    try { return await fn(ctrl.signal); } finally { if (active.current === ctrl) active.current = null; }
  });
  const read = download => run(download ? '下载材料' : '读取预览', async signal => {
    const out = await senseMediaApi.read({ ...row, jobId }, signal);
    if (!out?.ok || signal.aborted || !mounted.current) return out;
    const src = URL.createObjectURL(out.data.blob);
    if (download) {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/flac': 'flac', 'video/mp4': 'mp4', 'video/webm': 'webm' }[row.mime];
      const link = document.createElement('a'); link.href = src; link.download = row.mediaId + '.' + ext; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(src), 1000); setNotice('材料已交给浏览器下载。');
    } else { closePreview(); objectUrl.current = src; setPreview(src); }
    return { ok: true };
  });
  const collect = () => run('收藏到图储', async signal => {
    const out = await collectSensePicture(senseMediaPicturesApi, row, title.trim(), signal);
    if (mounted.current && !signal.aborted) {
      if (out?.ok) setCollected(out.data.duplicate ? '已在图储中，保留原有用途与使用范围。' : '已收藏为私密图片，可到「表达 → 生图与图储 → 图储」修改用途。');
      else if (out?.error?.unknown) setUncertain(true);
    }
    return out;
  });
  const check = () => run('核对收藏', async signal => {
    const out = await findSensePicture(senseMediaPicturesApi, row.mediaId, signal);
    if (out?.ok && mounted.current && !signal.aborted) {
      setUncertain(false);
      if (out.data.absent) setNotice('图储中尚未找到此图，可再次收藏；同一图片不会重复收藏。');
      else setCollected('已在图储中，保留原有用途与使用范围。');
    }
    return out;
  });
  return h('section', { className: 'sc-mem-card', 'data-task-material': row.mediaId, 'data-material-role': row.role },
    h('b', null, (row.role === 'video' ? '保留原视频' : row.role === 'original' ? kind === 'vision' ? '保留原图' : '保留原音频' : '实际识别材料') + ' · ' + row.position + (row.atMs !== undefined ? ' · ' + (row.atMs / 1000).toFixed(3) + '秒' : '')),
    h('p', { className: 'note' }, row.bytes === null ? '文件大小未知' : (row.bytes / 1024 / 1024).toFixed(2) + ' MiB'),
    row.error ? h(MemErrorBlock, { error: row.error, phase: 'failed' }) : null,
    row.available ? h('div', { className: 'sc-mem-toolbar' },
      h('button', { className: 'sc-btn ghost', disabled: action.busy, onClick: () => preview ? closePreview() : read(false) }, preview ? '关闭预览' : row.role === 'video' ? '查看视频' : kind === 'vision' ? '查看图片' : '听取音频'),
      h('button', { className: 'sc-btn ghost', disabled: action.busy, onClick: () => read(true) }, '下载材料')) : null,
    preview ? row.role === 'video' ? h('video', { src: preview, controls: true, preload: 'none', style: { maxWidth: '100%', maxHeight: '300px' }, onError: () => setPreviewError(true) }) : kind === 'vision' ? h('img', { src: preview, alt: '任务材料预览', style: { maxWidth: '100%', maxHeight: '240px', objectFit: 'contain' }, onError: () => setPreviewError(true) })
      : h('audio', { src: preview, controls: true, preload: 'none', style: { maxWidth: '100%' }, onError: () => setPreviewError(true) }) : null,
    previewError ? h('p', { role: 'alert' }, '浏览器无法预览此材料。可下载后检查，或关闭预览后重试。') : null,
    kind === 'vision' && row.role !== 'video' && row.available && row.bytes <= 4 * 1024 * 1024 && !collected ? h('div', null,
      h('label', { className: 'sc-voicec-field' }, '收藏名称', h('input', { className: 'sc-mem-input', value: title, maxLength: 80, disabled: action.busy || uncertain, onChange: e => setTitle(e.target.value) })),
      h('button', { className: 'sc-btn', disabled: action.busy || !writable || !title.trim() || uncertain, onClick: collect }, '收藏到图储'),
      h('p', { className: 'note' }, '新收藏默认为私密图片，不会自动公开或设为表情包。')) : null,
    kind === 'vision' && row.role !== 'video' && row.available && row.bytes > 4 * 1024 * 1024 ? h('p', { className: 'note' }, '大原图继续保留；需要用于表达时，请收藏4MiB以内的识别副本。') : null,
    uncertain ? h('button', { className: 'sc-btn ghost', disabled: action.busy, onClick: check }, '核对图储收藏') : null,
    action.busy ? h('p', { role: 'status' }, action.label + '…') : null,
    action.error ? h(MemErrorBlock, { error: action.error, phase: action.phase }) : null,
    collected ? h('p', { role: 'status' }, collected) : notice ? h('p', { role: 'status' }, notice) : null);
}
function SenseMediaList({ jobId, writable }) {
  const [offset, setOffset] = useState(0);
  const load = useMemoryLoad(signal => senseMediaApi.list({ jobId, offset }, signal), [jobId, offset]);
  const current = ['ready', 'empty'].includes(load.phase) ? load.data : null;
  return h('div', { role: 'region', 'aria-label': '任务材料' },
    h('p', { className: 'note' }, '查看与下载不会再次识别。原件保存在独立媒体目录；识别副本与保留原件分别列出。'),
    h('button', { className: 'sc-btn ghost', disabled: load.phase === 'loading', onClick: load.reload }, '刷新材料'),
    load.phase === 'loading' ? h('p', { role: 'status' }, '正在核对材料…') : null,
    load.error ? h(MemErrorBlock, { error: load.error, phase: load.phase, onRetry: load.reload }) : null,
    current?.items.map(row => h(SenseMediaItem, { key: row.inputId + ':' + row.mediaId, row, jobId, kind: current.kind, writable })),
    current && !current.items.length ? h('p', null, '此页没有材料。') : null,
    h('div', { className: 'sc-mem-toolbar' }, offset > 0 ? h('button', { className: 'sc-btn ghost', disabled: !current, onClick: () => setOffset(Math.max(0, offset - 8)) }, '上一组材料') : null,
      current?.nextOffset !== null && current?.nextOffset !== undefined ? h('button', { className: 'sc-btn ghost', onClick: () => setOffset(current.nextOffset) }, '下一组材料') : null));
}
function SenseTaskMedia({ jobId, writable }) {
  const [open, setOpen] = useState(false);
  return h('div', null, h('button', { className: 'sc-btn ghost', 'aria-expanded': open, onClick: () => setOpen(!open) }, open ? '收起材料' : '查看材料'),
    open ? h(SenseMediaList, { key: jobId, jobId, writable }) : null);
}
