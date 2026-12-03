import { similarity } from './correlation.js';
export function selectStart(channels, nominal, reference, count, radius, lastStart, minimum) {
  const center=Math.min(lastStart,Math.max(minimum,nominal));
  const lo=Math.max(minimum,center-radius);
  const hi=Math.min(lastStart,center+radius);
  let best=center, score=null;
  const step=Math.max(1,Math.floor(radius/90));
  const sampleStep=Math.max(1,Math.floor(count/160));
  const consider=candidate=>{
    const value=similarity(channels,reference,candidate,count,sampleStep);
    if (value===null) return;
    if (score===null || value>score+1e-9 || (Math.abs(value-score)<=1e-9 && Math.abs(candidate-center)<Math.abs(best-center))) {
      best=candidate;
      score=value;
    }
  };
  consider(center);
  for (let n=lo;n<=hi;n+=step) consider(n);
  const rough=best;
  for (let n=Math.max(lo,rough-step);n<=Math.min(hi,rough+step);n++) consider(n);
  return {start:best,score};
}
