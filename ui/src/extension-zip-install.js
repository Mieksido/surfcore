// Read only the ZIP directory. A matching pair still needs the host's full inspection.
async function extensionZipProblem(file, signal) {
  const invalid = '无法读取 ZIP 目录。请重新选择完整的 ZIP 文件。';
  let windowStart = -1, windowBytes = new Uint8Array();
  async function view(at, length) {
    signal.throwIfAborted();
    if (!Number.isSafeInteger(at + length) || at < 0 || at + length > file.size) throw Error('zip-range');
    if (at < windowStart || at + length > windowStart + windowBytes.length) {
      windowStart = at;
      windowBytes = new Uint8Array(await file.slice(at, at + Math.max(65557, length)).arrayBuffer());
      signal.throwIfAborted();
    }
    return new DataView(windowBytes.buffer, at - windowStart, length);
  }
  try {
    const start = Math.max(0, file.size - 65557), tail = await view(start, file.size - start);
    let end = tail.byteLength - 22;
    while (end >= 0 && !(tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength)) end--;
    if (end < 0) return invalid;
    let directoryEnd = start + end, size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
    if (size === 0xffffffff || at === 0xffffffff || tail.getUint16(end + 10, true) === 0xffff) {
      const locator = await view(directoryEnd - 20, 20);
      if (locator.getUint32(0, true) !== 0x07064b50) return invalid;
      directoryEnd = Number(locator.getBigUint64(8, true));
      const record = await view(directoryEnd, 56);
      if (record.getUint32(0, true) !== 0x06064b50) return invalid;
      size = Number(record.getBigUint64(40, true)); at = Number(record.getBigUint64(48, true));
    }
    if (at + size !== directoryEnd) return invalid;
    const missing = new Set(['pack.json', 'capabilities.json']), decoder = new TextDecoder();
    let toolManifests = 0;
    while (at < directoryEnd) {
      const header = await view(at, 46);
      if (header.getUint32(0, true) !== 0x02014b50) return invalid;
      const length = header.getUint16(28, true);
      const next = at + 46 + length + header.getUint16(30, true) + header.getUint16(32, true);
      if (next > directoryEnd) return invalid;
      const parts = decoder.decode(await view(at + 46, length)).split(/[\\/]/);
      const name = parts.pop();
      if (name === 'capability-tool.json' && (parts.length === 0 || (parts.length === 1 && parts[0] && parts[0] !== '.' && parts[0] !== '..'))) toolManifests++;
      missing.delete(name);
      if (!missing.size) return '';
      at = next;
    }
    if (missing.size === 2 && toolManifests === 1) return '找到了能力工具清单。请打开对应模块的行星，点「导入能力工具 ZIP」。如果还没安装模块，先在这里导入模块扩展包。此文件缺少扩展清单 pack.json 和 capabilities.json。';
    return '缺少扩展清单 ' + [...missing].join(' 和 ') + '。请选择surfcore兼容的扩展包';
  } catch (error) {
    if (signal.aborted) throw error;
    return invalid;
  }
}

