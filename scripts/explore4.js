import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function usage(r){const u=new Map();for(const g of r.grains)for(let i=0;i<g.window;i++){const s=g.start+i, f=g.output+i;if(!u.has(s))u.set(s,[]);u.get(s).push(f);}return u;}
const ua=usage(A),ub=usage(B);
let candidates=[];
for(const [s,fa] of ua){ if(fa.length!==1) continue; const fb=ub.get(s); if(!fb) continue; candidates.push({s,fa:fa[0],fb}); }
console.log('A-once samples also in B:',candidates.length);
const byLen={};for(const c of candidates){byLen[c.fb.length]=(byLen[c.fb.length]||0)+1;}console.log(byLen);
console.log(candidates.filter(c=>c.fb.length<=2).slice(0,15));
// symmetric
let sym=[];
for(const [s,fb] of ub){ if(fb.length!==1) continue; const fa=ua.get(s); if(!fa) continue; sym.push({s,fb:fb[0],fa}); }
console.log('B-once in A:',sym.length);
