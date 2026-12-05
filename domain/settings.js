import { limits } from './limits.js';
export function stationStepFrames(rate) {
  return Math.round(rate * 0.02);
}
export function settings(audio,ratio) {
  if (!Number.isFinite(ratio) || ratio<limits.minRatio || ratio>limits.maxRatio) throw new Error('伸缩倍率须在 0.67–1.60 之间');
  const length=audio.channels[0].length;
  const target=Math.round(length*ratio);
  const hop=stationStepFrames(audio.rate);
  return { length,target,hop,window:hop*2,radius:Math.round(audio.rate*.008) };
}
