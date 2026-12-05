import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function usage(r){const u=new Map();for(const g of r.grains)for(let i=0;i<g.window;i++){const s=g.start+i,f=g.output+i;if(!u.has(s))u.set(s,[]);u.get(s).push(f);}return u;}
const ua=usage(A),ub=usage(B);
let distinct=[];
for(const [s,fa] of ua){const fb=ub.get(s);if(!fb)continue;
  const sa=new Set(fa), sb=new Set(fb);
  if(sa.size===1&&sb.size===1){const fA=[...sa][0],fB=[...sb][0]; if(fA!==fB) distinct.push({s,fA,fB,fa:fa.length,fb:fb.length});}
}
console.log('single-output-both distinct frames',distinct.length);
console.log(distinct.slice(0,30));
const same=[];
for(const [s,fa] of ua){const fb=ub.get(s);if(!fb)continue;const sa=new Set(fa), sb=new Set(fb);if(sa.size===1&&sb.size===1&&[...sa][0]===[...sb][0])same.push(s);}
console.log('same single frame count',same.length,'first',same.slice(0,10));
