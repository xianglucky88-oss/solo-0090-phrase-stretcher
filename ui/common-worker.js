import { stretchCommon } from '../domain/common-stretch.js';

self.onmessage = ({ data }) => {
  try {
    const result = stretchCommon(data.request);
    // 主线程只需要成品和证据；原始参考/节目数组留在 Worker 内释放。
    const { groups, ...publicResult } = result;
    void groups;
    const transfer = publicResult.outputs.map(output => output.audio.channels[0].buffer);
    self.postMessage({ result: publicResult }, transfer);
  } catch (error) {
    self.postMessage({ error: error.message, code: error.code ?? null });
  }
};
