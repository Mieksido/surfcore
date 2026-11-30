/* 图片的缩放以完整适应画布为 1 倍，拖动使用画布自身的滚动边界。 */
function ButlerArtViewer({art}) {
  const [zoom, setZoom] = useState(2);
  const viewport = useRef(null);
  const drag = useRef(null);
  const center = useRef({x:0.5, y:0.5});

  React.useLayoutEffect(() => {
    const el = viewport.current;
    el.scrollLeft = center.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = center.current.y * el.scrollHeight - el.clientHeight / 2;
  }, [zoom]);
  React.useLayoutEffect(() => { viewport.current.focus({preventScroll:true}); }, []);

  const changeZoom = value => {
    const el = viewport.current;
    center.current = {x:(el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y:(el.scrollTop + el.clientHeight / 2) / el.scrollHeight};
    setZoom(value);
  };
  const start = event => {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    const el = viewport.current;
    drag.current = {id:event.pointerId, x:event.clientX, y:event.clientY, left:el.scrollLeft,
      top:el.scrollTop, frameScale:el.getBoundingClientRect().width / el.offsetWidth};
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = event => {
    const held = drag.current;
    if (held?.id !== event.pointerId) return;
    viewport.current.scrollLeft = held.left - (event.clientX - held.x) / held.frameScale;
    viewport.current.scrollTop = held.top - (event.clientY - held.y) / held.frameScale;
  };
  const end = event => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };
  return h(React.Fragment, null,
    h('div', {className:'sc-maid-art-tools'}, h('span', null,'拖动查看细节'),
      h('button', {type:'button', 'aria-label':'缩小', disabled:zoom===1, onClick:()=>changeZoom(zoom-0.5)}, '−'),
      h('output', {'aria-label':'当前倍率'}, zoom+'×'),
      h('button', {type:'button', 'aria-label':'放大', disabled:zoom===4, onClick:()=>changeZoom(zoom+0.5)}, '＋')),
    h('div', {className:'sc-maid-art-viewport', ref:viewport, role:'region', 'aria-label':'图片细节', tabIndex:0},
      h('div', {className:'sc-maid-art-sheet', onPointerDown:start, onPointerMove:move,
        onPointerUp:end, onPointerCancel:end, onLostPointerCapture:end},
        h('img', {src:BUTLER_ART[art.key+'-hd'], alt:art.label, draggable:false,
          style:{width:`min(${zoom*100}cqw, ${zoom*100*art.ratio}cqh)`}}))));
}
