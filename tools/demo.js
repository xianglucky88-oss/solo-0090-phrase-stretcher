import assert from 'node:assert/strict';
import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { stretchCommon, CommonPathError } from '../domain/common-stretch.js';
import { measure } from '../domain/metrics.js';
import { grainsAt } from '../domain/mapping.js';
import { envelope } from '../domain/envelope.js';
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
  common() {
    const rate=8000, frames=960;
    const pulseSets=[
      [[160,1000],[280,1000],[360,1000],[480,1000],[640,1000]],
      [[160,1000],[280,2000],[360,1000],[480,2000],[640,1000]],
    ];
    const groups=pulseSets.map((pulses,index)=>{
      const reference=new Float32Array(frames);
      for (const [frame,level] of pulses) reference[frame]=level/32768;
      const program=new Float32Array(frames).fill(1000/32768);
      return {name:`group-${index+1}`,rate,channels:[reference,program]};
    });
    const result=stretchCommon({groups,windowCount:3,innerStarts:[[360,480]]});
    assert.deepEqual(result.starts,[0,480,640]);
    assert.equal(result.frames,640);
    assert.equal(result.score,0.447214);
    const frame240=result.outputs.map(output=>new DataView(writeWave(output.audio)).getInt16(44+2*240,true));
    assert.deepEqual(frame240,[1082,1176]);
    for (const output of result.outputs) {
      const view=new DataView(writeWave(output.audio));
      assert.equal(view.getUint16(22,true),1);
      assert.equal(view.getUint32(24,true),8000);
      assert.equal(view.byteLength,44+640*2);
      for (let frame=480;frame<640;frame+=1) assert.equal(view.getInt16(44+2*frame,true),1000);
    }
    return {starts:result.starts,score:result.score,frame240};
  },
  commonRules() {
    const rate=8000, frames=960;
    const constantReference=new Float32Array(frames).fill(1/32768);
    const normalizedProgram=new Float32Array(frames).fill(1000/32768);
    const constantGroups=[0,1].map(index=>({
      name:`constant-${index+1}`,rate,
      channels:[constantReference.slice(),normalizedProgram.slice()],
    }));
    const tied=stretchCommon({groups:constantGroups,windowCount:3,innerStarts:[[200,100]]});
    assert.deepEqual(tied.starts,[0,100,640]);
    assert.equal(tied.score,1);
    assert.throws(()=>stretchCommon({groups:constantGroups,windowCount:3,innerStarts:[[360,641]]}),/越界/);
    assert.throws(()=>stretchCommon({groups:constantGroups.slice(0,1),windowCount:2,innerStarts:[]}),/2–4/);

    const silentReference=new Float32Array(frames);
    const silentGroups=[
      {rate,channels:[silentReference.slice(),normalizedProgram.slice()]},
      {rate,channels:[constantReference.slice(),normalizedProgram.slice()]},
    ];
    assert.throws(()=>stretchCommon({groups:silentGroups,windowCount:2,innerStarts:[]}),CommonPathError);
    assert.throws(
      ()=>stretchCommon({groups:constantGroups,windowCount:4,innerStarts:[[600],[100]]}),
      CommonPathError,
    );

    const antiReference=new Float64Array(frames);
    for (let j=0;j<160;j+=1) { antiReference[160+j]=1; antiReference[480+j]=-1; antiReference[640+j]=1; }
    const integerProgram=new Float64Array(frames).fill(1000);
    const antiGroups=[0,1].map(index=>({rate,name:`anti-${index+1}`,channels:[antiReference.slice(),integerProgram.slice()]}));
    const anti=stretchCommon({groups:antiGroups,windowCount:3,innerStarts:[[480]]});
    assert.deepEqual(anti.starts,[0,480,640]);
    assert.ok(Math.abs(anti.outputs[0].audio.channels[0][240]-1000/Math.SQRT1_2)<1e-10);
    return {tieStarts:tied.starts,antiFrame240:anti.outputs[0].audio.channels[0][240]};
  },
};
const name=process.argv[2];
if(name&&!Object.hasOwn(checks,name)) throw new Error('没有该演示');
for(const [id,check] of Object.entries(checks)) if(!name||name===id) console.log(id,JSON.stringify(check()));
