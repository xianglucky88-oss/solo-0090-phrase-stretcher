import { parseFraction,compareFraction,fractionText,floorMul,floorDiv,ceilDiv,EIGHTH,SEVEN_EIGHTHS } from './fraction.js';

export const RESONANCE_BASE=65536;
export const PERIOD_MIN=2;
export const PERIOD_MAX=256;
export const MIN_CYCLES=3;
export const LENGTH_CAP=1.6;

export class ResonanceError extends Error {
  constructor(code,message){ super(message); this.name='ResonanceError'; this.code=code; }
}

// 与实际 WAV 规则一致的 PCM16 量化：四舍五入并夹到 16 位有符号范围
export function quantizePcm16(value){
  const q=Math.round(value);
  return Math.min(32767,Math.max(-32768,q));
}

function toIntCode(channels){
  return channels.map(channel=>Int32Array.from(channel,value=>{
    if (!Number.isInteger(value) || value<-32768 || value>32767) throw new ResonanceError('invalid-input','余振只接受 PCM16 整数码');
    return value;
  }));
}

function fittingInterval(template,samples,error){
  // 返回与该圈每个样点拟合误差都相容的档位整数区间；不存在返回 null
  let lo=0, hi=RESONANCE_BASE;
  const count=samples.length;
  const P=template[0].length;
  for (let c=0;c<count;c++){
    for (let f=0;f<P;f++){
      const t=template[c][f];
      const code=samples[c][f];
      if (t===0){
        if (Math.abs(code)>error) return null;
        continue;
      }
      const den=Math.abs(t);
      const low=code-error, high=code+error;
      if (t>0){
        lo=Math.max(lo,Math.max(0,ceilDiv(low*RESONANCE_BASE,den)));
        hi=Math.min(hi,floorDiv(high*RESONANCE_BASE,den));
      } else {
        // t<0：low <= t·A/BASE <= high  ⇒  -high·BASE/|t| <= A <= -low·BASE/|t|；档位非负
        lo=Math.max(lo,Math.max(0,ceilDiv(-high*RESONANCE_BASE,den)));
        hi=Math.min(hi,Math.max(0,floorDiv(-low*RESONANCE_BASE,den)));
      }
      if (lo>hi) return null;
    }
  }
  return [lo,hi];
}

function cycleHasNonZero(codes,start,P,channelCount){
  for (let c=0;c<channelCount;c++)
    for (let f=0;f<P;f++) if (codes[c][start+f]!==0) return true;
  return false;
}

// 某档位下一圈波形（按模板比例还原）经 PCM16 量化后的最大绝对成品码
function cyclePeak(template,level){
  let peak=0;
  for (const channel of template)
    for (const t of channel)
      peak=Math.max(peak,Math.abs(quantizePcm16(t*level/RESONANCE_BASE)));
  return peak;
}

function buildInterpretation(codes,tailStart,P,error,lower,upper){
  const frames=codes[0].length;
  const channelCount=codes.length;
  const tailLen=frames-tailStart;
  const cycles=tailLen/P;
  if (!Number.isInteger(cycles) || cycles<MIN_CYCLES) return null;
  // 第一圈定相位和各声道波形
  const template=[];
  for (let c=0;c<channelCount;c++){
    template.push(Int32Array.from({length:P},(_,f)=>codes[c][tailStart+f]));
  }
  const intervals=[];
  // 首圈幅度档固定 65536，模板自身即首圈成品，拟合误差天然为零
  intervals.push([RESONANCE_BASE,RESONANCE_BASE]);
  for (let k=1;k<cycles;k++){
    const start=tailStart+k*P;
    const samples=[];
    for (let c=0;c<channelCount;c++){
      samples.push(Array.from({length:P},(_,f)=>codes[c][start+f]));
    }
    const fit=fittingInterval(template,samples,error);
    if (!fit) return null;
    const prev=intervals[k-1];
    const decayLo=Math.max(...prev.map(level=>floorMul(level,lower)));
    const decayHi=Math.max(...prev.map(level=>floorMul(level,upper)));
    const lo=Math.max(fit[0],decayLo);
    const hi=Math.min(fit[1],decayHi);
    if (lo>hi) return null;
    intervals.push([lo,hi]);
  }
  if (!cycleHasNonZero(codes,tailStart,P,channelCount)) return null;
  if (!cycleHasNonZero(codes,tailStart+(cycles-1)*P,P,channelCount)) return null;
  return {P,cycles,template,intervals};
}

