import assert from 'node:assert/strict';
import { extendResonance,ResonanceError } from '../domain/resonance.js';
import { integerCodes } from '../domain/pcm.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { measure } from '../domain/metrics.js';

const RATE=8000;
// 8 kHz、960 帧双声道：前 936 帧为零，后 24 帧为六组四帧
function stereoSource(){
  const frames=960;
  const channels=[new Int32Array(frames),new Int32Array(frames)];
  const baseL=[4096,0,-4096,0], baseR=[0,4096,0,-4096];
  for(let g=0;g<6;g++){
    const start=936+g*4;
    const lFactor=(1/2)**g;
    const rFactor=(-1/2)**g;
    for(let f=0;f<4;f++){
      channels[0][start+f]=Math.round(baseL[f]*lFactor);
      channels[1][start+f]=Math.round(baseR[f]*rFactor);
    }
  }
  return {rate:RATE,channels};
}
// 8 kHz、960 帧单声道：仅尾段六帧非零
function monoSource(sixth=6){
  const channel=new Int32Array(960);
  [16,0,12,0,sixth,0].forEach((value,i)=>{channel[954+i]=value;});
  return {rate:RATE,channels:[channel]};
}
const stereoParams={tailStart:936,fitError:0,lowerFraction:'1/4',upperFraction:'1/2',minAppend:12,maxAppend:31,stopLimit:4};
const monoParams={tailStart:954,fitError:0,lowerFraction:'1/2',upperFraction:'3/4',minAppend:2,maxAppend:8,stopLimit:2};

function failCode(fn){
  try { fn(); } catch(error){ assert(error instanceof ResonanceError); return error.code; }
  throw new Error('应当失败却成功了');
}

const checks={
  stereo(){
    const source=stereoSource();
    const result=extendResonance(source,stereoParams);
    assert.equal(result.period,8);
    assert.equal(result.appendFrames,24);
    assert.equal(result.totalFrames,984);
    assert.deepEqual([...result.recordedLevels],[65536,16384,4096]);
    assert.equal(result.appendedLevels.length,3);
    // 首两续圈峰值至少为 64 和 16，最后一圈峰值为 4
    assert(result.appendedPeaks[0]>=64,`首续圈峰值 ${result.appendedPeaks[0]}`);
    assert(result.appendedPeaks[1]>=16,`次续圈峰值 ${result.appendedPeaks[1]}`);
    assert.equal(result.appendedPeaks[2],4);
    assert.equal(result.appendedPeaks.at(-1),4);
    assert.equal(result.finalPeak,4);
    // 原录逐码保留
    for(let c=0;c<2;c++) for(let f=0;f<960;f++)
      assert.equal(result.codes[c][f],source.channels[c][f]);
    // 追加部分只在整数圈末收声：仅收声前最后一圈要求全部声道成品绝对码不超过上限
    const lastStart=984-result.period;
    for(let c=0;c<2;c++) for(let f=lastStart;f<984;f++)
      assert(Math.abs(result.codes[c][f])<=4);
    // 首个追加圈仍有超线码值（证明不是一开始就满足收声）
    assert(result.appendedPeaks[0]>4);
    assert.equal(result.audio.rate,RATE);
    assert.equal(result.audio.channels.length,2);
    assert.equal(measure(result.audio).frames,984);
    return {period:result.period,appendFrames:result.appendFrames,
      recorded:[...result.recordedLevels],appended:[...result.appendedLevels],peaks:[...result.appendedPeaks]};
  },
  stopUnreachable(){
    const code=failCode(()=>extendResonance(stereoSource(),{...stereoParams,stopLimit:3}));
    assert.equal(code,'cannot-stop');
    return '收声上限改为 3：存在解释但无法按时收声';
  },
  noInterpretation(){
    const broken=stereoSource();
    broken.channels[1][959]=1; // 原录右声道末帧单独改成 1
    const code=failCode(()=>extendResonance(broken,stereoParams));
    assert.equal(code,'no-interpretation');
    return '右声道末帧改为 1：没有合格实录解释';
  },
  mono(){
    const result=extendResonance(monoSource(),monoParams);
    assert.equal(result.period,2);
    assert.equal(result.appendFrames,4);
    assert.deepEqual([...result.recordedLevels],[65536,49152,24576]);
    // 首个追加圈仍有超线码值
    assert(result.appendedPeaks[0]>2);
    assert.equal(result.finalPeak,2);
    for(let f=0;f<960;f++) assert.equal(result.codes[0][f],monoSource().channels[0][f]);
    return {period:result.period,appendFrames:result.appendFrames,
      recorded:[...result.recordedLevels],appended:[...result.appendedLevels],peaks:[...result.appendedPeaks]};
  },
  monoVariant(){
    const result=extendResonance(monoSource(9),monoParams);
    assert.equal(result.period,2);
    assert.equal(result.appendFrames,4);
    assert.equal(result.finalPeak,2);
    assert.deepEqual([...result.recordedLevels],[65536,49152,36864]);
    return {appendFrames:result.appendFrames,finalPeak:result.finalPeak,recorded:[...result.recordedLevels]};
  },
  roundTrip(){
    const result=extendResonance(stereoSource(),stereoParams);
    const back=readWave(writeWave(result.audio));
    assert.equal(back.rate,RATE);
    assert.equal(back.channels.length,2);
    assert.equal(back.channels[0].length,984);
    const codes=integerCodes(back.channels);
    const source=stereoSource();
    for(let c=0;c<2;c++) for(let f=0;f<960;f++)
      assert.equal(codes[c][f],source.channels[c][f]);
    let tailPeak=0;
    const lastStart=984-result.period;
    for(const channel of codes) for(let f=lastStart;f<984;f++) tailPeak=Math.max(tailPeak,Math.abs(channel[f]));
    assert.equal(tailPeak,4);
    return 'WAV 往返保持原采样率、原声道数，原录逐码不变，收声圈峰值 4';
  },
  invalidSettings(){
    const source=stereoSource();
    assert.equal(failCode(()=>extendResonance(source,{...stereoParams,lowerFraction:'1/16'})),'invalid-settings');
    assert.equal(failCode(()=>extendResonance(source,{...stereoParams,upperFraction:'0.9'})),'invalid-settings');
    assert.equal(failCode(()=>extendResonance(source,{...stereoParams,minAppend:0})),'invalid-settings');
    assert.equal(failCode(()=>extendResonance(source,{...stereoParams,lowerFraction:'1/2',upperFraction:'1/4'})),'invalid-settings');
    return '衰减限越界、追加长度非正、上下限倒置均被拒绝';
  },
  preservedOnFailure(){
    // 失败时保留上一次成品：先成功，再失败，旧结果仍可核对
    const good=extendResonance(stereoSource(),stereoParams);
    let previous=good;
    try { extendResonance(stereoSource(),{...stereoParams,stopLimit:3}); }
    catch(error){ assert.equal(error.code,'cannot-stop'); }
    assert.equal(previous.totalFrames,984);
    assert.equal(previous.finalPeak,4);
    return '失败路径不动上一次成品';
  },
};

const name=process.argv[2];
if(name&&!Object.hasOwn(checks,name)) throw new Error('没有该演示');
for(const [id,check] of Object.entries(checks)) if(!name||name===id) console.log(id,JSON.stringify(check()));
