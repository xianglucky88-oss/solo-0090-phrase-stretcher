import { makeMatrix } from './matrix.js';
export function decodeInterleaved(view, offset, frames, count) {
  const channels=makeMatrix(count,frames);
  for (let frame=0;frame<frames;frame++) {
    for (let channel=0;channel<count;channel++) channels[channel][frame]=view.getInt16(offset+2*(frame*count+channel),true)/32768;
  }
  return channels;
}
// 恢复与原 PCM16 完全一致的整数码（32768 归一化样点可无损还原）
export function integerCodes(channels) {
  return channels.map(channel=>Int32Array.from(channel,sample=>Math.round(sample*32768)));
}
export function encodeInterleaved(view, offset, channels) {
  for (let frame=0;frame<channels[0].length;frame++) {
    for (const channel of channels) {
      const sample=Math.round(channel[frame]*32768);
      view.setInt16(offset,Math.min(32767,Math.max(-32768,sample)),true);
      offset+=2;
    }
  }
}
