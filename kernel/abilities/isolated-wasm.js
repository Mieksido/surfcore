import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';

// Portable ABI. Local computation only, no filesystem, process, or network imports.
export function wasmBytes(spec) {
  if (spec?.abi !== 'surfcore.bytes/1' || typeof spec.base64 !== 'string' || spec.base64.length > 350000) throw Error('Wasm 声明无效');
  const bytes = Buffer.from(spec.base64,'base64');
  if (bytes.toString('base64') !== spec.base64 || bytes.length < 8) throw Error('Wasm 编码无效');
  // Imported functions and host-bounded memory are supported. Reject owned memory and tables.
  for (let i=8; i<bytes.length;) {
    const type=bytes[i++]; let len=0, shift=0, octet;
    do { if(i>=bytes.length || shift>28) throw Error('Wasm 段无效'); octet=bytes[i++]; len+=(octet&127)*2**shift; shift+=7; } while(octet&128);
    if(type===4 || type===5 || i+len>bytes.length) throw Error('Wasm 只能使用宿主的限额内存');
    i+=len;
  }
  return bytes;
}
export function runWasm(spec,input,signal) {
  signal?.throwIfAborted();
  const data=JSON.stringify(input);
  if(typeof data!=='string' || Buffer.byteLength(data)>262144) throw Error('Wasm 输入过大');
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{spec,data},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:32,stackSizeMb:2}});
    const abort=()=>finish(reject,Error('Wasm 执行已结束'));
    const timer=setTimeout(abort,2000);
    function finish(callback,value) { clearTimeout(timer); signal?.removeEventListener('abort',abort); void worker.terminate(); callback(value); }
    worker.once('message',value=>finish(resolve,value)); worker.once('error',abort); worker.once('exit',()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(Error('Wasm 未返回结果'));});
    signal?.addEventListener('abort',abort,{once:true}); if(signal?.aborted) abort();
  });
}
if(!isMainThread && workerData?.spec) {
  const bytes=Buffer.from(workerData.data), result=[];
  const imports={surfcore:{byte:i=>bytes[i] ?? -1, emit:b=>{if(result.length>=65536) throw Error('输出过大');result.push(b&255);},memory:new WebAssembly.Memory({initial:1,maximum:16})}};
  const {instance}=await WebAssembly.instantiate(wasmBytes(workerData.spec),imports);
  const n=instance.exports.run(bytes.length);
  parentPort.postMessage(result.length ? {text:Buffer.from(result).toString('utf8')} : {value:Number(n)});
}
