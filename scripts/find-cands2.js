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
  rows.push({s,fa,fb,aAt:fa.map(f=>at(A,f)),bAt:fb.map(f=>at(B,f))});
}
const kinds={};
for(const r of rows){const k=r.fa.length+'/'+r.fb.length;kinds[k]=(kinds[k]||0)+1;}
console.log(kinds);
// find frames where A mixed and B mixed and same s used once each (maybe fa/fb distinct)
const cands=rows.filter(r=>r.fa.length===1&&r.fb.length===1&&r.aAt[0]>1&&r.bAt[0]>1);
console.log('strict',cands.length);
const c2=rows.filter(r=>r.fa.length===1&&r.fb.length===1&&(r.aAt[0]>1||r.bAt[0]>1));
console.log('one mixed',c2.length);
const c3=rows.filter(r=>r.fa.length===1&&r.fb.length===1);
console.log('single both',c3.length);
const c4=rows.filter(r=>r.fa.length===1&&r.bAt.every(x=>x>1));
console.log('A single B all mixed',c4.length, c4.slice(0,3));