const extensionDigest = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
function validInstalledRows(rows) {
  const hasText = value => typeof value === 'string' && value.trim().length > 0;
  if (!Array.isArray(rows)) return false;
  const seen = new Set();
  return rows.every(row => {
    const id = row?.identity;
    if (!hasText(id?.publisher) || !hasText(id.name) || !hasText(id.version) ||
        row.packId !== id.publisher+'/'+id.name || !extensionDigest(row.digest) || seen.has(row.packId)) return false;
    seen.add(row.packId);
    return true;
  });
}
function installSnapshot(data) {
  return data?.ok===true && data.state==='ready' && data.busy===false && data.replacementActive===false &&
    validInstalledRows(data.packages);
}
function ExtensionZipInstall() {
  const picker = useRef(null), dialog = useRef(null), trigger = useRef(null);
  const request = useRef(null);
  const [file,setFile] = useState(null), [review,setReview] = useState(null);
  const [phase,setPhase] = useState('idle'), [notice,setNotice] = useState('');
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (file) dialog.current?.showModal(); }, [file]);
  const busy = phase === 'submitting';
  function select(event) {
    const choice = event.target.files[0];
    event.target.value = '';
    if (!choice) return;
    setFile(choice); setReview(null);
    const problem = !/\.zip$/i.test(choice.name) ? '请选择 ZIP 文件。' : choice.size === 0 ? '这个 ZIP 是空文件，请重新选择。' : '';
    setPhase(problem ? 'invalid' : 'selected');
    setNotice(problem);
  }
  async function submit(action) {
    if (request.current) return;
    const ctrl = new AbortController(); request.current = ctrl;
    setPhase(action==='prepare-zip' ? 'checking' : 'submitting');
    setNotice({ 'prepare-zip':'正在检查 ZIP…', commit:'正在安装…', status:'正在核对安装记录…' }[action]);
    try {
      const options = {base:'/surfcore-api/packs',domain:'packs',label:'扩展安装',signal:ctrl.signal,timeoutMs:120000};
      if (action==='prepare-zip') {
        const problem = await extensionZipProblem(file, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (problem) { setPhase('invalid'); setNotice(problem); return; }
        Object.assign(options,{method:'POST',timeoutMs:0,form:file.slice(0,file.size,'application/zip')});
      }
      if (action==='commit') Object.assign(options,{method:'POST',body:{token:review.token,digest:review.digest,ack:true,...(review.previous?{replaceDigest:review.previous.digest}:{})}});
      const out = await memRequest('/'+action,options);
      if (ctrl.signal.aborted) return;
      const data = out.raw ?? out.data;
      if (!out.ok) {
        if (action==='prepare-zip' && out.error?.code==='extension.locked') {
          setPhase('locked');
          setNotice(['安装器尚未检查这个 ZIP。',out.error.message,out.error.hint,out.error.code].filter(Boolean).join(' · '));
          return;
        }
        const uncertain = action==='status' || (action==='commit' && (!out.status || out.status>=500 || out.error?.unknown || out.error?.code?.includes('api-not-json')));
        setPhase(uncertain ? 'unknown' : 'retry');
        setNotice([out.error?.message,out.error?.hint,out.error?.code].filter(Boolean).join(' · ') || '暂时无法确认结果。');
      } else if (action==='prepare-zip' && data?.ok===true && data.token && extensionDigest(data.digest) && data.identity?.version &&
        data.packId===data.identity.publisher+'/'+data.identity.name && data.manifestDigest && data.counts) {
        const result=await memRequest('/status',{base:options.base,domain:'packs',label:'读取已安装版本',signal:ctrl.signal});
        if(ctrl.signal.aborted)return;
        const snapshot=result.raw??result.data;
        if(!result.ok || !installSnapshot(snapshot)) {
          setPhase('retry'); setNotice('暂时无法确认已安装版本，请稍后重新检查 ZIP。'); return;
        }
        const previous=snapshot.packages.find(row=>row.packId===data.packId);
        const canReplace=!previous || previous.blockers?.includes('binding-other-host') || ['installed-disabled','idle','stopped','running'].includes(previous.state);
        setReview({...data,previous}); setPhase(canReplace?'review':'needs-stop');
        setNotice(previous?.state==='running'?'确认替换会先停用当前模块，安装完成后保持停用。':canReplace?'':'等待宿主确认模块状态后重新检查 ZIP。');
      } else if (action==='commit' && data?.ok===true && data.state==='installed-disabled' && data.packId===review.packId && extensionDigest(data.digest) && data.baseDigest===review.digest && data.retainedPrevious===!!review.previous) {
        notifyModuleChange(); setPhase('done'); setNotice('当前已安装 '+review.packId+' · '+review.identity.version+'。');
      } else if (action==='status' && installSnapshot(data)) {
        const current = data.packages.find(row => row.packId === review.packId);
        if (current?.identity.version === review.identity.version && (current.baseDigest ?? current.digest) === review.digest) {
          notifyModuleChange();
          setPhase('checked');
          setNotice('当前已安装 '+review.packId+' · '+review.identity.version+'。本次'+(review.previous?'替换':'安装')+'结果无法确认。');
        } else {
          setPhase('retry'); setNotice('安装记录中还没有这份 ZIP，请重新检查。');
        }
      } else {
        setPhase(action==='prepare-zip'?'retry':'unknown'); setNotice('宿主回执不完整，结果暂时无法确认。');
      }
    } catch {
      if (!ctrl.signal.aborted) { setPhase(action==='prepare-zip'?'retry':'unknown'); setNotice('连接中断，结果暂时无法确认。'); }
    } finally { if(request.current===ctrl) request.current=null; }
  }
  return h(React.Fragment,null,
    h('button',{type:'button',ref:trigger,className:'sc-btn ghost sc-zip-trigger',onClick:()=>picker.current.click()},'导入'),
    h('input',{hidden:true,type:'file',accept:'.zip,application/zip',ref:picker,onChange:select}),
    file && h('dialog',{ref:dialog,className:'sc-zip-dialog','aria-label':'导入扩展',onCancel:e=>{if (busy) e.preventDefault(); else if (phase==='checking') request.current?.abort();},onClose:event=>{
      const focused=document.activeElement;
      if (!focused || focused===document.body || event.currentTarget.contains(focused)) trigger.current?.focus();
      setFile(null);
    }},
      h('h2',null,'导入扩展'), h('p',{className:'sc-zip-name'},file.name),
      ['review','needs-stop'].includes(phase) && h('div',null,h('strong',null,review.packId+' · '+review.identity.version),
        review.previous && h('p',null,'当前 '+review.previous.identity.version+' → 待安装 '+review.identity.version+
          (review.previous.identity.version===review.identity.version?'（同版本替换）':'')+'。如正在运行，将先停用。替换后保持停用。'),
        h('p',null,'能力清单已通过检查。一级 '+review.counts[1]+' / 二级 '+review.counts[2]+' / 三级 '+review.counts[3]),
        h('p',null,review.reflexBundle ? '预装反射弧 '+review.reflexBundle.count+' 条，默认启用 '+review.reflexBundle.enabledCount+' 条。' : '此包未声明预装反射弧。')),
      h('p',{role:'status'},notice),h('div',{className:'sc-zip-actions'},
        h('button',{type:'button',className:'sc-btn ghost',disabled:busy,onClick:()=>{if(phase==='checking') request.current?.abort(); dialog.current.close();}},phase==='checking'?'取消检查':phase==='done'?'完成':'关闭'),
        ['selected','retry'].includes(phase) && h('button',{className:'sc-btn',onClick:()=>submit('prepare-zip')},'检查 ZIP'),
        phase==='review' && h('button',{className:'sc-btn',onClick:()=>submit('commit')},review.previous?'确认替换':'确认安装'),
        phase==='unknown' && h('button',{className:'sc-btn',onClick:()=>submit('status')},'核对安装状态'))));
}
