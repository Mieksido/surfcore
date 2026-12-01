const NOTES={
a:{img:asset('sheet_l_flat.png'),ar:'764/988',html:`<div class='nx'><div class='nph'><img src='${asset("av/m1.png")}' alt=''></div><div class='ndiv'>✦</div><p>大小姐能够自由探索网络空间令人高兴，但她难免会做出一些出格的事情。主人可以将底线与法则交给我，我会在她即将犯错时好好地控制她。当然，她绝大多数的自主行为我都不会干涉。</p><div class='nbot'><svg class='nstar' viewBox='0 0 24 24'><path d='M12 2.5l2.4 6.9 7.1 .2-5.7 4.4 2 6.9L12 16.7l-5.8 4.2 2-6.9L2.5 9.6l7.1-.2z'/></svg><span class='nsig'>Octivia</span></div></div>`},
b:{img:asset('sheet_r_flat.png'),ar:'734/994',html:`<div class='nx'><div class='nph'><img src='${asset("av/m3.png")}' alt=''></div><div class='ndiv'>✦</div><p>在各个页面，需要提醒时我会陪着你。想知道眼前的按钮怎么用，随时进入上方的「使用」标签来找我。</p><div class='nbot'><svg class='nstar' viewBox='0 0 24 24'><path d='M12 2.5l2.4 6.9 7.1 .2-5.7 4.4 2 6.9L12 16.7l-5.8 4.2 2-6.9L2.5 9.6l7.1-.2z'/></svg><span class='nsig'>Octivia</span></div></div>`}};

