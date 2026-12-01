// One native modal per operation. Each desktop request returns before the host HTTP timeout.
const pending = {status:202,body:{ok:true,data:{waiting:true}}};
function issue(status,code,message) {
  return {status,body:{ok:false,error:{code:'desktop.window.'+code,message,hint:'返回原页面核对后重试。',retryable:true}}};
}
export function createWindowReceipt(open) {
  let job;
  const expired=()=>issue(410,'expired','这个窗口的回执已过期。');
  function start(id) {
    if (job?.id===id) return job.receipt ?? pending;
    if (job && !job.receipt) return issue(409,'busy','已有系统窗口正在等待选择。');
    const current={id,controller:new AbortController()};
    job=current;
    const deadline=setTimeout(()=>current.controller.abort(),30*60*1000);
    deadline.unref();
    Promise.resolve().then(()=>open(current.controller.signal)).then(receipt=>{
      current.receipt=receipt;
    },()=>{current.receipt=issue(503,'failed','系统窗口中断，请核对实际结果。');}).finally(()=>clearTimeout(deadline));
    return pending;
  }
  return {
    handle(id,method,body) {
      if (!/^[a-f0-9]{32}$/.test(id ?? '')) return issue(422,'ticket','窗口编号无效。');
      if (method==='GET') return job?.id===id ? job.receipt ?? pending : expired();
      if (body?.constructor!==Object) return issue(422,'input','请在本机系统窗口填写资料。');
      if (!Object.keys(body).length) return start(id);
      if (Object.keys(body).length!==1 || body.cancel!==true) return issue(422,'input','请在本机系统窗口填写资料。');
      if (job?.id!==id) return expired();
      if (!job.receipt) job.controller.abort();
      return job.receipt ?? pending;
    },
    close(){job?.controller.abort();job=undefined;},
  };
}
