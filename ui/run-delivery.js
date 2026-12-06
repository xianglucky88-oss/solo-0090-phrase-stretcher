// 在 Worker 中执行接收预检或保峰交付，避免阻塞界面。
export function requestDelivery(audio, payload) {
  const worker=new Worker(new URL('./delivery-worker.js', import.meta.url), { type:'module' });
  let rejectPending;
  const result=new Promise((resolve, reject) => {
    rejectPending=reject;
    worker.onmessage=({data})=>{
      worker.terminate();
      if (data.error) reject(new Error(data.error)); else resolve(data);
    };
    worker.onerror=()=>{ worker.terminate(); reject(new Error('交付进程未完成')); };
    worker.postMessage({ audio, ...payload });
  });
  return { result, cancel(){ worker.terminate(); rejectPending(new DOMException('已停止','AbortError')); } };
}
