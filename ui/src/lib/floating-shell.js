/* UI 壳：使用宿主 shell.overlay；不占 main 页面，不代表内核运行状态。 */
const FLOAT_FADE_MS = 500;
const FLOAT_POSITION_KEY = 'surfcore.launcher.position.v1';
const FLOAT_CSS = `
.sc-floating-shell{position:fixed;inset:0;pointer-events:none!important;z-index:30;color-scheme:dark}
.sc-launcher{position:absolute;left:clamp(4px,var(--sc-launch-x,var(--dsh-windows-sidebar-width,280px)),max(4px,calc(100% - 124px)));top:clamp(3px,var(--sc-launch-y,3px),max(3px,calc(100% - 32px)));width:120px;height:29px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;gap:9px;padding:0 12px;border:1px solid #538bb7;border-radius:8px;background:linear-gradient(115deg,#101c30,#15283d 65%,#23283f);color:#cceaff;font:600 11px/1 Arial,sans-serif;letter-spacing:1.8px;box-shadow:inset 0 0 12px #63b8e41a,0 2px 8px #03081738;cursor:grab;touch-action:none;user-select:none;pointer-events:auto;-webkit-app-region:no-drag;z-index:2}
.sc-launcher:hover,.sc-launcher:focus-visible{border-color:#a1d6ff;outline:1px solid #739bb8;outline-offset:2px}
.sc-launcher:active{cursor:grabbing}.sc-launcher[aria-expanded="true"]{border-color:#8ccbf4;background:linear-gradient(115deg,#15273c,#203451)}
.sc-launcher{padding:0 9px;gap:7px;font-size:10px;letter-spacing:1.4px}
.sc-launcher-orb{flex:0 0 15px;width:15px;height:15px;border:1px solid #8cbfe7;border-radius:50%;position:relative;box-shadow:0 0 8px #6d9de74d}
.sc-launcher-orb:before{content:"";position:absolute;inset:3px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#dbf4ff,#6ca8eb 55%,#7b7bb9)}
.sc-float-viewport{position:absolute;inset:36px 0 0;opacity:0;transition:opacity .5s ease;pointer-events:none;-webkit-app-region:no-drag;background:#02050b35;outline:none}
.sc-float-viewport[data-visible="true"]{opacity:1;pointer-events:auto}
.sc-float-viewport .sc-root{background:transparent;border-radius:0}
.sc-hide-panel{border:1px solid #4e7898;background:#102035;color:#b5d9ed;border-radius:5px;padding:1px 7px;font-size:15px;cursor:pointer}
@media(prefers-reduced-motion:reduce){.sc-float-viewport{transition:none}}
`;

// The overlay is mounted even when the user has put SurfCore away.
function useDesktopDetailTarget(onTarget) {
  const manualReopen = useRef(null);
  useEffect(()=>{
    let active, timer, generation=0, last='';
    let revisit = false;
    const foreground=()=>!document.hidden && document.hasFocus();
    async function listen(epoch) {
      if (generation!==epoch || !foreground()) return;
      active=new AbortController();
      const result=await memRequest('/open-detail?after='+encodeURIComponent(revisit ? '' : last),
        {...butlerAlertOptions,signal:active.signal,timeoutMs:30000});
      if (generation!==epoch || !foreground()) return;
      const target=(result.raw??result.data)?.target;
      const accept = target && (target.token!==last || revisit);
      if (result.ok) revisit=false;
      if (result.ok && accept && /^[a-f0-9]{64}$/.test(target.id) && typeof target.token==='string') {
        last=target.token;
        onTarget(target);
      }
      timer=setTimeout(()=>listen(epoch),result.ok?0:5000);
    }
    function restart() { generation++; active?.abort(); clearTimeout(timer); if (foreground()) void listen(generation); }
    // After a manual reopen, fetch the card's current target even if the previous panel saw its token.
    // Folding again withdraws that repeat request while new desktop clicks still open normally.
    manualReopen.current = opening => {
      revisit = opening && Boolean(last);
      if (revisit) restart();
    };
    document.addEventListener('visibilitychange',restart);
    window.addEventListener('focus',restart); window.addEventListener('blur',restart);
    restart();
    return ()=>{manualReopen.current=null;generation++; active?.abort(); clearTimeout(timer); document.removeEventListener('visibilitychange',restart);
      window.removeEventListener('focus',restart); window.removeEventListener('blur',restart);};
  },[onTarget]);
  return manualReopen;
}

