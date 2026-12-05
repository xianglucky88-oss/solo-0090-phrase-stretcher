import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function usage(r){const u=new Map();for(const g of r.grains)for(let i=0;i<g.window;i++){const s=g.start+i,f=g.output+i;if(!u.has(s))u.set(s,[]);u.get(s).push(f);}return u;}
const ua=usage(A),ub=usage(B);
function grainsAt(r,f){return r.grains.filter(g=>f>=g.output&&f<g.output+g.window).length;}
const cands=[];
for(const [s,fa] of ua){const fb=ub.get(s);if(!fb)continue;if(fa.length>3||fb.length>3)continue;
  const aCross=fa.every(f=>grainsAt(A,f)>=2);const bCross=fb.every(f=>grainsAt(B,f)>=2);
  if(!aCross||!bCross)continue;
  const sVal=original.channels[0][s];
  cands.push({s,fa,fb,aCross,bCross,v:sVal});
}
console.log('candidates',cands.length);
const byKey={};for(const c of cands){const k=c.fa.length+'/'+c.fb.length;byKey[k]=(byKey[k]||0)+1;}console.log(byKey);
for(const c of cands.filter(c=>c.fa.length<=2&&c.fb.length<=2).slice(0,40)) console.log(JSON.stringify(c));
