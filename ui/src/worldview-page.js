    const nexusNodeTags = ['世界观','价值观','理想','当前状态','目的','计划'];
    const expiryOptions = [['all','全部'],['expired','过期'],['current','未过期']];
    const categoryOptions = [['all','个人与环境'],['personal','个人状态'],['environment','环境状态']];
    const categoryLabels = Object.fromEntries(categoryOptions);

    function NodeMemoryLane({node, expiry, category='all', query, revision, pending, change, visible}) {
      const expired = expiry === 'expired';
      const result = useMemoryLoad((signal, cursor) => {
        const params = new URLSearchParams({node, expiry, category, q:query, limit:'30'});
        if (cursor) params.set('cursor', cursor);
        return memRequest('/library?'+params, {signal});
      }, [node, expiry, category, query, revision], {enabled:visible});
      const items = result.data?.items || [];
      const title = category === 'all' ? (expired ? '过期' : '未过期') : categoryLabels[category];
      return h('section', {className:'sc-mem-card sc-node-lane'},
        h('h3',null,title,result.data && h('small',null,' · '+result.data.total+' 条')),
        result.error && h(MemErrorBlock,{...result,onRetry:result.reload}),
        result.phase === 'loading' && h(MemLoading,{label:'正在读取条目…'}),
        result.phase === 'empty' && h('p',{className:'sc-mem-empty'},query ? '没有匹配的记忆。' : '暂无条目。'),
        items.map((row,i) => h('article',{key:row.memoryKey+':'+i,className:'sc-node-row'},
          h('p',null,row.text), h('div',{className:'sc-mem-inline'},
            (expired ? ['过期',...row.tags.filter(t=>t!=='过期')] : row.tags).map(tag=>h('small',{key:tag,className:'sc-node-tag'},tag))),
          h('button',{className:'sc-btn ghost', disabled:!!pending, onClick:()=>change(row.memoryKey,!expired)},
            pending===row.memoryKey ? '正在保存…' : expired ? '恢复为未过期' : '标为过期'))),
        result.data?.nextCursor && h('button',{className:'sc-btn ghost',disabled:result.phase==='loading-more',onClick:result.loadMore},'加载更多'));
    }

    function NodeMemoryMap({node, revision, visible}) {
      const [expiry, setExpiry] = useState('all');
      const [category, setCategory] = useState('all');
      const classified = node === '理想' || node === '当前状态';
      return h('section',{className:'sc-mem-card'},
        h('div',{className:'sc-mem-subtabs',role:'group','aria-label':'星图过期范围'},
          expiryOptions.map(([id,label])=>h('button',{key:id,type:'button',className:'sc-mem-sub'+(expiry===id?' on':''),
            'aria-pressed':expiry===id,onClick:()=>setExpiry(id)},label))),
        classified && h('div',{className:'sc-mem-subtabs',role:'group','aria-label':'星图状态类别'},
          categoryOptions.map(([id,label])=>h('button',{key:id,type:'button',className:'sc-mem-sub'+(category===id?' on':''),
            'aria-pressed':category===id,onClick:()=>setCategory(id)},label))),
        h(NodeMemoryMapResult,{key:node+':'+expiry+':'+category,node,expiry,category,revision,visible}));
    }

    function NodeMemoryMapResult({node, expiry, category='all', revision, visible}) {
      const result = useMemoryLoad(signal => memRequest('/vector/space?'+new URLSearchParams({node,expiry,category}),{signal}),
        [node,expiry,category,revision],{enabled:visible});
      return h(React.Fragment,null,
        result.error && h(MemErrorBlock,{...result,onRetry:result.reload}),
        result.phase==='loading' && h(MemLoading,{label:'正在读取星图…'}),
        result.phase==='ready' && result.data && (result.data.points.length ? h(React.Fragment,null,
          h('p',null,'已索引 '+result.data.eligible+' 条'+(result.data.sampled?' · 星图抽样显示 '+result.data.returned+' 条':'')),
          h(MemorySpaceCanvas,{key:node+expiry+category+revision,result:result.data})) : h('p',{className:'sc-mem-empty'},'这个范围还没有已索引的记忆。')));
    }

    function WorldviewPage({node,onBack}) {
      const [tab,setTab]=useState('list'), [draft,setDraft]=useState(''), [query,setQuery]=useState('');
      const [revision,refresh]=useState(0), [visible,setVisible]=useState(!document.hidden);
      const [pending,setPending]=useState(''), [notice,setNotice]=useState('');
      const writing=useRef(null);
      const classified = node === '理想' || node === '当前状态';
      useEffect(()=>{
        const update=()=>setVisible(!document.hidden);
        document.addEventListener('visibilitychange',update);
        return ()=>{document.removeEventListener('visibilitychange',update); writing.current?.abort();};
      },[]);
      async function change(key, expired) {
        if(writing.current) return;
        const ctrl=new AbortController(); writing.current=ctrl; setPending(key); setNotice('');
        try {
          const response=await memRequest('/library/expiry',{method:'POST',body:{node,key,expired},signal:ctrl.signal});
          if(ctrl.signal.aborted) return;
          setNotice(response.ok ? (expired?'已移到过期栏。':'已恢复到未过期栏。') : [response.error?.message,response.error?.hint].filter(Boolean).join(' · '));
          refresh(n=>n+1);
        } finally {writing.current=null;if(!ctrl.signal.aborted)setPending('');}
      }
      const lane = (expiry, category) => h(NodeMemoryLane,{key:expiry+':'+category,node,expiry,category,query,revision,pending,change,visible});
      const period = expiry => h('section',{key:expiry,className:'sc-mem-card'},
        h('h2',null,expiry==='expired'?'过期':'未过期'),
        h('div',{className:'sc-state-categories'},['personal','environment'].map(category=>lane(expiry,category))));
      return h('div',{className:'sc-page sc-memory'},h('div',{className:'top'},h('h2',null,node)),
        h('div',{className:'sc-mem-actions'},h('button',{className:'sc-btn ghost',onClick:onBack},'← 返回行为环'),
          h('button',{className:'sc-btn ghost',onClick:()=>refresh(n=>n+1)},'刷新')),
        h('div',{className:'sc-mem-subtabs'},[['list','记忆条目'],['map','记忆空间星图']].map(([id,title])=>
          h('button',{key:id,className:'sc-mem-sub'+(tab===id?' on':''),'aria-pressed':tab===id,onClick:()=>setTab(id)},title))),
        notice && h('p',{role:'status'},notice),tab==='map' ? h(NodeMemoryMap,{node,revision,visible}) : h(React.Fragment,null,
          h('form',{className:'sc-mem-inline',onSubmit:e=>{e.preventDefault();setQuery(draft.trim());}},
            h('input',{className:'sc-mem-input',type:'search',maxLength:1000,'aria-label':'查询'+node+'记忆',placeholder:'查找'+node+'记忆',value:draft,onChange:e=>setDraft(e.target.value)}),
            h('button',{className:'sc-btn'},'查询'),query && h('button',{type:'button',className:'sc-btn ghost',onClick:()=>{setDraft('');setQuery('');}},'清除')),
          h('div',{className:'sc-node-lanes'+(classified?' sc-state-periods':'')},
            ['expired','current'].map(expiry=>classified ? period(expiry) : lane(expiry,'all')))));
    }
