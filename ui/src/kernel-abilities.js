function kernelAbilityRequest(path, body, signal) {
  return memRequest('/abilities'+path,{base:'/surfcore-api/kernel',domain:'abilities',label:'内核能力',signal,
    ...(body === undefined ? {} : {method:'POST',body,timeoutMs:body.document?.schema === 'surfcore.kernel/1' ? 140000 : path === '/invoke' ? 55000 : 15000})});
}

// Rebuild inert presentation elements without imported URLs or event handlers.
function kernelInterfacePreview(html) {
  const source = document.createElement('template');
  source.innerHTML = html;
  const allowed = new Set('article section div span p strong b em i h1 h2 h3 h4 ul ol li pre code blockquote br hr table thead tbody tr td th small'.split(' '));
  function copy(node) {
    if (node.nodeType === 3) return document.createTextNode(node.textContent);
    if (node.nodeType !== 1 || !allowed.has(node.localName)) return document.createTextNode('');
    const clean = document.createElement(node.localName);
    clean.append(...Array.from(node.childNodes,copy));
    return clean;
  }
  const body = document.createElement('div');
  body.append(...Array.from(source.content.childNodes,copy));
  return body.innerHTML;
}

function kernelInterfaceRows() {
  function pages(group) {
    const blocks = group.blocks.map(id => BLOCKS.find(block => block.id === id)?.name).filter(Boolean);
    const children = (group.groups || []).map(findGroup).filter(child => child && !child.pending);
    return [...blocks, ...children.flatMap(pages)];
  }
  return [...GROUPS, SETTINGS_GROUP].filter(group => !group.pending).map(group => {
    const children = pages(group).filter(name => name !== group.name);
    return {id:group.id, label:[group.name, ...children].join(' · ')};
  });
}

