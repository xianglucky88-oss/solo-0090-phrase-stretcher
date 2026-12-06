import assert from 'node:assert/strict';
import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { measure } from '../domain/metrics.js';
import { grainsAt } from '../domain/mapping.js';
import { envelope } from '../domain/envelope.js';
import { writeWaveFromCodes, audioToCodes } from '../domain/int-pcm.js';
import { precheckDelivery } from '../domain/receiver-check.js';
import { deliverPeakSafe } from '../domain/delivery.js';
const basis=sampleAudio();
const wav=writeWave(basis);
const source=readWave(wav);
const result=()=>stretch(source,1.35);
const checks={
  load() {assert.equal(source.rate,16000);assert.equal(source.channels.length,2);assert.equal(source.channels[0].length,38400);return measure(source);},
  reject() {assert.throws(()=>readWave(wav.slice(0,120)));assert.throws(()=>stretch(source,0.5));return '截断 WAV 和越界倍率被拒绝';},
  longer() {const item=result();assert.equal(measure(item.audio).frames,51840);assert(item.grains.some(g=>g.score>0.75));return measure(item.audio);},
  shorter() {const item=stretch(source,.72);assert.equal(measure(item.audio).frames,27648);assert.equal(item.grains.at(-1).start+item.grains.at(-1).window,38400);return measure(item.audio);},
  pitch() {const rate=8000;const signal=Float32Array.from({length:rate},(_,i)=>.6*Math.sin(2*Math.PI*250*i/rate));const voice=stretch({rate,channels:[signal]},1.45).audio.channels[0];let crossings=0;for(let i=801;i<8800;i++) if(voice[i-1]<=0&&voice[i]>0)crossings++;assert(Math.abs(crossings-250)<4);return crossings;},
  alignment() {const {audio}=result(); let error=0;for(let i=0;i<audio.channels[0].length;i++) error=Math.max(error,Math.abs(audio.channels[0][i]*.7+audio.channels[1][i]));assert(error<.00005);return error;},
  bypass() {const item=stretch(source,1);assert.deepEqual(item.audio,source);assert.notEqual(item.audio.channels[0],source.channels[0]);return item.grains.length;},
  inspect() {const {grains}=result();const active=grainsAt(grains,400);assert(active.length>1);assert(active.every(g=>g.output<=400));return active;},
  export() {const {audio}=result();const out=readWave(writeWave(audio));assert.equal(out.channels[0].length,51840);assert.equal(envelope(out.channels[0],128).length,128);return measure(out);},
  silence() {const item=stretch({rate:8000,channels:[new Float32Array(5000)]},1.2);assert.equal(measure(item.audio).peaks[0],0);assert(item.grains.every(g=>g.score===null));return measure(item.audio);},
  precheck() {
    const good=audioToCodes(source);
    assert.equal(precheckDelivery(good).pass,true);
    const bad=[Int16Array.from([-32011,-32465,4752,1000])]; // 主帧合规但首区间中间峰超限
    const report=precheckDelivery(bad);
    assert.equal(report.pass,false);
    assert(report.violations[0].list.some(v=>v.fraction===0.5));
    return { violations:report.violationCount };
  },
  peakSafe() {
    const rate=8000;
    const over=Int16Array.from([-32011,-32465,4752,1000]);
    const channels=[new Float32Array(1200)];
    for (let i=0;i<1200;i++) channels[0][i]=(i<4?over[i]:Math.round(2000*Math.sin(i*0.3)))/32768;
    const audio={rate,channels};
    const plan={maxStepDelta:1,segments:[{start:0,end:3,factors:[0.95,0.85,0.7],protectedFrames:[3]}]};
    const outcome=deliverPeakSafe(audio,plan);
    assert.equal(outcome.feasible,true);
    assert.equal(outcome.acceptance.pass,true);
    assert(outcome.codes[0][3]===over[3]); // 保护帧原码
    return { totalCost:outcome.totalCost, peak:outcome.acceptance.peakByChannel };
  },
  peakBlocked() {
    const rate=8000;
    const over=Int16Array.from([-32011,-32465,4752,1000]);
    const channels=[Float32Array.from(over,code=>code/32768)];
    const outcome=deliverPeakSafe({rate,channels},{maxStepDelta:0,segments:[{start:0,end:3,factors:[0.5],protectedFrames:[0,1,2,3]}]});
    assert.equal(outcome.feasible,false);
    assert.equal(outcome.keptOriginal,true);
    assert(outcome.conflictSpans.length>0);
    return outcome.conflictSpans;
  },
};
const name=process.argv[2];
if(name&&!Object.hasOwn(checks,name)) throw new Error('没有该演示');
for(const [id,check] of Object.entries(checks)) if(!name||name===id) console.log(id,JSON.stringify(check()));
