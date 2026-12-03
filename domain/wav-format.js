import { limits } from './limits.js';
export function readFormat(view, chunk) {
  if (!chunk || chunk.size<16) throw new Error('找不到完整 PCM 格式块');
  const at=chunk.start;
  const type=view.getUint16(at,true);
  const channels=view.getUint16(at+2,true);
  const rate=view.getUint32(at+4,true);
  const byteRate=view.getUint32(at+8,true);
  const frameBytes=view.getUint16(at+12,true);
  const bits=view.getUint16(at+14,true);
  if (type!==1 || bits!==16 || ![1,2].includes(channels) || rate<limits.minRate || rate>limits.maxRate || frameBytes!==channels*2 || byteRate!==rate*frameBytes) {
    throw new Error('请使用 8–48 kHz 单声道或立体声 PCM16 WAV');
  }
  return {channels,rate,frameBytes};
}
