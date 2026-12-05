import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35),B=stretch(original,.72);
function parts(r,f){const arr=[];let total=0;for(const g of r.grains)if(f>=g.output&&f<g.output+g.window){const i=f-g.output,w=windowWeights(g.window)[i];total+=w;arr.push({s:g.start+i,w,win:g.window,g:g.output});}return{arr,total};}
// S=3500 area: check both
for(const s of [3500,3501,3502,3503,3504,3505]){
  const fa=[],fb=[];
  for(const g of A.grains)if(s>=g.start&&s<g.start+g.window)fa.push(g.output+(s-g.start));
  for(const g of B.grains)if(s>=g.start&&s<g.start+g.window)fb.push(g.output+(s-g.start));
  console.log('s',s,'A frames',fa,'B frames',fb, 'A parts', fa.map(f=>parts(A,f).arr.map(x=>x.s)), 'B parts',fb.map(f=>parts(B,f).arr.map(x=>x.s)));
}
// Find s where A has exactly one frame and that frame is 2-grain, and B frame is 2-grain (regardless of footprint count)
let ok=[];
for(let s=0;s<38400;s++){
  const fa=[];for(const g of A.grains)if(s>=g.start&&s<g.start+g.window)fa.push(g.output+(s-g.start));
  if(fa.length!==1)continue;
  const fb=[];for(const g of B.grains)if(s>=g.start&&s<g.start+g.window)fb.push(g.output+(s-g.start));
  if(fb.length!==1)continue;
  const aMix=A.grains.filter(g=>fa[0]>=g.output&&fa[0]<g.output+g.window).length;
  const bMix=B.grains.filter(g=>fb[0]>=g.output&&fb[0]<g.output+g.window).length;
  if(aMix>1&&bMix>1) ok.push({s,fA:fa[0],fB:fb[0]});
  // else nothing
}
console.log('ok count',ok.length);
// group
let runs=[],cur=null;
for(const r of ok){if(cur&&r.s===cur.last.s+1&&r.fA===cur.last.fA+1&&r.fB===cur.last.fB+1){cur.last=r;cur.len++;}else{cur={start:r,last:r,len:1};runs.push(cur);}}
console.log('runs',runs.filter(r=>r.len>0).slice(0,10).map(r=>[r.start.s,r.last.s,r.len,r.start.fA,r.start.fB]));
