const BUTLER_UI_VERSION = __BUTLER_UI_VERSION__;
const releaseChannelLabels = {main:'正式版', 'pre-release':'先行版', dev:'站长测试版'};

function ButlerChannelResult({channel, result, stableVersion}) {
  const label = releaseChannelLabels[channel];
  if (!result) return null;
  if (result.error) return h('p',{role:'status'},`${label}：${result.error}`);
  const available = result.state === 'available';
  const promoted = channel === 'main' && available && result.installed.startsWith(result.version+'-pre-release.');
  const superseded = channel === 'pre-release' && result.version.split('-')[0] === stableVersion;
  let message;
  if (promoted) message = `你正在体验的 ${result.version} 已正式发布。`;
  else if (superseded) message = `该期先行版 ${result.version} 已有对应的正式版。`;
  else if (available) message = `可手动更新到${label} ${result.version}。`;
  else if (result.state === 'current') message = `已是最新${label} ${result.version}。`;
  else message = `当前${label}为 ${result.version}，低于本机 ${result.installed}。`;
  return h('div',{'data-release-channel':channel},h('p',{role:'status'},message),
    available && !superseded && h(React.Fragment,null,
      h('a',{href:result.page,target:'_blank',rel:'noopener noreferrer'},`打开${label}发行页`),
      h('p',null,result.filename),h('p',null,'SHA-256 ',h('code',null,result.sha256))));
}

function ButlerUpdateCheck({installedChannel,installedVersion,active}) {
  const [chosen,setChosen] = useState(null);
  const [results,setResults] = useState({});
  const [busy,setBusy] = useState(false);
  const pending = useRef(null);
  const channelGuideId = React.useId();
  const channel = chosen ?? installedChannel ?? 'main';
  useEffect(() => {
    setResults({}); setBusy(false);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [active,channel]);
  async function check() {
    if (!active || pending.current) return;
    const request = new AbortController(); pending.current = request;
    setBusy(true); setResults({});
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
  return h('div',null,h('h3',null,'SurfCore 手动更新'),
    installedVersion && h('p',null,`当前安装 ${installedVersion} · ${releaseChannelLabels[installedChannel]}`),
    h('ul',{id:channelGuideId},
      h('li',null,'正式用户请选择 ',h('code',null,'main'),' 分支。'),
      h('li',null,'开发者或测试用户请选择 ',h('code',null,'pre-release'),' 分支。'),
      h('li',null,h('code',null,'dev'),' 分支更新极其频繁，仅供站长测试。',h('strong',null,'请所有用户勿选此分支。'))),
    h('select',{'aria-label':'更新通道','aria-describedby':channelGuideId,value:channel,onChange:e=>setChosen(e.target.value)},
      Object.entries(releaseChannelLabels).map(([id,label])=>h('option',{key:id,value:id},label+' · '+id))),
    h('button',{type:'button',disabled:busy || !installedChannel,onClick:check},busy?'正在检查…':'检查更新'),
    order.map(target=>h(ButlerChannelResult,{key:target,channel:target,result:results[target],stableVersion:newerStable})),
    order.some(target=>results[target]?.state==='available') && h('p',null,'校验下载的 ZIP 后，退出 DSH，手动替换主程序，再打开 DSH。'));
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