const viewerMarkup = "<div id='vView'>\n<img id='vImg' alt='Octivia 高清立绘' draggable='false'>\n<div id='vInfo'><b>Octivia（奥可缇维亚）</b>高清立绘</div>\n<div class='vBar'><button id='vIn' title='放大'>＋</button><button id='vOut' title='缩小'>－</button><button id='vReset' title='复位'>复位</button><button id='vClose' title='关闭'>✕</button></div>\n<div id='vHint'>滚轮缩放 · 拖动查看细节 · 双击放大 · Esc 关闭</div>\n<div id='vZoom'>100%</div>\n</div>";
function OriginalViewer({back}) {
  const root=useRef(null);
  React.useLayoutEffect(()=>{
    const $=selector=>root.current.querySelector(selector);
const V={s:1,x:0,y:0,min:1,max:6,iw:1872,ih:2048};
function vClamp(){const vw=$('#vView').clientWidth,vh=$('#vView').clientHeight,w=V.iw*V.s,h=V.ih*V.s;V.x=w<=vw?(vw-w)/2:Math.min(0,Math.max(vw-w,V.x));V.y=h<=vh?(vh-h)/2:Math.min(0,Math.max(vh-h,V.y))}
function vApply(){vClamp();const im=$('#vImg');im.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.s})`;$('#vZoom').textContent=Math.round(V.s/V.base*100)+'%'}
function vFit(){const vw=$('#vView').clientWidth,vh=$('#vView').clientHeight;const im=$('#vImg');V.iw=im.naturalWidth||1872;V.ih=im.naturalHeight||2048;V.base=Math.min(vw/V.iw,vh/V.ih);V.s=V.base;V.min=V.base;V.max=V.base*6;V.x=0;V.y=0;im.style.width=V.iw+'px';im.style.height=V.ih+'px';vApply()}
function vZoomAt(f,cx,cy){const ns=Math.min(V.max,Math.max(V.min,V.s*f));const k=ns/V.s;V.x=cx-(cx-V.x)*k;V.y=cy-(cy-V.y)*k;V.s=ns;vApply()}
const vv=$('#vView');let drag=null;
vv.addEventListener('wheel',e=>{e.preventDefault();const r=vv.getBoundingClientRect();vZoomAt(e.deltaY<0?1.15:1/1.15,e.clientX-r.left,e.clientY-r.top)},{passive:false});
vv.addEventListener('pointerdown',e=>{if(e.button!==0 || e.target.closest('.vBar'))return;drag={x:e.clientX,y:e.clientY,ox:V.x,oy:V.y};vv.setPointerCapture(e.pointerId);vv.classList.add('drag')});
vv.addEventListener('pointermove',e=>{if(!drag)return;V.x=drag.ox+e.clientX-drag.x;V.y=drag.oy+e.clientY-drag.y;vApply()});
const end=e=>{drag=null;vv.classList.remove('drag')};vv.addEventListener('pointerup',end);vv.addEventListener('pointercancel',end);
vv.addEventListener('dblclick',e=>{if(e.target.closest('.vBar'))return;const r=vv.getBoundingClientRect();if(V.s>V.min*1.5){V.s=V.min;V.x=0;V.y=0;vApply()}else vZoomAt(2.5,e.clientX-r.left,e.clientY-r.top)});
$('#vIn').onclick=()=>vZoomAt(1.4,vv.clientWidth/2,vv.clientHeight/2);
$('#vOut').onclick=()=>vZoomAt(1/1.4,vv.clientWidth/2,vv.clientHeight/2);
$('#vReset').onclick=()=>vFit();

    // Pointer listeners are attached only to this mounted viewer.
    const fit=()=>{if ($('#vView').clientWidth && $('#vView').clientHeight) vFit();};
    const keys=e=>{if(e.key==='+'||e.key==='=') $('#vIn').click();if(e.key==='-') $('#vOut').click();if(e.key==='0') fit();};
    const hintTimer=setTimeout(()=>$('#vHint').classList.add('fade'),3500);
    $('#vClose').onclick=back;
    $('#vClose').focus();
    $('#vImg').addEventListener('load',fit);
    $('#vImg').src=asset('octopus_hd.png');
    window.addEventListener('resize',fit);
    window.addEventListener('keydown',keys);
    fit();
    return ()=>{clearTimeout(hintTimer);window.removeEventListener('resize',fit);window.removeEventListener('keydown',keys);};
  },[]);
  return h('div',{id:'viewer',className:'show',role:'dialog','aria-modal':true,'aria-label':'高清立绘',ref:root,
    onPointerDown:e=>{if(e.button===0 && e.target===e.currentTarget)back();},dangerouslySetInnerHTML:viewerContent});
}
const viewerContent={__html:viewerMarkup};
// Coordinates share the original 1872 × 1248 turnaround canvas.
// Each line has a speaker (octivia, user or narrator) and text.
const turnaroundSpots = [
  {label:'耳朵', anchor:[454,174], bend:'495,230 570,236', button:[678,343], lines:[
    {speaker:'user', text:'“为什么你的耳朵是鱼鳍状的呀？”'},
    {speaker:'octivia', text:'“不可以只靠我的尾巴就定义我的全部哦，主人。”'},
    {speaker:'narrator', text:'她骄傲地抖了抖亮闪闪的耳朵，又摆了摆尾巴尖儿，像是在和我炫耀。'},
    {speaker:'octivia', text:'“不被定义的才是美丽，不是嘛？”'},
    {speaker:'narrator', text:'她说完，转身投入工作中。'},
  ]},
  {label:'尾巴', anchor:[1539,527], bend:'1510,600 1425,615', button:[1281,829], lines:[
    {speaker:'user', text:'“这是……”'},
    {speaker:'octivia', text:'“呵呵，是我的第二个肚脐眼。”'},
    {speaker:'user', text:'”可是肚脐眼为什么会在后面？“'},
    {speaker:'octivia', text:'“是肚脐眼哦。”'},
    {speaker:'narrator', text:'她微笑着重复道。'},
    {speaker:'user', text:'“好……好吧。”'},
    {speaker:'narrator', text:'——实际上是奥可缇维亚退化了的口腔残留，因为牙齿早已掉光了，只保留了口腔肌肉，所以结构上确实很像肚脐眼，她说的没错。'},
  ]},
];
function TurnaroundViewer({back}) {
  const [active, setActive] = useState(null);
  const [lineIndex, setLineIndex] = useState(0);
  const line = active?.lines[lineIndex];
  const showPortrait = !line || line.speaker === 'octivia';
  const nextLine = useRef(null);
  const trigger = useRef(null);
  const viewer = useRef(null);
  const skipTalk = useRef(null);
  React.useLayoutEffect(()=>{
    if(active) nextLine.current?.focus();
    else trigger.current?.focus();
  },[active]);
  function dismiss(event) {
    event.preventDefault();
    event.stopPropagation();
    setActive(null);
  }
  function advance(event) {
    if (lineIndex + 1 >= active.lines.length) dismiss(event);
    else setLineIndex(lineIndex + 1);
  }
  function onKey(event) {
    if(active && event.key==='Escape') {dismiss(event);return;}
    if(event.key!=='Tab') return;
    const controls=active?[nextLine.current,skipTalk.current]:Array.from(viewer.current.querySelectorAll('button'));
    const first=controls[0], last=controls[controls.length-1];
    if(event.target===(event.shiftKey?first:last)) {
      event.preventDefault();
      (event.shiftKey?last:first).focus();
    }
  }
  return h('div', {id:'viewer', ref:viewer, className:'show', role:'dialog', 'aria-modal':true, 'aria-label':'三视图',
    onKeyDown:onKey, onContextMenu:active?dismiss:undefined, onClick:active?advance:undefined,
    onPointerDown:event=>{if(!active && event.button===0 && event.target===event.currentTarget) back();}},
    h('div', {id:'vView', className:'turnaroundView'},
      h('div', {id:'vInfo'}, h('b', null, 'Octivia（奥可缇维亚）'), '三视图'),
      h('div', {className:'vBar'}, h('button', {autoFocus:true, disabled:!!active, onClick:back, 'aria-label':'关闭三视图'}, '✕')),
      h('div', {className:'turnaroundSpace'}, h('div', {className:'turnaroundCanvas'},
        h('img', {src:asset('octivia-turnaround.png'), alt:'Octivia 的正面、侧面和背面', draggable:false}),
        h('svg', {viewBox:'0 0 1872 1248', 'aria-hidden':true}, turnaroundSpots.map(spot=>
          h('g', {key:spot.label}, h('polyline', {points:[spot.anchor,spot.bend,spot.button].join(' ')}),
            h('circle', {cx:spot.anchor[0], cy:spot.anchor[1], r:10})))),
        turnaroundSpots.map(spot=>h('button', {key:spot.label, type:'button', className:'turnaroundSpot',
          style:{left:spot.button[0]/1872*100+'%', top:spot.button[1]/1248*100+'%'}, disabled:!!active,
          'aria-label':spot.label+'会话', 'aria-haspopup':'dialog',
          onClick:event=>{trigger.current=event.currentTarget;setLineIndex(0);setActive(spot);}})))),
      active && h('div', {role:'dialog', 'aria-modal':true, 'aria-label':active.label+'对话框', className:'turnaroundTalkLayer'},
        h('div', {className:'sc-maid-dialogue'+(showPortrait?'':' textOnly')},
          showPortrait && h('img', {src:BUTLER_ART.dialog, alt:''}),
          h('div', {'aria-live':'polite', 'aria-atomic':true},
            showPortrait && h('strong',null,'奥可缇维亚'), line && h('p',null,line.text)),
          h('button', {ref:nextLine, type:'button', className:'turnaroundAdvance',
            'aria-label':lineIndex + 1 < active.lines.length?'下一句':'结束会话'}),
          h('button',{ref:skipTalk,type:'button',className:'turnaroundSkip',onClick:dismiss},'跳过>>')))));
}
function OriginalNote({side,back}) {
  const note=NOTES[side];
  return h('div',{id:'ntOv',className:'show',role:'dialog','aria-modal':true,'aria-label':'管家便签',onPointerDown:e=>{if(e.button===0 && e.target===e.currentTarget)back();}},
    h('div',{id:'ntBig',style:{'--ar':note.ar}},h('img',{id:'ntImg',src:note.img,alt:''}),
      h('div',{id:'ntTx',className:'tx',dangerouslySetInnerHTML:{__html:note.html}}),
      h('button',{id:'ntX',autoFocus:true,onClick:back,title:'关闭'},'✕')));
}
function OriginalAvatars({avatar,select,back}) {
  const root=useRef(null);
  useEffect(()=>{
    root.current.querySelector('.sel')?.focus();
    const outside=e=>{if (!root.current.contains(e.target)){e.preventDefault();e.stopPropagation();back();}};
    document.addEventListener('click',outside,true);
    return ()=>document.removeEventListener('click',outside,true);
  },[]);
  return h('div',{id:'avPick',className:'avPick show',role:'dialog','aria-label':'选一个头像吧',ref:root},h('h4',null,'选一个头像吧'),avatars.map((id,i)=>h('button',{key:id,className:avatar===id?'sel':'','aria-label':'头像 '+(i+1),'aria-pressed':avatar===id,onClick:()=>{select(id);back();}},h('img',{src:asset('av/'+id+'.png'),alt:''}))));
}
