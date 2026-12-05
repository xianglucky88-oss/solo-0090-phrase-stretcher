import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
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
  pauseReview() {
    const tool=new URL('./pause-acceptance.js',import.meta.url);
    const run=spawnSync(process.execPath,[tool.pathname],{stdio:'inherit'});
    assert.equal(run.status,0,'停顿复查验收脚本失败');
    return '停顿复查三组验收（639/959、400→432 同场、848–910 见证 31 与 879 两处超线）通过';
  },
};
const name=process.argv[2];
if(name&&!Object.hasOwn(checks,name)) throw new Error('没有该演示');
for(const [id,check] of Object.entries(checks)) if(!name||name===id) console.log(id,JSON.stringify(check()));
