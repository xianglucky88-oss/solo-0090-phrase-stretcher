export function requestCommonStretch(request) {
  const worker = new Worker(new URL('./common-worker.js', import.meta.url), { type: 'module' });
  let rejectPending;
  const result = new Promise((resolve, reject) => {
    rejectPending = reject;
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) {
        const error = new Error(data.error);
        error.code = data.code ?? null;
        reject(error);
      } else {
        resolve(data.result);
      }
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('共同伸缩进程未完成'));
    };
    worker.postMessage({ request });
  });
  return {
    result,
    cancel() {
      worker.terminate();
      rejectPending(new DOMException('已停止', 'AbortError'));
    },
  };
}