// 在可达区间 [lo,hi] 内选出落在前驱衰减交集 [needLo,needHi] 的一个档位
function pickLevel(lo,hi,needLo,needHi){
  const level=Math.max(lo,needLo);
  if (level>Math.min(hi,needHi)) return null;
  return level;
}

function reconstruct(intervals,recordedCount,appendedCount,lower,upper){
  const total=recordedCount+appendedCount;
  const levels=new Array(total);
  // 收声圈取可达区间最低档，其峰值即满足收声上限（峰值关于档位单调）
  levels[total-1]=intervals[total-1][0];
  // 从收声圈的前一圈起逐圈反解前驱档位范围
  for (let k=total-2;k>=1;k--){
    const next=levels[k+1];
    // 下一圈档位 next 须落在 [floor(A·L), floor(A·U)]：
    // floor(A·L)<=next ⇒ A·L < next+1 ⇒ A <= ceil((next+1)/L)-1
    const prevHi=ceilDiv((next+1)*lower.d,lower.n)-1;
    // floor(A·U)>=next ⇒ A·U >= next ⇒ A >= next/U
    const prevLo=ceilDiv(next*upper.d,upper.n);
    const [lo,hi]=intervals[k];
    const chosen=pickLevel(lo,hi,prevLo,prevHi);
    if (chosen===null) throw new ResonanceError('internal','档位回溯失败');
    levels[k]=chosen;
  }
  levels[0]=RESONANCE_BASE;
  // 相邻圈档位衰减范围终检
  for (let k=1;k<total;k++){
    const dLo=floorMul(levels[k-1],lower), dHi=floorMul(levels[k-1],upper);
    if (levels[k]<dLo || levels[k]>dHi) throw new ResonanceError('internal','档位链路不满足衰减范围');
  }
  return levels;
}

