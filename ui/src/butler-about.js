const BUTLER_UI_VERSION = __BUTLER_UI_VERSION__;
const releaseChannelLabels = {main:'正式版', 'pre-release':'先行版', dev:'站长测试版'};

function ButlerChannelResult({channel, result, stableVersion, onInstall, locked}) {
  const label = releaseChannelLabels[channel];
  if (!result) return null;
  if (result.error) return h('p',{role:'status'},`${label}：${result.error}`);
  const available = result.state === 'available';
  const promoted = channel === 'main' && available && result.installed.startsWith(result.version+'-pre-release.');
  const superseded = channel === 'pre-release' && result.version.split('-')[0] === stableVersion;
  let message;
  if (promoted) message = `你正在体验的 ${result.version} 已正式发布。`;
  else if (superseded) message = `该期先行版 ${result.version} 已有对应的正式版。`;
  else if (available) message = `可更新到${label} ${result.version}。`;
  else if (result.state === 'current') message = `已是最新${label} ${result.version}。`;
  else message = `当前${label}为 ${result.version}，低于本机 ${result.installed}。`;
  return h('div',{'data-release-channel':channel},h('p',{role:'status'},message),
    available && !superseded && h(React.Fragment,null,
      result.receipt && h('button',{type:'button',disabled:locked,onClick:()=>onInstall(result),'aria-label':`更新到${label} ${result.version}`},'更新'),
      h('a',{href:result.page,target:'_blank',rel:'noopener noreferrer'},`打开${label}发行页`),
      h('p',null,result.filename),h('p',null,'SHA-256 ',h('code',null,result.sha256))));
}

const updateApi = {base:'/surfcore-api/butler',domain:'butler',label:'更新'};
const updatePhases = {
  preparing:'正在核对本机安装', downloading:'正在下载', verifying:'正在校验发行包',
  'waiting-exit':'已校验。请保存工作并完全退出 DSH，稍候重新打开。',
  installing:'正在安装程序文件', installed:'更新已完成', failed:'更新失败', unknown:'需要核对更新记录',
};
function UpdateProgress({job}) {
  if (!job || !updatePhases[job.state]) return null;
  const {state,version,received,total} = job;
  const downloading = state === 'downloading' && total > 0;
  const mib = count => (count / 1048576).toFixed(1);
  return h('div',{'data-update-state':state},
    h('p',{role:'status'},[version,updatePhases[state],job.message].filter(Boolean).join(' · ')),
    downloading && h('div',null,
      h('progress',{'aria-label':'发行包下载进度',style:{width:'100%'},value:received,max:total}),
      h('span',null,`${Math.floor(100*received/total)}% · ${mib(received)} / ${mib(total)} MiB`)),
    ['preparing','verifying','installing'].includes(state) && h('progress',{'aria-label':updatePhases[state],style:{width:'100%'}}));
}

