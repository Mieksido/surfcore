const butlerAlertPath = '/interceptions';
const butlerAlertOptions = {base:'/surfcore-api/butler', domain:'butler', label:'管家提醒'};
function isButlerAlertSnapshot(snapshot) {
  return typeof snapshot?.cursor === 'string' && Number.isSafeInteger(snapshot.count) && snapshot.count >= 0 &&
    Array.isArray(snapshot.items) && snapshot.items.length === Math.min(50,snapshot.count) &&
    snapshot.items.every(item => /^[a-f0-9]{64}$/.test(item?.id) && typeof item.packId === 'string' &&
      typeof item.capabilityId === 'string' && typeof item.canEdit === 'boolean' && Number.isFinite(item.at));
}
function useButlerAlertSnapshot(detailToken, selectedId) {
  const [state,setState] = useState({items:[],count:0,problem:''});
  const refresh = useRef(null);
  useEffect(() => {
    let cursor='', dutyVersion, current, timer, generation=0, failures=0, lastCodingRead=-Infinity;
    async function read(serial) {
      if (document.hidden || serial!==generation) return;
      const started = performance.now();
      current = new AbortController();
      const query = new URLSearchParams({after:cursor});
      if (selectedId) query.set('id', selectedId);
      const result = await memRequest(butlerAlertPath+'?'+query,
        {...butlerAlertOptions,signal:current.signal,timeoutMs:30000});
      if (serial!==generation || result.aborted) return;
      const value = result.raw ?? result.data;
      let delay=0, notifyCoding=false;
      const snapshot = result.ok && isButlerAlertSnapshot(value) && value.cursor.length > 0;
      const quiet = result.ok && cursor && value?.cursor === cursor && (value.unchanged === true || snapshot);
      if (quiet) {
        failures=0;
        // A quiet host normally waits 20 s. Bound immediate replies from older hosts.
        delay=Math.max(0,1000-(performance.now()-started));
        notifyCoding=performance.now()-lastCodingRead>=20000;
      } else if (snapshot) {
        notifyCoding = true;
        cursor=value.cursor; failures=0; setState({...value,problem:'',detailToken});
        if (typeof value.dutyVersion === 'string' && value.dutyVersion !== dutyVersion) {
          dutyVersion=value.dutyVersion;
          window.dispatchEvent(new CustomEvent('surfcore:butler-duty-version',{detail:dutyVersion}));
        }
      } else {
        cursor=''; delay=Math.min(30000,1000*2**Math.min(failures++,5));
        setState(old=>({...old,problem:result.error?.message || '管家提醒状态暂时无法确认',problemCode:result.error?.code}));
      }
      if (notifyCoding) {
        lastCodingRead=performance.now();
        window.dispatchEvent(new CustomEvent('surfcore:butler-snapshot'));
      }
      timer=setTimeout(()=>read(serial),delay);
    }
    function restart() {
      generation++; current?.abort(); clearTimeout(timer); cursor='';
      if (!document.hidden) void read(generation);
    }
    refresh.current=restart;
    document.addEventListener('visibilitychange',restart);
    window.addEventListener('online',restart);
    window.addEventListener('focus',restart);
    restart();
    return ()=>{generation++; current?.abort(); clearTimeout(timer); refresh.current=null;
      document.removeEventListener('visibilitychange',restart);window.removeEventListener('online',restart);window.removeEventListener('focus',restart);};
  },[detailToken,selectedId]);
  return [state,refresh];
}
function ButlerInterceptionPopup({label, card, back, children, portrait}) {
  const layer = useRef(null);
  React.useLayoutEffect(() => {
    const dialog = layer.current;
    const viewport = dialog.closest('.sc-float-viewport');
    const previous = document.activeElement;
    let observer;
    // A native paper or Pad owns the browser's top layer until another modal opens.
    if (viewport?.querySelector('dialog:modal')) {
      const fit = () => {
        const {left, top, width, height} = viewport.getBoundingClientRect();
        Object.assign(dialog.style, {left:left+'px', top:top+'px', width:width+'px', height:height+'px'});
      };
      fit();
      dialog.showModal();
      observer = new ResizeObserver(fit);
      observer.observe(viewport);
    } else {
      dialog.show();
    }
    card.current?.focus({preventScroll:true});
    return () => {
      observer?.disconnect();
      dialog.close();
      if (previous?.isConnected) previous.focus({preventScroll:true});
    };
  }, [card]);
  function handleKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); void back();
    }
    if (event.key !== 'Tab') return;
    const panel = card.current;
    const stops = Array.from(panel.querySelectorAll('button:enabled,summary,textarea:enabled')).filter(el => el.getClientRects().length);
    const first = stops[0], last = stops.at(-1);
    if (!first || (!event.shiftKey && event.target === last) || (event.shiftKey && [panel, first].includes(event.target))) {
      event.preventDefault(); (event.shiftKey ? last : first)?.focus();
    }
  }
  return h('dialog', {ref:layer, role:'presentation', className:'sc-maid-alert-layer', onKeyDown:handleKey,
    onCancel:event=>{event.preventDefault();event.stopPropagation();void back();},
    onContextMenu:event=>{event.preventDefault(); event.stopPropagation(); void back();}},
    h(ButlerPopup, {portrait, panelRef:card, className:'sc-maid-alert', role:'dialog', 'aria-label':label, 'aria-modal':true, tabIndex:-1}, children));
}
// Confirm only after the requested popup has rendered and its window has focus.
function useButlerDisplayReceipt(target, ready) {
  const finished = useRef('');
  useEffect(() => {
    if (!ready || !target?.token || finished.current === target.token) return;
    let request, timer, failures = 0;
    const foreground = () => !document.hidden && document.hasFocus();
    async function confirm() {
      if (request || !foreground() || finished.current === target.token) return;
      clearTimeout(timer);
      const controller = new AbortController();
      request = controller;
      const result = await memRequest('/open-detail', {
        ...butlerAlertOptions, method:'POST', body:target, signal:controller.signal, timeoutMs:3000
      });
      if (controller.signal.aborted) return;
      request = null;
      // A stale token is terminal, including a retry after the first receipt arrived.
      if (result.ok || result.status === 409 || !(result.error?.retryable || result.status >= 500)) {
        finished.current = target.token;
        return;
      }
      if (foreground()) {
        const delay = Math.min(15000, 400 * 2 ** Math.min(failures++, 6));
        timer = setTimeout(confirm, delay);
      }
    }
    function resume() { if (foreground()) void confirm(); }
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    resume();
    return () => {
      clearTimeout(timer);
      request?.abort();
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
    };
  }, [target, ready]);
}
function ButlerInterceptions({detailTarget}) {
  const [snap,refresh]=useButlerAlertSnapshot(detailTarget?.token, detailTarget?.id);
  const [editor,setEditor]=useState(null), [draft,setDraft]=useState(''), [folded,setFolded]=useState(null);
  const [notice,setNotice]=useState(null), [busy,setBusy]=useState(false);
  const registryLocked=snap.problemCode==='butler.registry.locked';
  const [lockNoticeHidden,setLockNoticeHidden]=useState(false);
  useEffect(()=>{if (!registryLocked) setLockNoticeHidden(false);},[registryLocked]);
  const latestSnapshot=useRef(snap);
  latestSnapshot.current=snap;
  const active=useRef(null), card=useRef(null), closing=useRef(null), trigger=useRef(null), drafts=useRef(new Map());
  const [target,setTarget]=useState(null);
  const applied=useRef('');
  const incoming=detailTarget && detailTarget.token!==applied.current;
  const selection=incoming ? detailTarget : target;
  const fresh=selection && (!selection.token || snap.detailToken===selection.token);
  function cancelExit() {
    const exit=closing.current;
    closing.current=null;
    exit?.animation?.cancel();
  }
  React.useLayoutEffect(()=>{
    if (!detailTarget) return;
    cancelExit();
    applied.current=detailTarget.token;
    active.current?.abort();active.current=null;setBusy(false);
    setEditor(null);setDraft('');setFolded(null);setNotice(null);setTarget(detailTarget);
  },[detailTarget]);
  const head=selection ? (fresh && snap.items.find(candidate=>candidate.id===selection.id)) : snap.items[0];
  const item=incoming ? head : (editor?.item ?? head);
  const headId=head?.id;
  // Bind the ordinary popup before its buttons can receive input, just like a desktop-selected event.
  React.useLayoutEffect(()=>{
    if (!selection && headId && folded!==headId) setTarget({id:headId});
  },[selection,headId,folded]);
  const receiptReady = !incoming && fresh && Boolean(snap.cursor) && !snap.problem;
  useButlerDisplayReceipt(target, receiptReady);
  const message=notice?.id===item?.id ? notice?.text : '';
  const pendingItem=item && snap.items.find(candidate=>candidate.id===item.id);
  const canEdit=pendingItem?.canEdit && !snap.problem;
  useEffect(()=>()=>{cancelExit();active.current?.abort();active.current=null;},[]);
  useEffect(()=>{if(editor) card.current?.querySelector('textarea')?.focus();},[editor]);
  async function submit(action) {
    if (!item || active.current || closing.current || (action!=='acknowledge' && !canEdit) ||
      (action==='append' && (!editor || editor.stale))) return;
    const controller=new AbortController();active.current=controller;setBusy(true);setNotice(null);
    const request=body=>memRequest(butlerAlertPath,{...butlerAlertOptions,method:'POST',body,signal:controller.signal,keepErrorPayload:true});
    const body={id:item.id,action,...(action==='append'?{note:draft,promptVersion:editor.promptVersion}:{})};
    let result=await request(body);
    if (action==='stop') {
      const channel=openRefreshChannel('surfcore:butler-duties-changed');
      try { channel?.postMessage('refresh'); } finally { channel?.close(); }
    }
    if(active.current!==controller) return;
    const reloading=action==='append' && result.error?.code==='butler.interceptions.changed';
    if (reloading) {
      setEditor(previous=>previous && {...previous,stale:true});
      result=await request({id:item.id,action:'editor'});
      if(active.current!==controller) return;
    }
    const value=result.raw??result.data;
    if(action==='editor' || reloading) {
      const current=latestSnapshot.current;
      const complete=result.ok && value?.ok===true && value.id===item.id && value.packId===item.packId &&
        value.capabilityId===item.capabilityId && typeof value.supplement==='string' &&
        typeof value.promptVersion==='string' && /^[a-f0-9]{64}$/.test(value.promptVersion) &&
        ['provider','model','instruction','effectiveInstruction','protocol'].every(key=>typeof value[key]==='string' && value[key].trim());
      if (complete && !current.problem && current.items.some(entry=>entry.id===item.id && entry.canEdit)) {
        setEditor({...value,item});setDraft(drafts.current.get(item.id)??'');
        if (reloading) setNotice({id:item.id,text:'判据已更新。请对照上方的新内容，再决定是否保存你的草稿。'});
      } else if (current.items.some(entry=>entry.id===item.id && entry.canEdit)) {
        const retry=reloading?'草稿已保留。请返回后重新打开判据。':'请重新打开判据。';
        setNotice({id:item.id,text:[result.error?.message || '暂时无法确认完整的判断提示词。',retry].join(' ')});
      }
    } else if(result.ok && value?.ok===true && value.id===item.id && value.action===action) {
      drafts.current.delete(item.id);setEditor(null);setDraft('');setFolded(item.id);setTarget(null);
    } else {
      const problem=result.error;
      setNotice({id:item.id,text:value?.supervisionStopped?'这项能力已停止监管，提醒的处理记录尚待核对。':
        [problem?.message || '操作结果待核对',problem?.hint,problem?.code].filter(Boolean).join(' · ')});
    }
    active.current=null;setBusy(false);refresh.current?.();
  }
  async function back() {
    if(busy || closing.current) return;
    const exit={};
    closing.current=exit;
    try {
      if(card.current?.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        exit.animation=card.current.animate([{opacity:1,translate:'0 0'},{opacity:0,translate:'0 8px'}],{duration:180,easing:'ease-in'});
        await exit.animation.finished;
      }
    } catch { /* A newer desktop target can cancel this exit. */ }
    if (closing.current!==exit) return;
    closing.current=null;
    if(editor) {setEditor(null);requestAnimationFrame(()=>trigger.current?.focus());}
    else {setFolded(item?.id);setTarget(null);}
  }
  if (selection && !item) return h(ButlerInterceptionPopup,{label:'管家拦截详情',card,back},
    h('p',{role:'status'},snap.problem || (fresh?'这条提醒已不在当前待处理列表中。':'正在打开这条提醒…')),
    h('button',{type:'button',disabled:busy,onClick:back},'返回'));
  if(!item || (!editor && folded===item.id)) {
    if (!item && registryLocked && !lockNoticeHidden) {
      return h('button',{className:'sc-maid-alert-chip',type:'button',title:'能力登记已锁定，待处理提醒暂时无法读取。系统会自动复查。',
        onClick:()=>setLockNoticeHidden(true)},'管家状态 · 能力登记已锁定 · 收起');
    }
    if(!item && (!snap.problem || registryLocked)) return h(CodingQuestion);
    return h('button',{className:'sc-maid-alert-chip',type:'button',onClick:()=>{setFolded(null);setNotice(null);refresh.current?.();}},
      item?'管家提醒 · '+snap.count : '管家状态 · '+snap.problem+'，点击重试');
  }
  const button=(label,action,disabled,ref)=>h('button',{type:'button',ref,disabled:busy || disabled,onClick:()=>submit(action)},label);
  return h(ButlerInterceptionPopup,{card,back,portrait:editor ? undefined : BUTLER_ART.interception,label:editor?'改变对该行为的判据':'管家拦截提醒'},
    h('header',null,h('strong',null,editor?'改变对该行为的判据':'奥可缇维亚拦截了一次操作'),
      h('small',null,new Date(item.at).toLocaleString())),
    !editor && h('p',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},item.explanation || '这次操作已被拦下。这条记录没有留下当时的具体说明。'),
    !editor && h('details',null,h('summary',null,'能力信息'),h('small',null,item.packId+' · '+item.capabilityId)),
    editor ? h(React.Fragment,null,
      h('p',null,editor.provider+' / '+editor.model),!editor.stale && h('details',{open:true},h('summary',null,'当前判断提示词'),h('pre',null,editor.effectiveInstruction)),
      !editor.stale && h('details',null,h('summary',null,'判断依据与回复格式'),h('pre',null,editor.protocol)),
      h('label',null,'追加说明',h('textarea',{value:draft,disabled:busy,readOnly:!canEdit,onChange:e=>{const text=e.target.value;setDraft(text);drafts.current.set(item.id,text);}})),
      h('footer',null,h('button',{type:'button',disabled:busy,onClick:back},'返回'),button('保存说明','append',!canEdit||editor.stale||!draft.trim()))) :
    h('footer',null,button('知道了','acknowledge',!!snap.problem),button('停止监管该能力','stop',!canEdit),button('改变对该行为的判据','editor',!canEdit,trigger)),
    (!canEdit || busy || message) && h('p',{role:'status'},message || (busy?'正在提交…':snap.problem||(editor && !pendingItem?'这条提醒已处理。你可以复制草稿后返回。':'这条提醒对应的监管设置已变化。'))));
}