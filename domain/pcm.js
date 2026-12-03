import { makeMatrix } from './matrix.js';
export function decodeInterleaved(view, offset, frames, count) {
  const channels=makeMatrix(count,frames);
  for (let frame=0;frame<frames;frame++) {
    for (let channel=0;channel<count;channel++) channels[channel][frame]=view.getInt16(offset+2*(frame*count+channel),true)/32768;
  }
  return channels;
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
