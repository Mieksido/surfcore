function ReflexExport({api,snapshot,kind,entry}) {
  const [result,setResult]=useState(null),request=useRef(null);
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>()=>{if(result?.url)URL.revokeObjectURL(result.url);},[result]);
  const prepare=async()=>{
    if(request.current)return;
    const ctrl=new AbortController();request.current=ctrl;setResult({loading:true});
    try{
      const text=await reflexExportFile(api,snapshot,kind,entry,ctrl.signal);
      if(!ctrl.signal.aborted)setResult({url:URL.createObjectURL(new Blob([text],{type:'application/json'}))});
    }catch(error){if(!ctrl.signal.aborted)setResult({error:error.message});}
    finally{if(request.current===ctrl)request.current=null;}
  };
  const label=kind==='preset'?'导出所选预设':'导出此反射弧';
  return h('div',{className:'sc-rx-actions'},result?.url?h('a',{className:'sc-btn ghost',href:result.url,download:entry.replace(/[\\/:*?"<>|]/g,'_')+'.json'},'下载 JSON 文件'):
    h('button',{type:'button',className:'sc-btn ghost',disabled:result?.loading===true,onClick:prepare},result?.loading?'正在准备文件…':label),
    result?.error?h('p',{role:'alert',className:'sc-rx-error'},result.error):null);
}
function ReflexPresetFile({snapshot,submit}) {
  const [file,setFile]=useState(null),[name,setName]=useState(''),[error,setError]=useState('');
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++;},[]);
  const read=async source=>{
    const gen=++generation.current;setFile(null);setName('');setError('');if(!source)return;
    try{
      if(source.size>2*1024*1024)throw Error('预设文件超过 2 MiB');
      const text=await source.text();if(gen!==generation.current)return;
      const doc=reflexPortable(text,snapshot,'preset');setFile({text,count:doc.arcs.length});setName(doc.name);
    }catch(e){if(gen===generation.current)setError(e.message);}
  };
  const duplicate=snapshot.presets.some(p=>p.name===name);
  const full=snapshot.presets.filter(p=>p.source!=='developer').length>=12;
  return h('details',{className:'sc-rx-import'},h('summary',null,'从文件导入整组预设'),
    h('input',{type:'file',accept:'.json,application/json','aria-label':'选择整组预设文件',onChange:e=>read(e.target.files?.[0])}),
    error?h('p',{role:'alert'},error):null,file?h('div',{className:'sc-rx-preset-row'},h('span',null,file.count+' 条反射弧'),
      h('input',{'aria-label':'导入后的预设名称',value:name,maxLength:60,onChange:e=>setName(e.target.value)}),
      h('button',{type:'button',className:'sc-btn ghost',disabled:full||duplicate||!!reflexPresetNameError(name),onClick:()=>submit('importPreset',{name,text:file.text})},'导入为新预设'),
      full?h('span',null,'已达到用户预设数量上限'):duplicate?h('span',null,'已有同名预设，请另取名字'):null):null);
}
