import { readChunks } from './riff.js';
import { readFormat } from './wav-format.js';
import { decodeInterleaved } from './pcm.js';
import { limits } from './limits.js';
export function readWave(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength>limits.maxBytes) throw new Error('WAV 文件超过 3 MB 或格式无效');
  const view=new DataView(buffer);
  const chunks=readChunks(view);
  const format=readFormat(view,chunks.get('fmt '));
  const data=chunks.get('data');
  if (!data || data.size%format.frameBytes) throw new Error('PCM 区域缺少完整采样帧');
  const frames=data.size/format.frameBytes;
  if (frames<Math.ceil(format.rate*limits.minSeconds) || frames>format.rate*limits.maxSeconds) throw new Error('输入须为 0.12–12 秒');
  return {rate:format.rate,channels:decodeInterleaved(view,data.start,frames,format.channels)};
}

// Parse a PCM16 WAV without the delivery-length limits, so a replacement clip
// can be checked against its range (same rate, channels and frame count).
export function readWaveSegment(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength>limits.maxBytes) throw new Error('替代录音超过 3 MB 或格式无效');
  const view=new DataView(buffer);
  const chunks=readChunks(view);
  const format=readFormat(view,chunks.get('fmt '));
  const data=chunks.get('data');
  if (!data || data.size%format.frameBytes) throw new Error('PCM 区域缺少完整采样帧');
  const frames=data.size/format.frameBytes;
  return {rate:format.rate,channels:decodeInterleaved(view,data.start,frames,format.channels)};
}
