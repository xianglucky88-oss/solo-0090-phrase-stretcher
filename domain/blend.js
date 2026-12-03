import { makeMatrix } from './matrix.js';
export function accumulator(count,frames) {
  return { samples:makeMatrix(count,frames), total:new Float64Array(frames) };
}
export function addGrain(target, channels, weights, source, output) {
  for (let i=0;i<weights.length;i++) {
    const gain=weights[i];
    target.total[output+i]+=gain;
    for (let c=0;c<channels.length;c++) target.samples[c][output+i]+=gain*channels[c][source+i];
  }
}
export function normalizeBlend({samples,total}) {
  for (const channel of samples) for(let i=0;i<channel.length;i++) channel[i]/=total[i];
  return samples;
}