function KernelAbilitiesPage({onBack}) {
  const [data,setData]=useState(null), [busy,setBusy]=useState(true), [notice,setNotice]=useState('');
  const [name,setName]=useState(''), [preset,setPreset]=useState('developer');
  const [filter,setFilter]=useState(''), [source,setSource]=useState(''), [order,setOrder]=useState('default');
  const [layout,setLayout]=useState('columns');
  const [removal,setRemoval]=useState(null);
  const [entry,setEntry]=useState(''), [input,setInput]=useState(''), [reply,setReply]=useState(null);
  const current=useRef(null), fileRef=useRef(null);
  async function run(makeBody, invoke=false) {
    if (current.current) return;
    const ctrl=new AbortController(); current.current=ctrl; setBusy(true); setNotice(''); setReply(null);
    try {
      const body=await makeBody();
      if (ctrl.signal.aborted) return;
      const out=await kernelAbilityRequest(invoke ? '/invoke' : '',body,ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!out.ok) {
        if (!invoke && (body === undefined || out.error.code === 'abilities.api-not-mounted')) setData(null);
        setNotice(out.error.code==='abilities.api-not-mounted' ? '当前后台还没有加载能力清单。重新加载 SurfCore 后台后，可查看能力并导入文件。' : [out.error.code,out.error.message,out.error.hint].filter(Boolean).join(' · ')); return;
      }
      if (invoke) { setReply(JSON.stringify(out.raw.value,null,2)); return; }
      const next=out.data;
      if (!Number.isSafeInteger(next?.revision) || !Array.isArray(next.abilities) || !Array.isArray(next.interfaces) || !Array.isArray(next.presets)) {
        setData(null); setNotice('后台清单不完整，请刷新。'); return;
      }
      setData(next);
      if (body?.action === 'remove') {
        setRemoval(null);
        setEntry('');
        setInput('');
        setNotice('已移除能力包');
      } else if (body) setNotice('设置已保存');
    } catch(error) { if (!ctrl.signal.aborted) setNotice(error.message || '操作结果待核对，请刷新。'); }
    finally { if (current.current===ctrl) {current.current=null;setBusy(false);} }
  }
  useEffect(()=>{
    run(()=>undefined);
    return ()=>{current.current?.abort();current.current=null;};
  },[]);
  const change=fields=>run(()=>({revision:data.revision,...fields}));
  const button=(title,action,disabled=false)=>h('button',{type:'button',className:'sc-btn ghost',onClick:action,disabled:busy||disabled},title);
  const sourceNames = new Map([['core','内核自带'], ...(data?.packages ?? []).map(p => [p.id,p.name])]);
  const sources = [...new Set(data?.abilities.map(a => a.source) ?? [])];
  const activeSource = sources.includes(source) ? source : '';
  const query = filter.trim().toLocaleLowerCase();
  const sourceLabel = id => sourceNames.get(id) ?? id;
  const lane = enabled => {
    const all = data.abilities.filter(a => a.enabled === enabled);
    const rows = all.filter(a => (!activeSource || a.source === activeSource) &&
      [a.name,a.id,a.source,sourceLabel(a.source)].some(field => field.toLocaleLowerCase().includes(query)));
    if (order !== 'default') rows.sort((a,b) => a[order].localeCompare(b[order],'zh-CN',{numeric:true}) || a.id.localeCompare(b.id));
    const count = query || activeSource ? `${rows.length} / ${all.length}` : all.length;
    return h('section',{className:'sc-reflex-mod-column sc-ability-lane',key:String(enabled),'data-enabled':enabled},h('h3',null,(enabled?'启用':'禁用')+' · '+count),
      rows.length ? rows.map(a=>h('div',{className:'sc-reflex-mod-row sc-planet-cap-row',key:a.id},h('div',null,h('strong',null,a.name),
        h('div',{className:'note'},a.id+' · '+ sourceLabel(a.source))),button(enabled?'禁用':'启用',()=>change({action:'set',id:a.id,enabled:!enabled}))))
        : h('p',{className:'note'},all.length?'没有符合搜索条件的能力':'本栏暂无能力'));
  };
  const active=data?.interfaces.filter(i=>i.active) || [];
  const selected=active.find(i=>i.source+'@'+i.name===entry);
  const form=selected?.form ?? {control:'input',inputLabel:'输入文本',submitLabel:'运行',resultLabel:'结果'};
  const field={value:input,disabled:busy,onChange:e=>{setInput(e.target.value);setReply(null);}};
  return h('div',{className:'sc-page sc-abilities-page'},button('← 返回内核',onBack),h('h2',null,'内核能力清单'),
    h('div',{className:'sc-planet-cap-actions'},button('刷新',()=>run(()=>undefined)),button('导入内核、能力或界面包',()=>fileRef.current?.click(),!data),
      h('input',{type:'file',hidden:true,accept:'.json,application/json',ref:fileRef,onChange:event=>{
        const file=event.target.files?.[0]; event.target.value=''; if (!file || !data) return;
        run(async()=>{
          if(file.size>1000000) throw Error('文件超过 1 MB。');
          let document; try { document=JSON.parse((await file.text()).replace(/^\uFEFF/,'')); } catch {throw Error('文件需要使用 JSON 格式。');}
          return {action:'import',revision:data.revision,document};
        });
      }})),h('div',{role:'status'},busy?'正在处理…':notice),
    !data && h('div',{className:'sc-group-grid'},['禁用','启用'].map(label=>h('section',{className:'sc-box sc-planet-cap-panel',key:label},
      h('h3',null,label),h('p',{className:'note'},busy?'正在读取清单…':'清单尚未载入')))),
    data && h(React.Fragment,null,
      h('div',{className:'sc-planet-cap-actions sc-ability-filters'},
        h('input',{type:'search','aria-label':'搜索内核能力',placeholder:'搜索能力名称、编号或包名',value:filter,onChange:e=>setFilter(e.target.value)}),
        filter && button('清除搜索',()=>setFilter('')),
        h('label',null,'来源 ',h('select',{value:activeSource,onChange:e=>setSource(e.target.value)},h('option',{value:''},'全部来源'),sources.map(id=>h('option',{key:id,value:id},sourceLabel(id))))),
        h('label',null,'排序 ',h('select',{value:order,onChange:e=>setOrder(e.target.value)},[['default','默认顺序'],['name','按名称'],['id','按编号']].map(([value,label])=>h('option',{key:value,value},label)))),
        h('label',null,'布局 ',h('select',{value:layout,onChange:e=>setLayout(e.target.value)},h('option',{value:'columns'},'左右分栏'),h('option',{value:'stack'},'上下排列')))),
      h('div',{className:'sc-reflex-mod-columns sc-ability-lanes','data-layout':layout},[lane(false),lane(true)]),
      data.packages?.some(pack => pack.canRemove) && h('details',{className:'sc-box sc-planet-cap-panel'},
        h('summary',null,'管理已导入的能力包'),
        data.packages.filter(pack => pack.canRemove).map(pack => {
          const confirming = removal?.id === pack.id && removal.revision === data.revision;
          return h('div',{key:pack.id,className:'sc-ability-package'},h('p',null,pack.name+' · '+pack.id),
            confirming ? h('div',null,h('p',null,'移除后，该包的能力和界面会从清单消失，已有预设也会移除这些能力。'),
              button('取消',()=>setRemoval(null)),button('确认移除',()=>change({action:'remove',id:pack.id}))) :
              button('移除 '+pack.name,()=>setRemoval({id:pack.id,revision:data.revision})));
        })),
      h('section',{className:'sc-box sc-planet-cap-panel'},h('h3',null,'当前内核'),h('p',null,data.kernelPackage?.name || 'SurfCore 内置内核'),data.kernelPackage?.digest && button('切回内置内核',()=>change({action:'restoreKernel'}))),h('section',{className:'sc-box sc-planet-cap-panel'},h('h3',null,'能力预设'),
      h('div',{className:'sc-planet-cap-row'},h('input',{value:name,maxLength:100,'aria-label':'新预设名称',placeholder:'新预设名称',onChange:e=>setName(e.target.value)}),
        button('保存当前组合',()=>change({action:'save',name:name.trim()}),!name.trim())),
      h('div',{className:'sc-planet-cap-row'},h('select',{value:preset,'aria-label':'能力预设',onChange:e=>setPreset(e.target.value)},data.presets.map(p=>
        h('option',{key:p.name,value:p.name},p.protected?'开发者默认（受保护）':p.name))),button('应用预设',()=>change({action:'apply',name:preset})))),
      h('section',{className:'sc-box sc-planet-cap-panel'},h('h3',null,'当前使用的界面'),
        h('h4',null,'内核内置页面'),
        h('ul',{'aria-label':'内核内置页面'},kernelInterfaceRows().map(row=>h('li',{key:row.id},row.label))),
        h('h4',null,'已启用的扩展界面'),
        active.length ? active.map(i=>h('button',{type:'button',className:'sc-btn ghost',key:i.source+'@'+i.name,disabled:busy,onClick:()=>{setEntry(i.source+'@'+i.name);setInput(i.form?.options?.[0] || '');setReply(null);}},i.name+' · '+i.source)) : h('p',{className:'note'},'暂无启用的扩展界面。'),
        selected && h('section',{className:'sc-box'},h('h3',null,selected.name),selected.html && h('iframe',{title:selected.name,sandbox:'',referrerPolicy:'no-referrer',style:{width:'100%',border:0},srcDoc:`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">${kernelInterfacePreview(selected.html)}`}),form.description && h('p',null,form.description),
          h('label',null,form.inputLabel,form.control==='select'
            ? h('select',field,form.options.map(value=>h('option',{key:value,value},value)))
            : h(form.control==='textarea'?'textarea':'input',{...field,maxLength:65536})),
          button(form.submitLabel,()=>run(()=>({id:selected.abilityId,parameters:{text:input}}),true)),
          reply!==null && h('section',{'aria-live':'polite'},h('h4',null,form.resultLabel),h('pre',null,reply))))),h(PracticeSettings));
}
