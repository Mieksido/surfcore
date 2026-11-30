// The plugin factory belongs to this window. A new document starts at the default corner.
let launcherPosition = null;
const boundedFraction = (distance, span) => Math.max(0, Math.min(1, distance / Math.max(1, span)));

function PaperLauncher({launcher, openBook, pageName, lines}) {
  const [position, setPosition] = useState(launcherPosition);
  const [dragging, setDragging] = useState(false);
  const [talk, setTalk] = useState(null);
  const gesture = useRef(null), suppressClick = useRef(false), help = useRef(null);
  function down(event) {
    if (!event.isPrimary || event.button !== 0) return;
    const button = event.currentTarget, rect = button.getBoundingClientRect();
    suppressClick.current = false;
    gesture.current = {id:event.pointerId, startX:event.clientX, startY:event.clientY,
      grabX:event.clientX-rect.left, grabY:event.clientY-rect.top, moved:false};
    button.setPointerCapture(event.pointerId);
  }
  function move(event) {
    const drag = gesture.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX-drag.startX, event.clientY-drag.startY) < 6) return;
    const button = event.currentTarget, rect = button.getBoundingClientRect();
    const bounds = button.closest('.sc-paper-anchor').getBoundingClientRect();
    const headroom = help.current.offsetHeight;
    drag.moved = true;
    drag.point = {
      x:boundedFraction(event.clientX-drag.grabX-bounds.left, bounds.width-rect.width),
      y:boundedFraction(event.clientY-drag.grabY-bounds.top-headroom, bounds.height-rect.height-headroom),
      headroom
    };
    setDragging(true);
    setPosition(drag.point);
  }
  function finish(event, canceled) {
    const drag = gesture.current;
    if (!drag || drag.id !== event.pointerId) return;
    gesture.current = null;
    suppressClick.current = drag.moved || canceled;
    if (drag.moved && !canceled) launcherPosition = drag.point;
    setPosition(launcherPosition);
    setDragging(false);
  }
  function startTalk() {
    if (lines.length) setTalk({lines, index:0});
  }
  function closeTalk() {
    setTalk(null);
    launcher.current?.focus({preventScroll:true});
  }
  const style = position ? {left:`${position.x*100}%`, bottom:'auto',
    top:`calc(${position.y*100}% + ${(1-position.y)*position.headroom}px)`,
    transform:`translate(${-position.x*100}%, ${-position.y*100}%)`} : undefined;
  return h(React.Fragment, null,
    h('div', {className:'sc-paper-launch-group', style, 'data-dragging':dragging || undefined},
      h('button', {ref:launcher, type:'button', className:'sc-paper-launch', 'aria-label':'打开管家',
        onPointerDown:down, onPointerMove:move, onPointerUp:e=>finish(e,false),
        onPointerCancel:e=>finish(e,true), onLostPointerCapture:e=>finish(e,true),
        onClick:event=>{if (!event.detail || !suppressClick.current) openBook();}},
        h('img', {src:BUTLER_ART.logo, alt:'', draggable:false})),
      h('div', {ref:help, className:'sc-paper-help-slot', style:position?.x>.5?{right:0,left:'auto'}:undefined},
        h('button', {type:'button', className:'sc-paper-help', 'aria-haspopup':'dialog', onClick:startTalk}, '本页使用说明'))),
    talk && h(PageUsageDialogue, {talk, pageName, close:closeTalk,
      next:()=>talk.index+1 === talk.lines.length ? closeTalk() : setTalk({...talk,index:talk.index+1})}));
}

function PageUsageDialogue({talk, pageName, next, close}) {
  const forward = useRef(null), skip = useRef(null);
  React.useLayoutEffect(()=>{forward.current.focus({preventScroll:true});},[]);
  function key(event) {
    if (event.key === 'Escape') {event.preventDefault();event.stopPropagation();close();}
    if (event.key === 'Tab') {
      event.preventDefault();
      (event.target === forward.current ? skip : forward).current.focus();
    }
  }
  return h('div', {className:'sc-paper-usage-talk', role:'dialog', 'aria-modal':true,
    'aria-label':pageName+'使用说明', onClick:next, onKeyDown:key,
    onContextMenu:event=>{event.preventDefault();event.stopPropagation();close();}},
    h('div', {className:'sc-maid-dialogue'}, h('img', {src:BUTLER_ART.dialog, alt:'', draggable:false}),
      h('div', null, h('strong', null, '奥可缇维亚'),
        h('p', {'aria-live':'polite','aria-atomic':true}, usageSentence(talk.lines,talk.index)),
        h('div', {className:'sc-paper-talk-actions'},
          h('button', {ref:forward,type:'button'}, talk.index+1 === talk.lines.length?'结束说明':'下一句'),
          h('button', {ref:skip,type:'button',onClick:event=>{event.stopPropagation();close();}}, '关闭')))));
}
