/* Five playlist clips plus one reusable loop buffer. Adjacent clips may briefly overlap. */
export const createBackgroundVideoController = data => {
  if (!data || !Array.isArray(data.scenes)) return null;
  const byScene = new Map(data.scenes.map(item => [item.scene, item]));
  const prepared = new Map();
  const maxPrepared=data.scenes.length+1;
  const release = video => {
    if (!video || !prepared.has(video)) return;
    prepared.delete(video);
    video.pause();
    video.removeAttribute('src');
    video.load();
  };
  const prepare = (video, scene) => {
    const item = byScene.get(scene);
    if (!video || !item || !item.src) return false;
    if (prepared.get(video) === item && !video.error) return true;
    if (!prepared.has(video) && prepared.size >= maxPrepared) {
      const retired = [...prepared.keys()].find(candidate => candidate !== video && candidate.paused);
      if (retired) release(retired);
    }
    video.muted = true;
    video.defaultMuted = true;
    video.loop = false;
    video.playsInline = true;
    video.defaultPlaybackRate = 1;
    video.playbackRate = 1;
    video.preload = 'auto';
    video.src = item.src;
    video.load();
    prepared.set(video, item);
    return true;
  };
  const pause = video => { if (video && prepared.has(video)) video.pause(); };
  const play = (video, scene, overlap=false) => {
    if (!prepare(video, scene)) return Promise.reject(new Error('background source unavailable'));
    if(!overlap)for (const candidate of prepared.keys()) if (candidate !== video) candidate.pause();
    video.muted = true;
    video.loop = false;
    video.playsInline = true;
    video.playbackRate = 1;
    if (video.ended || (video.duration > 0 && video.currentTime >= video.duration)) video.currentTime = 0;
    return Promise.resolve(video.play());
  };
  return {
    has: scene => byScene.has(scene), prepare, pause, play, release,
    dispose: videos => Object.values(videos).forEach(release),
  };
};