function ButlerUpdateCheck({installedChannel,installedVersion,active}) {
  const [chosen,setChosen] = useState(null);
  const [results,setResults] = useState({});
  const [busy,setBusy] = useState(false);
  const pending = useRef(null);
  const [job,setJob] = useState(null);
  const [notice,setNotice] = useState('');
  const [statusAttempt,refreshStatus] = useState(0);
  const [submitting,setSubmitting] = useState(false);
  const posting = useRef(false);
  const locked = submitting || ['preparing','downloading','verifying','waiting-exit','installing'].includes(job?.state) || (job?.state === 'unknown' && !job.canCheck);
  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    let timer;
    async function poll() {
      const out = await memRequest('/update-status',{...updateApi,signal:ctrl.signal});
      if (ctrl.signal.aborted) return;
      const data = out.raw ?? out.data;
      if (!out.ok || !data?.ok) {
        setNotice('暂时读不到更新状态，可重新读取。');
        return;
      }
      setJob(data);
      if (['preparing','downloading','verifying','installing','waiting-exit'].includes(data.state)) {
        timer = setTimeout(poll,data.state === 'waiting-exit' ? 3000 : 400);
      }
    }
    void poll();
    return () => { ctrl.abort(); clearTimeout(timer); };
  },[active,statusAttempt]);
  async function install({channel,version,receipt}) {
    if (posting.current || locked) return;
    posting.current = true; setSubmitting(true); setNotice('');
    try {
      const out = await memRequest('/install-update',{...updateApi,method:'POST',body:{channel,version,receipt}});
      const data = out.raw ?? out.data;
      if (out.ok && data?.ok) setJob(data);
      else setNotice(out.error?.message || '无法开始更新，请重新检查。');
    } finally {
      posting.current = false; setSubmitting(false); refreshStatus(n=>n+1);
    }
  }
  const channelGuideId = React.useId();
  const channel = chosen ?? installedChannel ?? 'main';
  useEffect(() => {
    setResults({}); setBusy(false);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [active,channel]);
  async function check() {
    if (!active || pending.current) return;
    const request = new AbortController(); pending.current = request;
    setBusy(true); setResults({}); setNotice('');
    const targets = channel === 'pre-release' ? ['pre-release','main'] : [channel];
    await Promise.all(targets.map(async target => {
      let result;
      try {
        const out = await memRequest('/check-update',{base:'/surfcore-api/butler',domain:'butler',label:'检查发行版本',method:'POST',body:{channel:target},signal:request.signal,timeoutMs:16000});
        const data = out.raw ?? out.data;
        result = out.ok && data?.ok && data.channel === target ? data : {error:out.error?.message || '暂时无法检查发行版本。'};
      } catch {
        result = {error:'暂时无法检查发行版本。'};
      }
      if (pending.current === request) setResults(previous => ({...previous,[target]:result}));
    }));
    if (pending.current === request) { pending.current = null; setBusy(false); }
  }
  const newerStable = results.main?.state === 'available' ? results.main.version : null;
  const order = channel !== 'pre-release' ? [channel] : newerStable ? ['main','pre-release'] : ['pre-release','main'];
  return h('div',null,h('h3',null,'SurfCore 更新'),
    installedVersion && h('p',null,`当前安装 ${installedVersion} · ${releaseChannelLabels[installedChannel]}`),
    h('ul',{id:channelGuideId},
      h('li',null,'正式用户请选择 ',h('code',null,'main'),' 分支。'),
      h('li',null,'开发者或测试用户请选择 ',h('code',null,'pre-release'),' 分支。'),
      h('li',null,h('code',null,'dev'),' 分支更新极其频繁，仅供站长测试。',h('strong',null,'请所有用户勿选此分支。'))),
    h('select',{'aria-label':'更新通道','aria-describedby':channelGuideId,value:channel,onChange:e=>setChosen(e.target.value)},
      Object.entries(releaseChannelLabels).map(([id,label])=>h('option',{key:id,value:id},label+' · '+id))),
    h('button',{type:'button',disabled:busy || locked || !installedChannel,onClick:check},busy?'正在检查…':'检查更新'),
    order.map(target=>h(ButlerChannelResult,{key:target,channel:target,result:results[target],stableVersion:newerStable,onInstall:install,locked})),
    h(UpdateProgress,{job}),
    notice && h('div',null,h('span',{role:'status'},notice),h('button',{type:'button',onClick:()=>{setNotice('');refreshStatus(n=>n+1);}},'重新读取状态')));
}

function ButlerAbout({active}) {
  const list = useInstalledModules(active);
  const [info, setInfo] = useState(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    setInfo(null);
    async function read() {
      const result = await memRequest('/versions', {base:'/surfcore-api/butler',domain:'butler',label:'组件版本',signal:request.signal});
      if (request.signal.aborted) return;
      const data = result.raw ?? result.data;
      if (!result.ok || data?.ok !== true) {
        setInfo({failed:true});
        return;
      }
      const version = value => typeof value === 'string' && value.trim() ? value.trim() : null;
      const surfcore = version(data.surfcore);
      const runtime = version(data.runtime);
      let kernel = version(data.kernel?.version);
      if (data.kernel?.distribution === 'surfcore' && data.kernel.version === null && surfcore) {
        kernel = '随 SurfCore '+surfcore+' 分发';
      }
      setInfo({surfcore,channel:data.channel,runtime,kernel,failed:!surfcore || !runtime || !kernel});
    }
    void read();
    return () => request.abort();
  }, [attempt,active]);
  const text = info ? '未知' : '正在读取…';
  const row = (label,version) => h('div',{key:label},h('dt',null,label),h('dd',null,version));
  return h('section',{className:'sc-maid-reader sc-maid-versions'},h(ButlerUpdateCheck,{installedChannel:info?.channel,installedVersion:info?.surfcore,active}),h('h3',null,'组件版本'),
    h('dl',null,row('SurfCore',info?.surfcore || text),row('内核',info?.kernel || text),
      row('大适配器',info?.runtime || text),row('UI',BUTLER_UI_VERSION)),
    info?.failed && h('button',{type:'button',onClick:()=>retry(n=>n+1)},'重新读取版本'),
    h('h3',null,'已安装模块'),
    list.phase==='ready' ? (list.rows.length ? h('dl',null,list.rows.map(item=>row(item.packId,item.identity.version || '未知'))) : h('p',null,'还没有安装模块。')) :
      h(React.Fragment,null,h('p',{role:'status'},list.phase==='loading'?'正在读取模块版本…':'暂时无法确认已安装模块。'),list.phase==='unknown' && h('button',{type:'button',onClick:list.refresh},'重试')));
}
