import { stretch } from '../domain/stretch.js';
export function requestStretch(audio,ratio) {
  const worker=new Worker(new URL('./stretch-worker.js',import.meta.url),{type:'module'});
  let rejectPending;
  const result=new Promise((resolve,reject)=>{
    rejectPending=reject;
    worker.onmessage=({data})=>{
      worker.terminate();
      if (data.error) reject(new Error(data.error)); else resolve(data.result);
    };
    worker.onerror=()=>{ worker.terminate(); reject(new Error('伸缩进程未完成')); };
    worker.postMessage({audio,ratio});
  });
  return {result,cancel(){worker.terminate(); rejectPending(new DOMException('已停止','AbortError'));}};
}
