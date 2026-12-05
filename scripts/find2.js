import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35),B=stretch(original,.72);
function foot(r,s){const o=[];for(const g of r.grains)if(s>=g.start&&s<g.start+g.window)o.push(g.output+(s-g.start));return o;}
function at(r,f){return r.grains.filter(g=>f>=g.output&&f<g.output+g.window).length;}
const rows=[];
for(let s=0;s<38400;s++){const fa=foot(A,s),fb=foot(B,s);if(fa.length===1&&fb.length===1){const aG=at(A,fa[0]),bG=at(B,fb[0]);if(aG>1||bG>1)rows.push({s,fa:fa[0],fb:fb[0],aG,bG});}}
console.log('count',rows.length);
for(const r of rows.slice(0,60)) console.log(JSON.stringify(r));
