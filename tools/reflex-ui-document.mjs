/** 宿主只封装配置界面文档，不在服务端执行开发者的 HTML/JS。 */
import { createHash } from 'node:crypto';

const schema='surfcore.reflex-ui/1';
const limit=32*1024;
export function inspectReflexPanel(ui){
  return !!ui&&typeof ui==='object'&&!Array.isArray(ui)
    &&Object.keys(ui).sort().join(',')==='html,schema'&&ui.schema===schema
    &&typeof ui.html==='string'&&ui.html.trim().length>0&&!ui.html.includes('\0')
    &&Buffer.byteLength(ui.html)<=limit;
}
export function reflexPanelSummary(ui){
  return {schema,digest:createHash('sha256').update(ui.html).digest('hex'),bytes:Buffer.byteLength(ui.html)};
}

// 每个打开的 iframe 独占 MessageChannel。只给当前反射弧草稿，不给凭据或业务接口。
const bridge=String.raw`
(()=>{
  let port=null,latest=null,connected=false;const listeners=new Set();
  const send=(type,value)=>{if(port)port.postMessage({schema:'surfcore.reflex-ui/1',type,...value});};
  Object.defineProperty(window,'surfcoreReflex',{value:Object.freeze({
    onConfiguration(fn){if(typeof fn!=='function')throw Error('listener');listeners.add(fn);
      if(latest)fn(structuredClone(latest));return ()=>listeners.delete(fn);},
    setParameters(parameters){
      if(!parameters||typeof parameters!=='object'||Array.isArray(parameters))throw Error('parameters');
      const json=JSON.stringify(parameters);if(json.length>131072)throw Error('parameters too large');
      send('draft',{parameters:JSON.parse(json)});
    },
    close(){send('close',{});}
  })});
  const connect=e=>{
    if(connected||e.source!==parent||e.data?.schema!=='surfcore.reflex-ui/1'||e.data?.type!=='connect'||e.ports.length!==1)return;
    connected=true;port=e.ports[0];removeEventListener('message',connect);
    port.onmessage=({data})=>{
      if(data?.schema!=='surfcore.reflex-ui/1'||data.type!=='configuration')return;
      latest=data;
      for(const fn of listeners)try{fn(structuredClone(data));}catch{}
    };port.start();send('ready',{});
  };
  addEventListener('message',connect);
  addEventListener('pagehide',()=>{port?.close();port=null;listeners.clear();},{once:true});
})();`;

export function buildReflexPanelDocument(ui){
  if(!inspectReflexPanel(ui))throw Error('invalid reflex UI');
  const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const html='<!doctype html><html><head><meta charset="utf-8">'
    +'<meta http-equiv="Content-Security-Policy" content="'+policy+'">'
    +'<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1">'
    +'<style>:root{color-scheme:dark}body{margin:12px;background:#101d2b;color:#c8e5ff;font:14px system-ui}input,select,textarea,button{font:inherit;max-width:100%;box-sizing:border-box}</style>'
    +'<script>'+bridge+'</script></head><body>'+ui.html+'</body></html>';
  return {...reflexPanelSummary(ui),sandbox:'allow-scripts',html};
}
