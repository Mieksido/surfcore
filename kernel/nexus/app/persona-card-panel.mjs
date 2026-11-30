// Only the desktop can choose the file, read the text and edit the current card.
const panel = document.getElementById('persona-card');
const browse = panel.querySelector('#card-browse');
const edit = panel.querySelector('#card-edit');
const cancel = panel.querySelector('#card-cancel');
const state = panel.querySelector('output');
const statusPath = '/surfcore-api/kernel/persona-card';
const pickerPath = '/surfcore-api/kernel/inject-persona-card';
let read, job, needsRefresh = true;

async function call(path, body, signal) {
  const response = await fetch(path, {method:body ? 'POST' : 'GET',cache:'no-store',redirect:'error',
    headers:body ? {'Content-Type':'application/json'} : undefined,body:body && JSON.stringify(body),
    signal:AbortSignal.any([signal,AbortSignal.timeout(9000)])});
  const reply = await response.json();
  if (!response.ok || reply.ok !== true) {
    throw Error([reply.error?.message,reply.error?.hint,reply.error?.code].filter(Boolean).join(' ') || '请刷新核对宿主状态。');
  }
  return reply.data;
}
async function refresh(note = '') {
  read?.abort();
  if (job || document.hidden) return;
  const controller = read = new AbortController();
  browse.disabled = edit.disabled = true;
  try {
    const data = await call(statusPath,undefined,controller.signal);
    if (controller.signal.aborted) return;
    if (typeof data?.bound !== 'boolean' || typeof data.present !== 'boolean') throw Error('回执不完整，请重试。');
    const detail = data.present ? '当前人格卡 · '+data.identity : '尚未注入人格卡。支持 UTF-8 的 Markdown 或 TXT 文件。';
    state.textContent = [note,detail].filter(Boolean).join(' ');
    browse.disabled = false;
    browse.textContent = data.present ? '选文件替换当前卡' : '选择文件并注入';
    edit.hidden = !data.present;
    edit.disabled = !data.present;
    needsRefresh = false;
  } catch (error) {
    if (controller.signal.aborted) return;
    edit.hidden = true;
    needsRefresh = true;
    state.textContent = [note,'人格卡状态未知。',error.message].filter(Boolean).join(' ');
    browse.textContent = '重新读取人格卡状态';
    browse.disabled = false;
  }
}
function closeTicket(route) {
  void fetch(route,{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},body:'{"cancel":true}'}).catch(()=>{});
}
// No status traffic while hidden. A visible page, a cancellation or pagehide wakes the wait.
function waitForPoll(signal) {
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort',done);
      document.removeEventListener('visibilitychange',done);
      cancel.removeEventListener('click',done);
      resolve();
    };
    const timer = document.hidden ? undefined : setTimeout(done,700);
    signal.addEventListener('abort',done,{once:true});
    document.addEventListener('visibilitychange',done,{once:true});
    cancel.addEventListener('click',done,{once:true});
  });
}
cancel.onclick = () => {
  if (!job) return;
  job.cancelRequested = true;
  cancel.disabled = true;
  state.textContent = '正在取消，等待本机窗口确认结果…';
};
async function openCard(editing) {
  if (job || (editing ? edit.disabled : browse.disabled)) return;
  if (needsRefresh) return refresh();
  read?.abort();
  const controller = new AbortController(), {signal} = controller;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
  const route = (editing ? '/surfcore-api/kernel/edit-persona-card' : pickerPath)+'?window='+id;
  const operation = job = {controller,route,cancelRequested:false};
  browse.disabled = edit.disabled = true;
  const trigger = editing ? edit : browse;
  trigger.textContent = '正在打开…';
  cancel.textContent = editing ? '取消编辑' : '取消选择';
  cancel.hidden = false;
  cancel.disabled = false;
  state.textContent = editing ? '正在打开编辑器…' : '正在打开文件选择框…';
  let note = '', sentCancel = false;
  try {
    let data = await call(route,{},signal);
    if (data?.waiting && !operation.cancelRequested) {
      trigger.textContent = editing ? '正在编辑…' : '等待选择…';
      state.textContent = editing ? '编辑当前卡后点击「保存修改」。' : '在文件选择框中打开文件即可注入。';
    }
    while (data?.waiting && !signal.aborted) {
      if (operation.cancelRequested && !sentCancel) {
        sentCancel = true;
        data = await call(route,{cancel:true},signal);
      } else {
        await waitForPoll(signal);
        if (signal.aborted || document.hidden || (operation.cancelRequested && !sentCancel)) continue;
        data = await call(route,undefined,signal);
      }
    }
    if (signal.aborted) return;
    if (data?.result === 'saved' && typeof data.identity === 'string') {
      note = editing ? '修改已保存。' : '已注入。';
      if (data.refreshFailed) note += '当前会话更新失败，请重启内核以使用新设定。';
    } else if (data?.result === 'cancelled') note = editing ? '已取消编辑。' : '已取消选择。';
    else note = '注入结果未知，请核对状态。';
  } catch (error) {
    if (!signal.aborted) { note = '选卡未取得最终回执。'+error.message; closeTicket(route); }
  } finally {
    job = null;
    cancel.hidden = true;
  }
  edit.textContent = '编辑当前卡';
  await refresh(note);
}
browse.onclick = () => openCard(false);
edit.onclick = () => openCard(true);
window.addEventListener('pagehide',() => {
  read?.abort();
  if (job) { job.controller.abort(); closeTicket(job.route); }
});
window.addEventListener('pageshow',() => void refresh());
document.addEventListener('visibilitychange',() => { if (document.hidden) read?.abort(); else void refresh(); });
document.getElementById('refresh').addEventListener('click',() => refresh());
void refresh();
