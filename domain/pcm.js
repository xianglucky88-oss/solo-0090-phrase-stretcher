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
export function pcm16CodeFromFloat(sample) {
  const code=Math.round(sample*32768);
  return code<=-32768 ? -32768 : code>=32767 ? 32767 : code;
}
export function quantizeCodes(channels) {
  return channels.map(channel=>Int16Array.from(channel,pcm16CodeFromFloat));
}
export function decodeInterleavedCodes(view, offset, frames, count) {
  const channels=Array.from({length:count},()=>new Int16Array(frames));
  for (let frame=0;frame<frames;frame++) {
    for (let channel=0;channel<count;channel++) channels[channel][frame]=view.getInt16(offset+2*(frame*count+channel),true);
  }
  return channels;
}
export function encodeInterleavedCodes(view, offset, codes) {
  for (let frame=0;frame<codes[0].length;frame++) {
    for (const channel of codes) {
      view.setInt16(offset,channel[frame],true);
      offset+=2;
    }
  }
}
