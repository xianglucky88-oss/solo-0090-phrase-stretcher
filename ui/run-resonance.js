export function requestResonance(audio,params){
  const worker=new Worker(new URL('./resonance-worker.js',import.meta.url),{type:'module'});
  let rejectPending;
  const result=new Promise((resolve,reject)=>{
    rejectPending=reject;
    worker.onmessage=({data})=>{
      worker.terminate();
      if (data.error) {
        const error=new Error(data.error.message);
        error.code=data.error.code;
        reject(error);
      } else resolve(data.result);
    };
    worker.onerror=()=>{ worker.terminate(); reject(new Error('余振进程未完成')); };
    worker.postMessage({audio,params});
  });
  return {result,cancel(){worker.terminate(); rejectPending(new DOMException('已停止','AbortError'));}};
}