function FloatingShell() {
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);
  const [detailTarget,setDetailTarget] = useState(null);
  const launcherRef = useRef(null);
  const viewportRef = useRef(null);
  const timerRef = useRef(null);
  const openingRef = useRef(0);
  const dragRef = useRef(null);
  const suppressClick = useRef(false);
  const saved = useMemo(() => {
    try {
      const p = JSON.parse(localStorage.getItem(FLOAT_POSITION_KEY));
      return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? { '--sc-launch-x': p.x + 'px', '--sc-launch-y': p.y + 'px' } : {};
    } catch { return {}; }
  }, []);
  // 拖入口时只移动按钮；不会让整套内核页面重新渲染。
  const openDetail=useMemo(()=>target=>{
    clearTimeout(timerRef.current);setDetailTarget(target);setMounted(true);setVisible(true);
  },[]);
  const manualReopen=useDesktopDetailTarget(openDetail);
  const dismiss = useMemo(() => () => {
    manualReopen.current?.(false);
    cancelAnimationFrame(openingRef.current);
    clearTimeout(timerRef.current);
    setVisible(false); setDetailTarget(null);
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    timerRef.current = setTimeout(() => {
      const viewport = viewportRef.current;
      const doc = viewport?.ownerDocument;
      if (doc?.hasFocus() && (doc.activeElement === doc.body || viewport.contains(doc.activeElement))) {
        launcherRef.current?.focus({preventScroll:true});
      }
      setMounted(false);
    }, reduced ? 0 : FLOAT_FADE_MS);
  }, [manualReopen]);
  const panel = useMemo(() => h(Panel, { onDismiss: dismiss, detailTarget }), [dismiss,detailTarget]);
  useEffect(() => () => { clearTimeout(timerRef.current);cancelAnimationFrame(openingRef.current); }, []);
  useEffect(() => {
    if (!mounted) return undefined;
    openingRef.current = requestAnimationFrame(() => {
      openingRef.current = requestAnimationFrame(() => { setVisible(true);
        const viewport = viewportRef.current;
        if (viewport && !viewport.contains(document.activeElement)) viewport.focus(); });
    });
    return () => cancelAnimationFrame(openingRef.current);
  }, [mounted]);
  const toggle = () => {
    if (suppressClick.current) { suppressClick.current = false;return; }
    if (visible) { dismiss();return; }
    manualReopen.current?.(true);
    clearTimeout(timerRef.current);
    if (mounted) setVisible(true); else setMounted(true);
  };
  const down = e => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    suppressClick.current = false;
    dragRef.current = { id:e.pointerId, x:e.clientX, y:e.clientY, left:rect.left, top:rect.top, moved:false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = e => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx=e.clientX-d.x, dy=e.clientY-d.y;
    if (!d.moved && Math.hypot(dx,dy)<5) return;
    d.moved = true;
    const x=Math.max(4,Math.min(window.innerWidth-124,d.left+dx));
    const y=Math.max(3,Math.min(window.innerHeight-32,d.top+dy));
    e.currentTarget.style.setProperty('--sc-launch-x',x+'px');
    e.currentTarget.style.setProperty('--sc-launch-y',y+'px');
  };
  const end = e => {
    const d=dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current=null;suppressClick.current=d.moved;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.moved) {
      const r=e.currentTarget.getBoundingClientRect();
      try { localStorage.setItem(FLOAT_POSITION_KEY,JSON.stringify({x:r.left,y:r.top})); } catch { /* 位置仍在本次打开中生效 */ }
    }
  };
  return h(React.Fragment, null,
    h('style', null, FLOAT_CSS),
    h('div', { className:'sc-floating-shell' },
      h('button', { ref:launcherRef,className:'sc-launcher',style:saved,type:'button',
        'aria-label':visible?'收起 SurfCore':'打开 SurfCore','aria-expanded':visible,'aria-controls':'sc-floating-panel',
        title:'SurfCore · 点击打开或收起，拖动可移动',onClick:toggle,onPointerDown:down,onPointerMove:move,onPointerUp:end,onPointerCancel:end,onLostPointerCapture:end },
        h('span', { className:'sc-launcher-orb','aria-hidden':true }), 'SURFCORE'),
      mounted ? h('div', { id:'sc-floating-panel',ref:viewportRef,className:'sc-float-viewport','data-visible':visible,
        role:'dialog','aria-label':'SurfCore',tabIndex:-1,
        onKeyDown:e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();dismiss();}} },panel) : null));
}
