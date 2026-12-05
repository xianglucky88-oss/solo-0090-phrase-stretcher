import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function footprint(r,s){const outs=[];for(const g of r.grains)if(s>=g.start&&s<g.start+g.window)outs.push(g.output+(s-g.start));return outs;}
function at(r,f){return r.grains.filter(g=>f>=g.output&&f<g.output+g.window).length;}
const rows=[];
for(let s=0;s<38400;s++){
  const fa=footprint(A,s), fb=footprint(B,s);
  const allMixed=fa.every(f=>at(A,f)>1)&&fb.every(f=>at(B,f)>1);
  if(fa.length<=2&&fb.length<=2&&allMixed)
    rows.push({s,fa,fb,aAt:fa.map(f=>at(A,f)),bAt:fb.map(f=>at(B,f))});
}
console.log('candidates',rows.length);
const keys={};for(const r of rows){const k=r.fa.length+'/'+r.fb.length;keys[k]=(keys[k]||0)+1;}console.log(keys);
console.log(rows.slice(0,20));
// contiguous runs
let runs=[],cur=null;
for(const r of rows){ if(cur&&r.s===cur.end.s+1){cur.end=r;cur.arr.push(r);} else {cur={start:r,end:r,arr:[r]};runs.push(cur);} }
console.log('runs',runs.length);
for(const run of runs.slice(0,10)) console.log('run',run.start.s,'..',run.end.s,'len',run.arr.length,'A',run.start.fa,'B',run.start.fb);
