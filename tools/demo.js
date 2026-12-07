import assert from 'node:assert/strict';
import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { measure } from '../domain/metrics.js';
import { grainsAt } from '../domain/mapping.js';
import { envelope } from '../domain/envelope.js';
import { repairRecording,verifyRepair } from '../domain/corrections.js';
const basis=sampleAudio();
const wav=writeWave(basis);
const source=readWave(wav);
const result=()=>stretch(source,1.35);
const takeRate=16000, takeFrames=38400, drift=1.001, backupTime=time=>time/drift;
const takeTone=time=>.5*Math.sin(2*Math.PI*220*time)+.2*Math.sin(2*Math.PI*440*time);
const cleanTake=()=>{const original={rate:takeRate,channels:[new Float32Array(takeFrames),new Float32Array(takeFrames)]};const backup={rate:takeRate,channels:[new Float32Array(takeFrames),new Float32Array(takeFrames)]};for(let frame=0;frame<takeFrames;frame++){const time=frame/takeRate;const voice=takeTone(time);original.channels[0][frame]=voice;original.channels[1][frame]=-.7*voice;backup.channels[0][frame]=.6*takeTone(time*drift);backup.channels[1][frame]=.5*takeTone(time*drift);}return {original,backup};};
const takeMarks=()=>[0,.6,1.2,1.8,2.4].map(original=>({original,backup:backupTime(original)}));
const takeGaps=[{channel:0,start:8000,end:8599},{channel:1,start:8000,end:8599}];
const damagedTake=(start=8000,end=8599)=>{const {original,backup}=cleanTake();for(const gap of takeGaps)for(let frame=start;frame<=end;frame++)original.channels[gap.channel][frame]=0;return {original,backup};};
const repairOptions={marks:takeMarks(),gaps:takeGaps,witnessTolerance:.002,deliveryTolerance:.002,maxStep:.5};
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
  retake() {const {original,backup}=damagedTake();const item=repairRecording(original,backup,repairOptions);assert(item.sides.every(side=>side.state==='repairable'));const check=verifyRepair(item,original,backup,{deliveryTolerance:.002});assert(check.ok,check.messages.join('；'));for(const side of item.sides){for(let frame=0;frame<takeFrames;frame++){if(frame>=8000&&frame<=8599)continue;assert.equal(item.audio.channels[side.channel][frame],original.channels[side.channel][frame]);}}return {maxError:check.maxError,sides:item.sides.map(side=>({channel:side.channel,bounds:side.bounds,gaps:side.gaps.length,segments:side.segments.length}))};},
  retakeConflict() {const {original,backup}=damagedTake();for(let frame=0;frame<takeFrames;frame++){if(frame>=7950&&frame<=8650)continue;original.channels[1][frame]=.3*Math.sin(frame*1.7);}const item=repairRecording(original,backup,repairOptions);assert.equal(item.sides[0].state,'repairable');assert.equal(item.sides[1].state,'conflict');assert.equal(item.audio.channels[1][8000],0);assert.notEqual(item.audio.channels[0][8000],0);return item.sides.map(side=>side.state);},
  retakeBlind() {const {original,backup}=damagedTake();for(let frame=8030;frame<=8569;frame++)backup.channels[0][frame]+=.2*Math.sin(2*Math.PI*523*frame/takeRate);const item=repairRecording(original,backup,repairOptions);assert(item.sides.every(side=>side.state==='undetermined'));assert.notEqual(item.sides[0].state,'conflict');return item.sides.map(side=>side.reason);},
  retakeOutside() {const {original,backup}=cleanTake();for(const channel of original.channels)for(let frame=18000;frame<=18599;frame++)channel[frame]=0;const spanEnding={...repairOptions,marks:[0,.7,1.1].map(original=>({original,backup:backupTime(original)})),gaps:[{channel:0,start:18000,end:18599},{channel:1,start:18000,end:18599}]};const item=repairRecording(original,backup,spanEnding);assert(item.sides.every(side=>side.state==='undetermined'));assert.equal(item.sides[0].state,'undetermined');return '标记范围外不外推';},
  retakePairs() {const {original,backup}=cleanTake();const item=repairRecording(original,backup,{...repairOptions,marks:[{original:0,backup:0},{original:1.2,backup:1.0}]});assert.equal(item.sides[0].state,'conflict');assert.throws(()=>repairRecording(original,backup,{...repairOptions,marks:[{original:0,backup:0}]}));return '对拍矛盾被拒绝';},
};
const name=process.argv[2];
if(name&&!Object.hasOwn(checks,name)) throw new Error('没有该演示');
for(const [id,check] of Object.entries(checks)) if(!name||name===id) console.log(id,JSON.stringify(check()));
