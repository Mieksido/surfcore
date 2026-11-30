/* Start the adjacent clip under the moving foreground; never seek the visible loop. */
function BackgroundVideos({scene, playing, warming, onPresented}) {
  const controller=useMemo(()=>createBackgroundVideoController(BG_VIDEOS),[]);
  const policy=useMemo(()=>createAmbientActionPolicy(),[]);
  const refs=useRef({}),active=useRef(null),restart=useRef(false),primed=useRef(new WeakSet()),reservation=useRef(null);
  const presentedHook=useRef(onPresented),cancelWarm=useRef(()=>{});presentedHook.current=onPresented;
  const [displayed,setDisplayed]=useState({key:scene,scene});
  const [ready,setReady]=useState({});
  const [error,setError]=useState(null);
  const [retry,setRetry]=useState(0);
  const [hidden,setHidden]=useState(()=>document.hidden);
  const [still,setStill]=useState(()=>!!BG_LIVE_STILL?.matches);
  useEffect(()=>{
    const visibility=()=>setHidden(document.hidden),motion=()=>setStill(!!BG_LIVE_STILL?.matches);
    document.addEventListener('visibilitychange',visibility);BG_LIVE_STILL?.addEventListener('change',motion);
    return()=>{document.removeEventListener('visibilitychange',visibility);BG_LIVE_STILL?.removeEventListener('change',motion);cancelWarm.current();controller.dispose(refs.current);};
  },[]);
  useEffect(()=>{
    let alive=true,halted=false,current=null,next=null;
    const videos=refs.current,jobs=new Set();Object.values(videos).forEach(controller.pause);
    if(still){controller.dispose(videos);primed.current=new WeakSet();active.current=null;setReady({});setDisplayed({key:scene,scene});presentedHook.current?.();return undefined;}
    if(hidden)return undefined;
    if(!videos[scene])return undefined;
    if(!playing){restart.current=true;reservation.current=null;return undefined;}
    const show=job=>{
      if(!alive||halted)return;
      if(reservation.current?.video!==job.video)reservation.current=null;
      active.current={key:job.key,scene:job.scene,page:scene};
      setReady(s=>({...s,[job.key]:true}));setDisplayed({key:job.key,scene:job.scene});presentedHook.current?.();
    };
    const report=(job,code)=>{
      if(!alive||halted)return;
      halted=true;jobs.forEach(j=>j.stop());
      active.current={key:job.key,scene:job.scene,page:scene};
      setError({scene,code,message:'背景视频未能播放，已保留静态画面。点击重试。'});
      setReady(s=>({...s,[job.key]:false}));setDisplayed({key:job.key,scene:job.scene});presentedHook.current?.();
    };
    const promote=()=>{
      if(!next||!current?.ended||!alive||halted)return;
      if(next.failed){report(next,next.failed);return;}
      if(!next.ready)return;
      const old=current;current=next;next=null;delete current.video.dataset.preroll;
      old.stop();jobs.delete(old);show(current);
    };
    const queue=()=>{
      if(next||!current||halted)return;
      cancelWarm.current();
      let destination=scene;
      if(reservation.current?.video===current.video)destination=reservation.current.destination;
      else if(current.scene==='home'){
        // Reserve this cycle's draw once; only its completed boundary makes it visible.
        const action=policy.completedIdle();
        if(action&&videos[action]?.readyState>=2&&!videos[action].error)destination=action;
      }
      reservation.current={video:current.video,destination};
      const key=destination===current.scene?(current.key==='loop-buffer'?destination:'loop-buffer'):destination;
      next=start(key,destination,true,true);promote();
    };
    const start=(key,mediaScene,future,reset)=>{
      const video=videos[key],job={key,scene:mediaScene,video,ready:false,ended:false,failed:null,stop:()=>{}};
      let frame=0,raf=0,watchdog=0,started=false,stopped=false;
      const fail=code=>{if(stopped||!alive)return;job.failed=code;if(job===current)report(job,code);else promote();};
      const tick=()=>{
        if(stopped||!alive||halted)return;
        if(video.readyState>=2&&!video.seeking){
          if(!job.ready){job.ready=true;clearTimeout(watchdog);primed.current.add(video);if(job===current)show(job);else promote();}
          if(job===current&&video.duration>0&&video.currentTime>=video.duration-.12)queue();
        }
        if(video.requestVideoFrameCallback)frame=video.requestVideoFrameCallback(tick);else raf=requestAnimationFrame(tick);
      };
      const play=()=>{
        if(started||stopped||!alive||video.seeking||video.readyState<2)return;
        started=true;
        if(video.requestVideoFrameCallback)frame=video.requestVideoFrameCallback(tick);else raf=requestAnimationFrame(tick);
        controller.play(video,mediaScene,true).catch(e=>{if(e?.name!=='AbortError')fail('background.play');});
      };
      const ended=()=>{if(stopped||!alive)return;job.ended=true;if(job===current){queue();promote();}};
      const failed=()=>fail('background.decode');
      job.stop=()=>{
        stopped=true;clearTimeout(watchdog);if(frame&&video.cancelVideoFrameCallback)video.cancelVideoFrameCallback(frame);cancelAnimationFrame(raf);
        video.removeEventListener('loadeddata',play);video.removeEventListener('seeked',play);video.removeEventListener('ended',ended);video.removeEventListener('error',failed);
        controller.pause(video);delete video.dataset.preroll;
      };
      jobs.add(job);video.dataset.mediaScene=mediaScene;if(future)video.dataset.preroll='true';
      video.addEventListener('loadeddata',play);video.addEventListener('seeked',play);video.addEventListener('ended',ended);video.addEventListener('error',failed);
      try{
        controller.prepare(video,mediaScene);if(reset&&video.currentTime>0)video.currentTime=0;
        watchdog=setTimeout(()=>fail('background.timeout'),12000);play();
      }catch{job.failed='background.prepare';queueMicrotask(()=>{if(job===current)report(job,job.failed);else promote();});}
      return job;
    };
    setError(null);
    const resume=!restart.current&&active.current?.page===scene;
    const parked=Object.entries(videos).find(([,v])=>v.dataset.mediaScene===scene&&v.readyState>=2&&!v.seeking&&v.currentTime===0&&!v.error)?.[0];
    current=start(resume?active.current.key:(parked||scene),resume?active.current.scene:scene,false,!resume||retry>0);
    restart.current=false;
    return()=>{alive=false;jobs.forEach(job=>job.stop());};
  },[scene,playing,still,hidden,retry]);
  // The single spare is repurposed early in the current scene, never at its visible seam.
  useEffect(()=>{
    if(!warming||!playing||still||hidden||!ready[displayed.key])return undefined;
    let alive=true,timer=0,idle=0,primeVideo=null,primeFrame=0,primeTimeout=0;
    const spareKey=displayed.key==='loop-buffer'?scene:'loop-buffer';
    const others=BG_VIDEOS.scenes.filter(s=>s.scene!==displayed.key&&s.scene!==spareKey).map(s=>({key:s.scene,scene:s.scene}));
    const pending=[...others.filter(s=>refs.current[s.key]?.currentTime>0),{key:spareKey,scene},...others.filter(s=>!(refs.current[s.key]?.currentTime>0))];
    const warm=()=>{
      if(!alive||!pending.length)return;
      const item=pending.shift(),video=refs.current[item.key];
      const next=()=>{if(alive&&pending.length)timer=setTimeout(schedule,250);};
      if(video.dataset.preroll||item.key===active.current?.key){next();return;}
      try{
        const changed=video.dataset.mediaScene!==item.scene;
        video.dataset.mediaScene=item.scene;controller.prepare(video,item.scene);if(video.currentTime>0)video.currentTime=0;
        if(!changed&&primed.current.has(video)||!video.requestVideoFrameCallback){next();return;}
        primeVideo=video;video.dataset.prewarming='true';
        const finish=success=>{
          if(primeVideo!==video)return;
          clearTimeout(primeTimeout);if(primeFrame)video.cancelVideoFrameCallback(primeFrame);
          primeVideo=null;primeFrame=0;video.pause();delete video.dataset.prewarming;if(video.currentTime>0)video.currentTime=0;
          if(success)primed.current.add(video);next();
        };
        primeFrame=video.requestVideoFrameCallback(()=>finish(true));primeTimeout=setTimeout(()=>finish(false),1800);
        Promise.resolve(video.play()).catch(()=>finish(false));
      }catch{next();}
    };
    const schedule=()=>{if(typeof requestIdleCallback==='function')idle=requestIdleCallback(warm,{timeout:1600});else timer=setTimeout(warm,80);};
    timer=setTimeout(schedule,220);
    const cancel=()=>{alive=false;clearTimeout(timer);clearTimeout(primeTimeout);if(primeVideo){if(primeFrame)primeVideo.cancelVideoFrameCallback(primeFrame);primeVideo.pause();delete primeVideo.dataset.prewarming;primeVideo=null;}if(idle&&typeof cancelIdleCallback==='function')cancelIdleCallback(idle);};
    cancelWarm.current=cancel;return cancel;
  },[displayed.key,displayed.scene,ready[displayed.key],playing,warming,still,hidden,retry,scene]);
  const items=[...BG_VIDEOS.scenes,{scene:'loop-buffer',poster:BG_VIDEOS.scenes.find(s=>s.scene===scene)?.poster}];
  return h(React.Fragment,null,
    h('div',{className:'sc-bg sc-video-background','aria-hidden':true},items.map(item=>h('div',{
      key:item.scene,className:'sc-video-scene'+(item.scene===displayed.key?' active':''),'data-background-scene':item.scene===displayed.key?displayed.scene:item.scene,
      style:{backgroundImage:'url('+item.poster+')'},
    },h('video',{
      ref:el=>{if(el)refs.current[item.scene]=el;},'data-background':item.scene,
      className:'sc-background-video'+(ready[item.scene]&&!still?' ready':''),
      muted:true,playsInline:true,preload:'auto',disablePictureInPicture:true,tabIndex:-1,
    })))),
    error?.scene===scene?h('div',{className:'sc-shift-error',role:'status','data-code':error.code},error.message,
      h('button',{className:'sc-btn ghost',onClick:()=>{const key=active.current?.key||scene;controller.release(refs.current[key]);setRetry(n=>n+1);}},'重试背景')):null);
}
