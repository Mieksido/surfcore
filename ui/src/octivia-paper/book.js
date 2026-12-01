const pageEntry = (id, title, content) => ({id, title, content});
const rect = (x,y,w,height) => ({left:`${x/26.4}%`,top:`${y/14.88}%`,width:`${w/26.4}%`,height:`${height/14.88}%`});
const usageNotice = '使用与教学系统尚未完善，很多细节待补充';
const legacyAvatars = ['avatar','wink','cuddle','quiet','smile','pout','cookie','yawn','cake','portrait'];
const avatars = ['a_head', ...Array.from({length:9}, (_, i)=>`a0${i+1}`)];

function downloadDeveloperCovenant() {
  const link = document.createElement('a');
  link.href = developerCovenantUrl;
  link.download = '外接模块开发者公约.md';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function PaperDialog({section,page,side,back,scrollMemory}) {
  const dialog = useRef(null), reader = useRef(null), backButton = useRef(null);
  React.useLayoutEffect(()=>{
    const el=dialog.current;
    el.showModal(); backButton.current.focus();
    return ()=>el.close();
  },[]);
  React.useLayoutEffect(()=>{
    const el=reader.current, key=section+'/'+page.id;
    el.scrollTop=scrollMemory.get(key)||0;
    return ()=>scrollMemory.set(key,el.scrollTop);
  },[section,page.id,scrollMemory]);
  return h('dialog',{className:'paperDialog',ref:dialog,'aria-labelledby':page.title?'paper-title':undefined,'aria-label':page.title?undefined:section+'右页',onCancel:e=>{e.preventDefault();back();}},
    h('img',{className:'paperSkin',src:asset(side==='R'?'sheet_r_flat.png':'sheet_l_flat.png'),alt:''}),
    h('article',{className:'paperInner'},
      page.notice && h('p',{className:'usageNotice'},page.notice),
      h('header',{className:'paperHead'},h('button',{ref:backButton,onClick:back,'aria-label':'返回书本'},'返回 ↩'),h('small',null,section+' / 管家手册'),h('h1',{id:'paper-title'},page.title)),
      h('div',{className:page.id==='role'?'paperBody dutiesBody':'paperBody',ref:reader,tabIndex:0,key:page.id,'aria-label':page.title+'正文'},page.content)));
}

const bookPads = {
  community: {label: '社区', artwork: 'community-pad.png', screenTitle: '线上创意工坊', site: 'https://surfcore.community/?section=workshop'},
  notice: {label: '公告', artwork: 'notice-pad.png', screenTitle: '线上公告', site: 'https://surfcore.community/?section=news'},
  dev: {label: '开发', artwork: 'developer-pad.png'},
  about: {label: '关于', artwork: 'about-pad.png'}
};

function BookPad({section, page, back, scrollMemory}) {
  const config = bookPads[section];
  const site = config.site;
  const reader = useRef(null);
  React.useLayoutEffect(() => {
    const el = reader.current;
    if (!el) return;
    el.scrollTop = scrollMemory.get(section) || 0;
    return () => scrollMemory.set(section, el.scrollTop);
  }, [section, scrollMemory]);
  const pad = useRef(null);
  const artwork = useRef(null);
  const travel = useRef(null);
  const returning = useRef(false);
  const [ready, setReady] = useState(false);
  const [navigation, setNavigation] = useState('loading');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!site || navigation !== 'loading') return;
    const deadline = setTimeout(() => setNavigation('unknown'), 18000);
    return () => clearTimeout(deadline);
  }, [site, navigation, attempt]);
  React.useLayoutEffect(() => {
    const dialog = pad.current;
    dialog.showModal();
    const fitArtwork = () => {
      const stage = dialog.closest('.sc-paper-host').querySelector('#stage').getBoundingClientRect();
      const dx = stage.left + stage.width * .717 - window.innerWidth / 2;
      const dy = stage.top + stage.height * .462 - window.innerHeight / 2;
      const scale = stage.width * .393 / dialog.clientWidth;
      dialog.style.setProperty('--pad-scale', dialog.clientWidth / 1040);
      dialog.style.setProperty('--book-pose', `translate(${dx}px, ${dy}px) rotate(78deg) scale(${scale})`);
    };
    fitArtwork();
    window.addEventListener('resize', fitArtwork);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      travel.current = dialog.animate([
        {transform: 'var(--book-pose)'}, {transform: 'none'}
      ], {duration: 500, easing: 'cubic-bezier(.22,.75,.18,1)', fill: 'both'});
    }
    let mounted = true;
    const decoded = artwork.current.decode?.();
    Promise.allSettled([decoded, travel.current?.finished]).then(() => {
      if (mounted) setReady(true);
    });
    return () => {
      mounted = false;
      travel.current?.cancel();
      travel.current = null;
      window.removeEventListener('resize', fitArtwork);
      dialog.close();
    };
  }, []);
  function returnToBook() {
    if (returning.current) return;
    returning.current = true;
    const dialog = pad.current;
    const from = getComputedStyle(dialog).transform;
    travel.current?.cancel();
    dialog.classList.add('returning');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Keep the modal open while its device shell lands. The live frame can
    // stop painting independently; the already decoded tablet art stays visible.
    const pose = dialog.style.getPropertyValue('--book-pose');
    const frames = reduced ? [
      {transform: from, opacity: 1},
      {transform: from, opacity: 0, offset: .48},
      {transform: pose, opacity: 0, offset: .49},
      {transform: pose, opacity: 1}
    ] : [
      {transform: from},
      {transform: pose, offset: .93},
      {transform: pose}
    ];
    const landing = dialog.querySelector('.padShell').animate(frames, {
      duration: reduced ? 760 : 960,
      easing: reduced ? 'linear' : 'cubic-bezier(.35,.15,.25,1)',
      fill: 'both'
    });
    travel.current = landing;
    landing.finished.then(back, () => {});
  }
  return h('dialog', {ref: pad, className: 'communityPad', 'aria-label': `${config.label} Pad`,
    onKeyDown: e => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) returnToBook();
    },
    onCancel: e => {e.preventDefault(); returnToBook();}},
    h('div', {className: 'padShell'},
      h('div', {className: 'padArtwork'}, h('img', {ref: artwork, 'data-art':config.artwork, src: asset(config.artwork), alt: '', draggable: false})),
      !site && h('article', {className: 'padSite padLocal'},
        h('h1', null, page.title),
        h('div', {className: 'padLocalBody', ref: reader, tabIndex: 0, 'aria-label': page.title+'正文'}, page.content)),
      site && h('iframe', {className: 'padSite', key:attempt, title: config.screenTitle, src: site, referrerPolicy:'no-referrer',
        sandbox:'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
        onLoad: () => setNavigation('loaded'), onError: () => setNavigation('unknown')}),
      site && (!ready || navigation !== 'loaded') && h('div', {className: 'padSite padSiteLoading'},
        h('span', {className: 'padLoading', role: 'status'}, navigation === 'unknown' ? '暂未确认网页是否载入。' : '加载中…'),
        navigation === 'unknown' && h('button',{onClick:()=>{setNavigation('loading');retry(n=>n+1);}},'重新加载'))),
    h('button', {className: 'padBack', onClick: returnToBook, 'aria-label': `返回${config.label}书页`, title: `返回${config.label}书页`}, '×'));
}