// 主入口：在一份 PCM16 整数码素材上续出拨弦余振
export function extendResonance(input,params){
  const lowerRaw=parseFraction(params.lowerFraction);
  const upperRaw=parseFraction(params.upperFraction);
  if (compareFraction(lowerRaw,EIGHTH)<0 || compareFraction(SEVEN_EIGHTHS,lowerRaw)<0)
    throw new ResonanceError('invalid-settings','衰减下限须在八分之一到八分之七内');
  if (compareFraction(upperRaw,EIGHTH)<0 || compareFraction(SEVEN_EIGHTHS,upperRaw)<0)
    throw new ResonanceError('invalid-settings','衰减上限须在八分之一到八分之七内');
  if (compareFraction(lowerRaw,upperRaw)>0)
    throw new ResonanceError('invalid-settings','衰减下限不得超过上限');
  const lower=lowerRaw, upper=upperRaw;
  const error=Number(params.fitError);
  if (!Number.isInteger(error) || error<0) throw new ResonanceError('invalid-settings','每码最大拟合误差须为非负整数');
  const minAppend=Number(params.minAppend);
  const maxAppend=Number(params.maxAppend);
  const stopLimit=Number(params.stopLimit);
  if (!Number.isInteger(minAppend) || !Number.isInteger(maxAppend) || minAppend<=0 || maxAppend<minAppend)
    throw new ResonanceError('invalid-settings','追加帧数须为正整数且下限不超过上限');
  if (!Number.isInteger(stopLimit) || stopLimit<0)
    throw new ResonanceError('invalid-settings','收声绝对码值上限须为非负整数');
  const codes=toIntCode(input.channels);
  const frames=input.channels[0].length;
  const channelCount=codes.length;
  if (!codes.every(channel=>channel.length===frames)) throw new ResonanceError('invalid-input','各声道帧数不一致');
  const tailStart=Number(params.tailStart);
  if (!Number.isInteger(tailStart) || tailStart<0 || tailStart>=frames)
    throw new ResonanceError('invalid-settings','尾段起点须落在素材内');
  const tailLen=frames-tailStart;
  if (tailLen<PERIOD_MIN*MIN_CYCLES)
    throw new ResonanceError('no-interpretation','尾段太短，无法容纳至少三个整圈');
  // 成品不超过源长 1.6 倍，追加长度为正
  const maxByCap=Math.max(0,floorDiv(16*frames,10)-frames);
  const effectiveMaxAppend=Math.min(maxAppend,maxByCap);
  if (effectiveMaxAppend<=0)
    throw new ResonanceError('invalid-settings','长度上限 1.6 倍内不允许追加正长度');

  const candidates=[];
  for (let P=PERIOD_MIN;P<=Math.min(PERIOD_MAX,Math.floor(tailLen/MIN_CYCLES));P++){
    if (tailLen%P!==0) continue;
    const built=buildInterpretation(codes,tailStart,P,error,lower,upper);
    if (built) candidates.push(built);
  }
  if (candidates.length===0)
    throw new ResonanceError('no-interpretation','没有合格实录解释：找不到满足拟合误差与衰减范围的周期和档位');

  let best=null;
  for (const item of candidates){
    const {P,template,intervals}=item;
    // 续出圈区间递推；只检查允许追加帧数内、且为整圈的收声点
    const maxCycles=Math.floor(effectiveMaxAppend/P);
    const minCycles=Math.ceil(minAppend/P);
    let prev=intervals[intervals.length-1];
    let stopCycles=0;
    for (let m=1;m<=maxCycles;m++){
      // 续出圈只有单一前驱区间：衰减后仍为连续整数区间
      const lo=floorMul(prev[0],lower);
      const hi=floorMul(prev[1],upper);
      if (lo>hi) break;
      const interval=[lo,hi];
      intervals.push(interval);
      if (m>=minCycles && cyclePeak(template,lo)<=stopLimit){ stopCycles=m; break; }
      prev=interval;
    }
    if (stopCycles>0){
      const appendFrames=stopCycles*P;
      if (!best || appendFrames<best.appendFrames ||
          (appendFrames===best.appendFrames && item.P<best.interpretation.P)){
        best={interpretation:item,appendFrames,stopCycles,intervals:intervals.map(pair=>[...pair])};
      }
    }
    // 恢复 intervals，供下一个候选使用
    intervals.length=item.cycles;
  }
  if (!best)
    throw new ResonanceError('cannot-stop','存在合格实录解释，但允许的追加长度内无法按时收声');

  const {interpretation,appendFrames,intervals:chosenIntervals}=best;
  const P=interpretation.P;
  const levels=reconstruct(chosenIntervals,interpretation.cycles,best.stopCycles,lower,upper);
  const recordedLevels=levels.slice(0,interpretation.cycles);
  const appendedLevels=levels.slice(interpretation.cycles);

  // 原录逐码保留；追加部分按模板相位延续，只按实际 WAV 规则量化最终成品
  const totalFrames=frames+appendFrames;
  const output=[];
  for (let c=0;c<channelCount;c++){
    const channel=new Int32Array(totalFrames);
    channel.set(codes[c],0);
    for (let m=0;m<appendedLevels.length;m++){
      const level=appendedLevels[m];
      for (let f=0;f<P;f++){
        const t=interpretation.template[c][f];
        channel[frames+m*P+f]=quantizePcm16(t*level/RESONANCE_BASE);
      }
    }
    output.push(channel);
  }
  const floatChannels=output.map(channel=>Float32Array.from(channel,code=>code/32768));
  const recordedPeaks=recordedLevels.map(level=>cyclePeak(interpretation.template,level));
  const appendedPeaks=appendedLevels.map(level=>cyclePeak(interpretation.template,level));
  return {
    audio:{rate:input.rate,channels:floatChannels},
    codes:output,
    period:P,
    tailStart,
    tailLen,
    recordedLevels,
    appendedLevels,
    recordedPeaks,
    appendedPeaks,
    appendFrames,
    totalFrames,
    stopLimit,
    fitError:error,
    lower:fractionText(lower),
    upper:fractionText(upper),
    finalPeak:appendedPeaks.at(-1),
  };
}
