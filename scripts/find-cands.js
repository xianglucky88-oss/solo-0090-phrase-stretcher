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
  if(fa.length===1&&fb.length===1&&at(A,fa[0])>1&&at(B,fb[0])>1){
    rows.push({s,fA:fa[0],fB:fb[0],aG:at(A,fa[0]),bG:at(B,fb[0]), amp:original.channels[0][s]});
  }
}
console.log('total',rows.length);
// group into contiguous runs of s where fA and fB advance by 1 (same grain segment)
let runs=[], cur=null;
for(const r of rows){ if(cur && r.s===cur.end.s+1 && r.fA===cur.end.fA+1 && r.fB===cur.end.fB+1){ cur.end=r; cur.arr.push(r);} else { cur={start:r, end:r, arr:[r]}; runs.push(cur);} }
console.log('runs',runs.length);
for(const run of runs.slice(0,30)){
  const len=run.arr.length;
  if(len>=32) console.log('run s',run.start.s,'..',run.end.s,'len',len,'fA',run.start.fA,'..',run.end.fA,'fB',run.start.fB,'..',run.end.fB,'aGmult', [...new Set(run.arr.map(r=>r.aG))], 'bGmult',[...new Set(run.arr.map(r=>r.bG))]);
}