function OverviewCover({avatar,open}) {
  function hit(label,idx,props,children) {return h('button',{...props,'aria-label':label,onClick:()=>open(idx)},children);}
  function decal(file){return h('img',{src:asset(file),alt:'',draggable:false});}
  return h(React.Fragment,null,
    h('img',{className:'layer',src:asset('layer_overview_clean.png'),alt:''}),
    h('div',{className:'ovTitle'},h('b',null,'Octivia'),h('small',null,'（奥可缇维亚）')),
    h('span',{className:'closeHint'},'右键关闭书页'),
    hit('更换头像',0,{className:'avFrame'},decal(`av/${avatar}.png`)),
    hit('查看高清立绘',1,{className:'card'},decal('char_card.png')),
    hit('关于Octivia',2,{id:'abOct',className:'ovBtn',title:'关于Octivia','data-s':'l',style:{...rect(551,1126,300,84),'--r':'-7.5deg'}},'关于Octivia'),
    hit('关于SurfCore',3,{id:'abSurf',className:'ovBtn',title:'关于SurfCore','data-s':'r',style:{...rect(551,1246,300,84),'--r':'-7.5deg'}},'关于SurfCore'),
    hit('打开管家便签',4,{className:'nt',style:{left:'65%',top:'18%',width:'13.5%',aspectRatio:'1011/1109',rotate:'-4deg'}},decal('note_l.png')),
    hit('打开使用便签',5,{className:'nt',style:{left:'73%',top:'45%',width:'13.8%',aspectRatio:'1083/1119',rotate:'3deg'}},decal('note_r.png')),
    hit('查看三视图',6,{className:'nt turnaroundStamp'},decal('turnaround-stamp.png')));
}
function BookTabs({section,choose}) {
  return h('nav',{id:'tabs',role:'tablist','aria-label':'栏目书签'},tabLayout.map(t=>h('button',{key:t.id,role:'tab','aria-selected':section===t.id,className:'tab'+(t.v?' v':'')+(section===t.id?' on':''),'aria-current':section===t.id?'page':undefined,style:{...rect(t.cx-t.w/2,t.cy-t.h/2,t.w,t.h),'--r':t.rot+'deg','--fs':t.fs+'cqw','--fg':t.fg,'--ty':(t.ty||0)+'cqw'},onClick:()=>choose(t.id)},h('span',null,t.name))));
}
const leaves = [
  {side:'L',pageId:'leftPage',paper:rect(448,338,760,960),hit:rect(402,280,852,1076),angle:-9.25},
  {side:'R',pageId:'rightPage',paper:rect(1518,212,800,940),hit:rect(1468,149,899,1066),angle:-11}
];
function PageCovers({pages,open,phase}) {
  const [lift,setLift]=useState(null);
  return h(React.Fragment,null,leaves.map(({side,pageId,paper,hit,angle},index)=>{
    const page=pages[index];
    const lifted=lift===side?' lift':'';
    return h(React.Fragment,{key:side},
      h('div',{id:'pn'+side,className:'pn'+lifted},h('img',{'data-art':page.coverArt,src:asset(page.coverArt||'sheets.png'),alt:''})),
      h('div',{id:pageId,className:'pg '+phase+lifted,style:paper,'aria-hidden':true},
        side==='L' && page.notice && h('p',{className:'usageNotice coverNotice'},page.notice),
        !page.coverArt && h('div',{className:'pi leaf-titles'},h('span',{className:index?'leaf-entry':'usage-title'},page.title))),
      h('div',{id:'hit'+side,className:'pgHit',style:{...hit,transform:`rotate(${angle}deg)`},
        onMouseEnter:()=>setLift(side),onMouseLeave:()=>setLift(null)},
        h('button',{className:'leaf-hit','aria-label':page.title,onClick:()=>open(page.id)})));
  }),h('img',{className:'layer',style:{zIndex:5},src:asset('paperclip.png'),alt:''}));
}
function OctiviaBook({route,pageName}) {
  const lines = butlerUsageSteps({route,pageName});
  const [surface,setSurface]=useState('closed'), [section,choose]=useState('overview');
  const [sheetId,setSheetId]=useState(null),[avatar,setAvatar]=useState(()=>{try{const old=localStorage.getItem('surfcore.butler.avatar');
    const id=localStorage.getItem('octivia.paper.avatar');
    return avatars.includes(id)?id:(avatars[legacyAvatars.indexOf(old)] || 'a_head');}catch{return 'a_head';}});
  const launcher=useRef(null), origin=useRef(null), closeTimer=useRef(null), scrollMemory=useRef(new Map());
  const unconfirmedDuty=useRef(null), pendingModelSave=pendingButlerModelSave;
  const [tabMotion,setTabMotion]=useState(null);
  const bookRoot=useRef(null);
  const timer=useRef(null);
  function switchTab(id){
    if(id===section || tabMotion)return;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){choose(id);return;}
    setTabMotion({id,phase:'out-n'});
    timer.current=setTimeout(()=>{
      choose(id); setTabMotion({id,phase:'in-n'});
      timer.current=setTimeout(()=>setTabMotion(null),360);
    },270);
  }
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  function back(){
    if(surface==='sheet') {setSurface('book');return;}
    if(surface!=='book')return;
    clearTimeout(timer.current);setTabMotion(null);setSurface('leaving');
    closeTimer.current=setTimeout(()=>setSurface('closed'),window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:250);
  }
  useEffect(()=>()=>clearTimeout(closeTimer.current),[]);
  React.useLayoutEffect(()=>{
    if(surface==='closed' && closeTimer.current!==null)launcher.current?.focus();
    if(surface==='book'){
      const focused=origin.current?.isConnected?origin.current:bookRoot.current?.querySelector('#tabs [aria-current]');
      focused?.focus({preventScroll:true});
    }
  },[surface]);
  function bookKey(event) {
    if (event.defaultPrevented || (surface==='sheet' && bookPads[sheetId])) return;
    if (event.key==='Escape') {event.preventDefault();event.stopPropagation();if(!event.repeat)back();return;}
    if (surface!=='book' || event.key!=='Tab') return;
    const buttons=Array.from(bookRoot.current.querySelectorAll('button:enabled')).filter(el=>el.getClientRects().length);
    if (buttons.length && event.target===(event.shiftKey?buttons[0]:buttons.at(-1))) {
      event.preventDefault();(event.shiftKey?buttons.at(-1):buttons[0]).focus();
    }
  }
  function contextBack(event) {
    event.stopPropagation();
    if (surface==='sheet' && bookPads[sheetId]) return;
    event.preventDefault(); back();
  }
  function open(id){if(tabMotion?.phase==='out-n')return;origin.current=document.activeElement;setSheetId(id);setSurface('sheet');}
  function changeAvatar(id){setAvatar(id);try{localStorage.setItem('surfcore.butler.avatar', legacyAvatars[avatars.indexOf(id)]);localStorage.setItem('octivia.paper.avatar',id);}catch{}}
  if(surface==='closed')return h(PaperLauncher,{key:route+'/'+pageName,launcher,pageName,lines,
    openBook:()=>{choose('overview');origin.current=null;setSurface('book');}});
  const resources=pageEntry('usage-resources','获取资源',h(ModelResourceList));
  const overview=[
    pageEntry('avatar','选择头像'),pageEntry('art','高清立绘'),
    pageEntry('intro','关于 Octivia'),
    pageEntry('surfcore','关于 SurfCore', h(ButlerInfoPopup,{topic:'surfcoreIntro',inline:true})),
    pageEntry('note-a','管家的便签'),pageEntry('note-b','使用手册'),pageEntry('turnaround','三视图'),resources];
  const title=tabLayout.find(t=>t.id===section).name;
  function renderBook(pages) {
    const pageIndex=pages.findIndex(page=>page.id===sheetId);
    const activePage=pages[pageIndex];
    const overlay=section==='overview'&&surface==='sheet'?sheetId:null;
    const original=['avatar','art','note-a','note-b','turnaround'].includes(overlay);
    return h('div',{ref:bookRoot,className:'sc-paper-host',role:'dialog','aria-label':'管家手册',onContextMenu:contextBack,onKeyDown:bookKey},h('section',{'aria-hidden':surface==='sheet'&&overlay!=='avatar'||undefined,id:'stage',className:'stage '+(surface==='leaving'?'leaving':''),'aria-label':'管家书本'},
      h('img',{className:'layer',src:asset('book_empty.png'),alt:''}),
      section==='overview'?h(OverviewCover,{avatar,open:i=>open(overview[i].id)}):h(PageCovers,{key:section,pages,open,phase:tabMotion?.phase||''}),
      h(BookTabs,{section:tabMotion?.id||section,choose:switchTab}),
      (section==='overview'||section==='usage') && h('button',{type:'button',className:'tab v resourceBookmark','aria-haspopup':'dialog',
        style:rect(171,590,82,270),onClick:()=>open('usage-resources')},h('span',null,'获取资源')),
      overlay==='avatar'&&h(OriginalAvatars,{avatar,select:changeAvatar,back})),
      overlay==='art'&&h(OriginalViewer,{back}),
      overlay==='turnaround'&&h(TurnaroundViewer,{back}),
      (overlay==='note-a'||overlay==='note-b')&&h(OriginalNote,{side:overlay.slice(-1),back}),
      surface==='sheet'&&bookPads[sheetId]&&h(BookPad,{section:sheetId,page:activePage,scrollMemory:scrollMemory.current,back}),
      surface==='sheet'&&!bookPads[sheetId]&&!original&&activePage&&h(PaperDialog,{section:title,page:activePage,side:pageIndex%2?'R':'L',back,scrollMemory:scrollMemory.current}));
  }
  if(section==='overview')return renderBook(overview);
  const sectionHelp=BUTLER_SECTIONS.find(([name])=>name===title)[1];
  const guide=pageEntry(section+'-help','使用说明',h('p',null,sectionHelp));
  const feature=pageEntry(section,title,null);
  if(section==='role'){
    feature.title='一级能力监管';
    feature.coverArt='duties-right-page.png';
    feature.content=h(ButlerDuties,{unconfirmedDuty,pendingModelSave,active:true});
  }else if(section==='dev'){
    feature.title='外接模块开发';
    feature.content=h(React.Fragment,null,
      h('p',null,'如果您想成为 SurfCore 的开发者，请您本人至少通读一遍下方的《开发者须知》。开发外接模块时，您可以点击下方的「开发者公约」按钮，下载《开发者公约》的 Markdown 文件。把文件交给您的 Agent，再告诉它您想做什么模块、希望模块能做什么，它就能按照公约协助您开发。'),
      h('div',null,h('h3',{style:{display:'inline'}},'开发者须知与部分站规'),'\u00a0（如果您成为 SurfCore 的开发者，则视为您已阅读并同意以下声明。）'),
      h('p',null,'首先，感谢所有伟大的开源开发者。以下部分条款是最坏情况下的约定，作为保底。'),
      h('ol',{role:'list',style:{listStyle:'none',paddingLeft:0}},
        h('li',null,'1、SurfCore 的刚性架构共四层：内核——大适配器——小适配器——功能模块。 大适配器原则上永久冻结，所有开发者在开发过程中不得改动（实际上，大适配器是站长在开发 SurfCore 时最先设计好的部分，并在后续开发内核与外接模块的整个过程中保持冻结），但站长在特定情况下有权更改大适配器，并对此拥有最高解释权。'),
        h('li',null,'2、您以《开发者公约》为基准开发出的外接模块，在架构上基本不会出错，但本站无法绝对保证这一点，请您全程关注 agent 对您作品的改动。SurfCore 目前处于起步期，版本和功能尚不稳定，因此内核会不断改进优化，近期可能需要您随版本更新及时进行兼容适配，具体请以公告为准。'),
        h('li',null,'3、如果您只是将您的作品接入 SurfCore 供用户使用，而不允许其他开发者修改或二次分发，请注明许可证信息。若发现有人未经允许在本站挪用他人成果，本站将对违规者予以封禁，并下架相关作品。对于站外纠纷，本站只提供必要且有限度的帮助，并不承担责任。'),
        h('li',null,'4、本站为非营利平台，禁止在站内进行营利行为。如需接受打赏，请在您的社区简介中注明 B站空间地址。'),
        h('li',null,'5、站长对您在 SurfCore 上的开发成果享有最高审核权，并对作品上架创意工坊后的相关事项享有必要解释权（不会私自修改您的作品内容，请放心）。您若对此有异议，可随时下架作品，并收回 SurfCore 对您作品的使用权与传播权。'),
        h('li',null,'6、SurfCore 本体（内核与大适配器）的所有思想、架构、素材，均可免费且无限制地使用、修改和二次分发，无需授权；但绝对禁止任何形式的商用。')),
      h('p',null,'最后，再次感谢伟大的开发者们。'),
      h('button',{type:'button',onClick:downloadDeveloperCovenant},'开发者公约'));
  }else if(section==='usage'){
    guide.notice=feature.notice=usageNotice;
    feature.coverArt='usage-right-page.png';
    feature.title=pageName+'使用指南';
    feature.content=h(ButlerUsage,{pageName,lines});
    resources.notice=usageNotice;
    return renderBook([guide,feature,resources]);
  }else if(bookPads[section]?.site){
    feature.title=`打开${title} Pad`;
  }else if(section==='about'){
    feature.title='版本与更新';
    feature.content=h(ButlerAbout,{active:surface==='sheet'});
  }
  if (bookPads[section]) feature.coverArt=bookPads[section].artwork;
  return renderBook([guide,feature]);

}
