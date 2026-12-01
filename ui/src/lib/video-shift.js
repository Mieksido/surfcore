/* Warm the finite route set during idle; retain it until close. The ending clip remains
 * visible until the destination acknowledges a newly presented frame. */
export const selectVideoShiftRoute = (data, from, to, random = Math.random) => {
  const normal=data.routes.find(r=>r.from===from&&r.to===to&&(r.variant||'normal')==='normal');
  const easter=data.routes.find(r=>r.from===from&&r.to===to&&r.variant==='easter');
  return easter&&random() < (data.easterProbability ?? .15) ? easter : normal;
};
export const createVideoShift = (data) => {
  if (!data || !Array.isArray(data.routes)) return null;
  const find = (from, to, variant='normal') => data.routes.find(r => r.from === from && r.to === to && (r.variant||'normal')===variant);
  const keyFor=r=>r.from+':'+r.to+(r.variant==='easter'?':easter':'');
  const prepared = new Map();
  let warmGeneration = 0, idleId = 0, warmTimer = 0;
  const cancelWarm = () => {
    warmGeneration++; clearTimeout(warmTimer);
    if (idleId && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId);
    idleId = 0;
  };
  const release = video => {
    if (!video || !prepared.has(video)) return;
    prepared.delete(video); video.pause(); video.removeAttribute('src'); video.load();
  };
  const prepare = (video, from, to, variant='normal') => {
    const route = find(from, to, variant);
    if (!video || !route || !route.src) return false;
    if (prepared.get(video) === route && !video.error) return true;
    // Bound even callers that accidentally supply a second element for a prepared route.
    if (!prepared.has(video) && prepared.size >= data.routes.length) {
      const retired = [...prepared.keys()].find(candidate => candidate.paused);
      if (retired) release(retired);
    }
    video.muted = true; video.defaultMuted = true; video.playsInline = true;
    video.loop = false; video.defaultPlaybackRate = 1; video.playbackRate = 1;
    video.preload = 'auto'; video.src = route.src; video.load(); prepared.set(video, route);
    return true;
  };
  const warm = (videos, scene, activeKey) => {
    cancelWarm(); const generation = warmGeneration;
    // load()/decoder teardown can block the playing clip. Defer all cache work until done.
    if (activeKey) return;
    // Retain the finite five-clip set. Teardown at every handoff stalls the new background.
    const ordered = [...data.routes.filter(r=>r.from===scene),...data.routes.filter(r=>r.from!==scene)];
    const tasks = [
      ...ordered.map(r => () => {
        const video = videos[keyFor(r)];
        prepare(video,r.from,r.to,r.variant);
        if (video && keyFor(r) !== activeKey && video.currentTime > 0) video.currentTime = 0;
      }),
    ];
    const step = () => {
      if (generation !== warmGeneration || !tasks.length) return;
      const task=tasks.shift(); try { task(); } catch { /* run reports media failures if this route is selected. */ }
      if (tasks.length) schedule();
    };
    const schedule = () => {
      if (typeof requestIdleCallback === 'function') idleId=requestIdleCallback(step,{timeout:1200});
      else warmTimer=setTimeout(step,60);
    };
    // Park used clips away from the compositor handoff, after the new background is visible.
    warmTimer=setTimeout(schedule,prepared.size ? 220 : 0);
  };
  const run = (video, from, to, hooks = {}, variant='normal') => {
    const route = find(from, to, variant);
    if (!video || !route || !route.src) return null;
    cancelWarm();
    let stopped = false, ending = false, started = false, presented = false, swapped = false, entered = false, handing = false, nextReady = false, frameId = 0, finishTimer = 0, enterTimer = 0;
    let watchdog = 0, previousTime = -1, lastProgress = Date.now();
    const listeners = [];
    const on = (name, fn) => { video.addEventListener(name, fn); listeners.push([name, fn]); };
    const call = name => { if (typeof hooks[name] === 'function') hooks[name](); };
    const swap = () => { if (!swapped) { swapped = true; call('swap'); } };
    const enter = () => { if (!entered) { swap(); entered = true; call('enter'); } };
    const detach = () => {
      clearInterval(watchdog);
      clearTimeout(enterTimer);
      if (frameId && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameId);
      listeners.forEach(([name, fn]) => video.removeEventListener(name, fn));
    };
    const complete = () => {
      nextReady=true;
      if(stopped||!ending)return;
      stopped=true;clearTimeout(finishTimer);call('fade');call('done');
    };
    const handoff = () => {
      if(handing)return;handing=true;
      if(typeof hooks.handoff==='function')hooks.handoff(complete);
      else queueMicrotask(complete);
    };
    const finish = () => {
      if (stopped || ending) return;
      ending=true; enter(); detach();
      // Normally the next clip is already moving underneath. Hold only on a slow/error path.
      finishTimer=setTimeout(()=>fail('video.handoff-timeout'),12000);
      handoff();if(nextReady)complete();
    };
    const fail = code => {
      if (stopped) return;
      enter(); stopped=true; clearTimeout(finishTimer); detach(); release(video);
      if (typeof hooks.error === 'function') hooks.error({code, message:'转场视频未能完整播放', hint:'页面已切换，可返回后重试。'});
      call('done');
    };
    const tick = () => {
      if (stopped || ending || !started) return;
      const time = video.currentTime, duration = video.duration;
      if (time !== previousTime) { previousTime = time; lastProgress = Date.now(); }
      if (time >= Math.min(data.swapSeconds ?? .2, duration * .15)) swap();
      if (time >= Math.min(data.enterSeconds ?? 1, duration - .15)) enter();
      if (duration>0&&time>=duration-.12)handoff();
    };
    const frame = () => {
      if (stopped || ending) return;
      if (!presented) { presented=true; call('start'); }
      tick(); frameId = video.requestVideoFrameCallback(frame);
    };
    on('playing', () => {
      if (stopped || started) return;
      started = true; lastProgress = Date.now();
      if (video.requestVideoFrameCallback) frameId = video.requestVideoFrameCallback(frame);
      else { presented=true; call('start'); tick(); }
    });
    on('timeupdate', tick);
    on('ended', finish);
    on('error', () => fail('video.decode'));
    // Recovery only, never a replacement clock that accelerates a buffering clip.
    watchdog = setInterval(() => {
      if (Date.now() - lastProgress > (started ? 8000 : 10000)) fail(started ? 'video.stalled' : 'video.load-timeout');
    }, 1000);
    // Control reveal follows the accepted click, even if the media is still buffering.
    // Only transition reentry stays locked until done; this timer never ends the clip.
    enterTimer=setTimeout(()=>{if(!stopped&&!ending)enter();},(data.enterSeconds??1)*1000);
    try {
      prepare(video,from,to,variant);
      if (video.currentTime > 0) video.currentTime=0;
      Promise.resolve(video.play()).catch(() => fail('video.play'));
    } catch { Promise.resolve().then(() => fail('video.play')); }
    return { stop: () => { stopped=true; clearTimeout(finishTimer); detach(); video.pause(); } };
  };
  return {has:(from,to)=>!!find(from,to),select:(from,to)=>selectVideoShiftRoute(data,from,to),keyFor,run,prepare,warm,release,
    dispose: videos => { cancelWarm(); Object.values(videos).forEach(release); }};
};
