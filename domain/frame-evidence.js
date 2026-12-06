import { windowWeights } from './windows.js';

/**
 * 从伸缩结果的合成窗证据，重建每个成品样帧“实际叠入”的源样帧与权重。
 *
 * 与 domain/blend.js 的 addGrain 完全同一套落点与权重：
 * 第 g 个窗在输出帧 g.output+k 处叠入源帧 g.start+k，权重为
 * windowWeights(g.window)[k] = sin^2(pi*(k+0.5)/window)。
 *
 * 1 倍走样本旁路时 stretch 只返回一个占位窗且不做加权叠加，
 * 这里按直拷语义给出 输出帧 o -> 源帧 o, 权重 1。
 */
export function buildFrameEvidence(stretchResult, frameCount, bypass) {
  const terms = Array.from({ length: frameCount }, () => []);
  if (bypass) {
    for (let o = 0; o < frameCount; o++) terms[o].push({ source: o, weight: 1 });
  } else {
    for (const grain of stretchResult.grains) {
      const weights = windowWeights(grain.window);
      for (let k = 0; k < grain.window; k++) {
        const output = grain.output + k;
        if (output < 0 || output >= frameCount) continue;
        terms[output].push({ source: grain.start + k, weight: weights[k] });
      }
    }
  }
  const totals = new Float64Array(frameCount);
  for (let o = 0; o < frameCount; o++) {
    let sum = 0;
    for (const term of terms[o]) sum += term.weight;
    totals[o] = sum;
  }
  return { terms, totals };
}

/** 取出一个成品帧上落在标记区间内的全部贡献项（权重非零才计入受影响）。 */
export function taintedTerms(termsAtFrame, marked) {
  const hit = [];
  for (const term of termsAtFrame) {
    if (term.weight > 0 && marked[term.source] === 1) hit.push(term);
  }
  return hit;
}
