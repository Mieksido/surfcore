/** A panel owns one opaque iframe and one private channel. No global draft listener. */
export function createReflexPanelSession({container,api,identity,arc,getContext,onDraft,onState,onClose,validate}){
  const schema='surfcore.reflex-ui/1',abort=new AbortController();
  let disposed=false,frame=null,channel=null,loads=0,ready=false,timer=null;
  const current = () => {
    const context = getContext();
    return !disposed && context?.active && context.packId === identity.packId
      && context.digest === identity.digest && context.bundleDigest === identity.bundleDigest
      && context.arcId === arc.id;
  };
  const destroy=()=>{if(disposed)return;disposed=true;abort.abort();clearTimeout(timer);if(channel){channel.port1.onmessage=null;channel.port1.onmessageerror=null;channel.port1.close();channel.port2.close();}if(frame){frame.onload=null;frame.remove();}frame=null;};
  const fail=message=>{if(disposed)return;destroy();onState({phase:'failed',message:message+'；可以重试或使用通用表单'});};
  const jsonValue=(v,depth=0)=>depth<8&&(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||Array.isArray(v)&&v.length<=256&&v.every(x=>jsonValue(x,depth+1))||typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length<=128&&Object.values(v).every(x=>jsonValue(x,depth+1)));
  const sendConfiguration=()=>{if(!current()||!ready)return;channel.port1.postMessage({schema,type:'configuration',arcId:arc.id,title:arc.title,definitions:structuredClone(arc.definitions),parameters:structuredClone(getContext().parameters)});};
  const message=({data})=>{
    if(!current()){destroy();return;}
    try{
      if(!jsonValue(data)||new TextEncoder().encode(JSON.stringify(data)).length>128*1024||data.schema!==schema)throw Error('面板消息格式或大小不符合约定');
      const keys=Object.keys(data).sort().join();
      if(data.type==='ready'&&keys==='schema,type'&&!ready){ready=true;clearTimeout(timer);sendConfiguration();onState({phase:'ready',message:''});return;}
      if(data.type==='close'&&keys==='schema,type'){destroy();onClose();return;}
      if(!ready||data.type!=='draft'||keys!=='parameters,schema,type')throw Error('面板发送了不允许的命令');
      const error=validate(data.parameters);if(error)throw Error(error);
      onDraft(structuredClone(data.parameters));onState({phase:'ready',message:'本条参数已写入草稿，尚未应用'});
    }catch(e){onState({phase:'invalid',message:e.message||'面板消息无效，草稿未改变'});}
  };
  async function open(){
    onState({phase:'loading',message:'正在读取配置面板…'});timer=setTimeout(()=>fail('面板读取或连接超时'),5000);
    try{
      const out=await api.panel({...identity,arcId:arc.id},abort.signal);if(!current()){destroy();return;}
      const d=out?.data,p=d?.panel;
      if(!out?.ok)throw Error(out?.error?.message||'配置面板读取失败');
      if(d.packId!==identity.packId||d.arcId!==arc.id||d.installedDigest!==identity.digest||d.bundleDigest!==identity.bundleDigest||p?.schema!==schema||p.sandbox!=='allow-scripts'||p.digest!==arc.ui.digest||p.bytes!==arc.ui.bytes||typeof p.html!=='string'||new TextEncoder().encode(p.html).length>64*1024)throw Error('面板版本或回包无法确认，请刷新模块');
      frame=document.createElement('iframe');frame.title=arc.title+' · 自定义配置';frame.className='sc-rx-panel-frame';frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='no-referrer';
      frame.onload=()=>{if(!current()){destroy();return;}if(++loads!==1){fail('面板发生重新加载，原连接已销毁');return;}
        channel=new MessageChannel();channel.port1.onmessage=message;channel.port1.onmessageerror=()=>fail('面板消息无法读取');channel.port1.start();
        frame.contentWindow.postMessage({schema,type:'connect'},'*',[channel.port2]);};
      frame.srcdoc=p.html;container.appendChild(frame);
    }catch(e){if(!disposed)fail(e.message||'配置面板加载失败');}
  }
  open();return {destroy,sendConfiguration};
}
