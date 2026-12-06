import { limits } from './limits.js';
import { windowWeights, overlapSize } from './windows.js';
import { selectStart } from './search.js';
import { mapping } from './mapping.js';

// 分段送录模式：
// 窗位 o=k*hop 对最终长度无依赖，计划源点 nominal=round(o/ratio)；
// 仅当源数据足以覆盖 nominal 的完整搜索域时才落窗，已交付帧因此对任何合法后续录音都成立。
// 结束时追加固定在首尾之间的尾窗；1 倍走 PCM16 原码旁路。
//
// 两条留存不变量（按现有窗长计算，上限 6 个分析窗 retain=6*window）：
//   源：addGrain 完成后累加器即自包含，源只服务未来窗的相似度搜索与取样；
//       可丢弃下界 = 下一待落窗参考区起点与候选区下界的较小值（见 sourceKeepLow）。
//   成品：只保留尚未交付的累加帧，读走即压缩；归一化严格随交付推进，绝不重复除以权重。
export function createStreamingStretch({rate, channels, ratio}) {
  if (!Number.isInteger(rate) || rate<limits.minRate || rate>limits.maxRate) throw new Error('请使用 8–48 kHz 的采样率');
  if (!Number.isInteger(channels) || ![1,2].includes(channels)) throw new Error('仅支持单声道或立体声');
  if (!Number.isFinite(ratio) || ratio<limits.minRatio || ratio>limits.maxRatio) throw new Error('伸缩倍率须在 0.67–1.60 之间');
  const hop=Math.round(rate*.02);
  const window=hop*2;
  const radius=Math.round(rate*.008);
  const retain=window*6;
  const weights=windowWeights(window);
  const bypass=ratio===1;

  // 源环形留存：source[*][0,sourceLen) 对应绝对帧 [sourceBase, sourceBase+sourceLen)
  const source=Array.from({length:channels},()=>new Float32Array(retain));
  let sourceLen=0;
  let sourceBase=0;
  let totalIn=0;

  // 成品累加（Float64）：避免压缩/扩容改变浮点求和结合序后产生个位舍入分歧，
  // 语义与 blend.addGrain 的窗权重重叠相加完全一致，仅精度更高。
  const makeAcc=(frames)=>({samples:Array.from({length:channels},()=>new Float64Array(frames)),total:new Float64Array(frames)});
  let acc=null;
  let outLen=0;
  let outBase=0;
  let normalizedTo=0;            // 已归一化到的绝对成品帧（仅交付时推进）
  let grains=[];
  let safe=0;
  let delivered=0;
  let finished=false;
  let target=null;

  const localIndex=frame=>frame-sourceBase;
  const ensureAcc=(extra)=>{
    if (!acc) { acc=makeAcc(Math.max(extra,retain)); outLen=0; return; }
    if (outLen+extra<=acc.total.length) return;
    const size=Math.max(outLen+extra,Math.ceil(acc.total.length*1.5));
    const next=makeAcc(size);
    for (let c=0;c<channels;c++) next.samples[c].set(acc.samples[c].subarray(0,outLen));
    next.total.set(acc.total.subarray(0,outLen));
    acc=next;
  };
  // 与 blend.addGrain 同语义的 Float64 重叠相加。
  const addGrain64=(src,srcStart,outStart)=>{
    for (let i=0;i<window;i++) {
      const gain=weights[i];
      acc.total[outStart+i]+=gain;
      for (let c=0;c<channels;c++) acc.samples[c][outStart+i]+=gain*src[c][srcStart+i];
    }
  };
  // 交付后压缩成品：移动的全是未归一化原始累加帧，归一化边界随交付一起平移。
  const compactOutput=()=>{
    if (!acc || delivered<=outBase) return;
    const shift=delivered-outBase;
    for (let c=0;c<channels;c++) {
      acc.samples[c].copyWithin(0,shift,outLen);
      acc.samples[c].fill(0,outLen-shift);
    }
    acc.total.copyWithin(0,shift,outLen);
    acc.total.fill(0,outLen-shift);
    outLen-=shift;
    outBase+=shift;
    normalizedTo=outBase;       // 本地 [0,0) 起均未归一化
  };
  // 源可丢弃下界：下一待落窗相似度计算实际读取的最低源帧。
  // selectStart 要读参考区 [prev.start+hop, prev.start+hop+overlap) 与候选区
  // [max(prev.start,nominal-radius), …)，故下界取两者起点的较小值；首窗之前不丢。
  const sourceKeepLow=()=>{
    if (!grains.length) return 0;
    const k=grains.length;
    const output=k*hop;
    const nominal=Math.round(output/ratio);
    const previous=grains.at(-1);
    const referenceLow=previous.start+hop;
    const candidateLow=Math.max(previous.start,nominal-radius);
    return Math.max(0,Math.min(referenceLow,candidateLow));
  };
  const compactSource=()=>{
    const keepFrom=bypass?delivered:sourceKeepLow();
    if (keepFrom<=sourceBase || sourceLen===0) return;
    const drop=Math.min(keepFrom-sourceBase,sourceLen);
    for (const channel of source) channel.copyWithin(0,drop,sourceLen);
    sourceLen-=drop;
    sourceBase+=drop;
  };
  const fitsRetain=output=>output-delivered+window<=retain;
  const placeGrain=(output,nominal,fixed)=>{
    ensureAcc(window);
    let start;
    let score=null;
    if (fixed || grains.length===0) {
      start=nominal;
    } else {
      const previous=grains.at(-1);
      const reference=previous.start+output-previous.output-sourceBase;
      const match=selectStart(source,localIndex(nominal),reference,
        overlapSize(previous.output,output,window),radius,localIndex(totalIn-window),localIndex(previous.start));
      start=match.start+sourceBase;
      score=match.score;
    }
    addGrain64(source,localIndex(start),output-outBase);
    outLen=Math.max(outLen,output-outBase+window);
    grains.push(mapping(output,nominal,start,score,window));
  };
  const pump=()=>{
    if (bypass) { safe=totalIn; return; }
    if (finished) {
      const lastOut=target-window;
      const lastIn=totalIn-window;
      while (true) {
        const last=grains.at(-1);
        if (last && last.output===lastOut) { safe=target; return; }
        const output=last?last.output+hop:0;
        if (output===lastOut) { placeGrain(output,lastIn,true); safe=target; return; }
        if (output>lastOut) { placeGrain(lastOut,lastIn,true); safe=target; return; }
        const nominal=Math.round(output/ratio);
        // 严格可算门槛：候选窗末端 nominal+radius+window 不越出已收源，
        // 保证搜索域与完整录音时一致，前缀对任何合法后续录音都成立。
        if (nominal+radius+window>totalIn) {
          placeGrain(lastOut,lastIn,true);
          safe=target;
          return;
        }
        placeGrain(output,nominal,grains.length===0);
        safe=output+hop;
      }
    }
    // 未结束：内部窗位 output=k*hop 仅由严格可算门槛驱动，与切段、送料节奏、试听无关。
    // safe 还须不越出当前暂定尾窗位置 round(totalIn*ratio)-window：未来录音只会让尾窗后移，
    // 故该位置是最终尾窗的下界，已交付帧永远不会被未来尾窗回写（缩短场景尤其关键）。
    const provisionalTail=Math.max(0,Math.round(totalIn*ratio)-window);
    while (true) {
      const k=grains.length;
      const output=k*hop;
      if (!fitsRetain(output)) break;
      const nominal=k===0?0:Math.round(output/ratio);
      const required=k===0?window:nominal+radius+window;
      if (totalIn<required) break;
      placeGrain(output,nominal,k===0);
      safe=Math.min(output+hop,provisionalTail);
    }
  };

  return {
    get ratio(){return ratio;},
    get rate(){return rate;},
    get channels(){return channels;},
    get window(){return window;},
    get hop(){return hop;},
    get radius(){return radius;},
    get retainLimit(){return retain;},
    get receivedFrames(){return totalIn;},
    get availableFrames(){return safe;},
    get deliveredFrames(){return delivered;},
    get finished(){return finished;},
    get targetFrames(){return target;},
    get grains(){return grains;},
    retainedSourceFrames(){return sourceLen;},
    pendingOutputFrames(){return safe-delivered;},
    // 送一个源段（同段所有声道一起）；空段不推进。额度吃紧时只收下可留存部分并要求暂停。
    push(segment) {
      if (finished) throw new Error('送录已经结束，不能再送入源段');
      if (!Array.isArray(segment) || segment.length!==channels || !segment.every(part=>part instanceof Int16Array)) {
        throw new Error('源段须为每声道一个 Int16Array，且同段长度一致');
      }
      const size=segment[0].length;
      if (!segment.every(part=>part.length===size)) throw new Error('同一段的所有声道须一同提交');
      if (size===0) return {accepted:0,pause:false,total:totalIn};
      compactSource();
      const accepted=Math.min(size,retain-sourceLen);
      if (accepted===0) return {accepted:0,pause:true,total:totalIn};
      for (let c=0;c<channels;c++) {
        for (let i=0;i<accepted;i++) source[c][sourceLen+i]=bypass?segment[c][i]:segment[c][i]/32768;
      }
      sourceLen+=accepted;
      totalIn+=accepted;
      pump();
      const pause=accepted<size || sourceLen>=retain || safe-delivered>=retain;
      return {accepted,pause,total:totalIn};
    },
    // 结束通知：定稿目标帧数并补尾窗。
    finish() {
      if (finished) return {target};
      if (totalIn<window) throw new Error('素材太短，无法建立完整接缝');
      target=Math.round(totalIn*ratio);
      finished=true;
      if (bypass) safe=totalIn;
      else pump();
      return {target};
    },
    // 接收端取连续成品 PCM16；已取走的帧不会撤回，也可从确认帧之后继续取。
    read(maxFrames=Infinity) {
      pump();
      const count=Math.min(safe-delivered,maxFrames);
      const pcm=new Int16Array(count*channels);
      if (bypass) {
        const from=localIndex(delivered);
        for (let f=0;f<count;f++) for (let c=0;c<channels;c++) pcm[f*channels+c]=source[c][from+f];
      } else if (count>0) {
        // 仅归一化本次交付的帧（它们此刻才被读走），边界严格连续。
        for (let f=delivered;f<delivered+count;f++) {
          const li=f-outBase;
          const total=acc.total[li];
          if (total>0) for (let c=0;c<channels;c++) {
            const q=Math.round((acc.samples[c][li]/total)*32768);
            pcm[(f-delivered)*channels+c]=Math.min(32767,Math.max(-32768,q));
          }
        }
        normalizedTo=delivered+count;
      }
      delivered+=count;
      if (!bypass) compactOutput();
      compactSource();
      return {frames:count,pcm,total:delivered,complete:finished&&delivered===safe};
    },
    // 点查来源：返回参与该成品帧合成的源窗及对应源帧号（绝对）。
    sourceAt(frame) {
      if (frame<0 || frame>=safe) throw new Error('该成品帧尚不可点查');
      if (bypass) return [mapping(0,0,0,null,window)].map(g=>({...g,sourceFrame:frame}));
      return grains.filter(g=>g.output<=frame && frame<g.output+g.window)
        .map(g=>({...g,sourceFrame:frame-g.output+g.start}));
    },
  };
}
