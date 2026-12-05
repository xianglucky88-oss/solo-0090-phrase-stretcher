import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function footprint(r, s){
  const outs=new Set();
  for(const g of r.grains){ if(s>=g.start && s<g.start+g.window) outs.add(g.output+(s-g.start)); }
  return [...outs].sort((a,b)=>a-b);
}
function grainsAt(r,f){return r.grains.filter(g=>f>=g.output&&f<g.output+g.window).length;}
const hist={};
let rows=[];
for(let s=0;s<38400;s++){
  const fa=footprint(A,s), fb=footprint(B,s);
  const key=fa.length+'/'+fb.length;
  hist[key]=(hist[key]||0)+1;
  if(fa.length<=2&&fb.length<=2) rows.push({s,fa,fb,aCross:fa.map(f=>grainsAt(A,f)),bCross:fb.map(f=>grainsAt(B,f))});
}
console.log('hist',hist);
console.log('low footprint count',rows.length);
// print regions with contiguous low footprint
let start=null, prev=-2;
const regions=[];
for(const r of rows){ if(r.s!==prev+1){ if(start!==null) regions.push([start,prev]); start=r.s; } prev=r.s; }
if(start!==null) regions.push([start,prev]);
console.log('regions',regions.slice(0,20));
console.log(rows.slice(0,10));
