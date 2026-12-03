import { limits } from './limits.js';
export function settings(audio,ratio) {
  if (!Number.isFinite(ratio) || ratio<limits.minRatio || ratio>limits.maxRatio) throw new Error('伸缩倍率须在 0.67–1.60 之间');
  const length=audio.channels[0].length;
  const target=Math.round(length*ratio);
  const hop=Math.round(audio.rate*.02);
  return { length,target,hop,window:hop*2,radius:Math.round(audio.rate*.008) };
}
