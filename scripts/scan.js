import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function usage(r){const u=new Map();for(const g of r.grains)for(let i=0;i<g.window;i++){const s=g.start+i,f=g.output+i;if(!u.has(s))u.set(s,[]);u.get(s).push(f);}return u;}
function grainsAt(r,f){let n=0;for(const g of r.grains)if(f>=g.output&&f<g.output+g.window)n++;return n;}
const ua=usage(A),ub=usage(B);
let ex=[];
for(const [s,fa] of ua){ if(new Set(fa).size!==1) continue; const f=fa[0]; if(grainsAt(A,f)<2) continue; ex.push({s,f,aGrains:grainsAt(A,f),fa,fb:ub.get(s)}); if(ex.length>5)break;}
console.log('A once mixed',ex);
// check B once mixed
let eb=[];
for(const [s,fb] of ub){ if(new Set(fb).size!==1) continue; const f=fb[0]; if(grainsAt(B,f)<2) continue; eb.push({s,f,bGrains:grainsAt(B,f),fb,fa:ua.get(s)}); if(eb.length>5)break;}
console.log('B once mixed',eb);
// Count
let ca=0, cb=0, cab=0;
for(const [s,fa] of ua){ if(new Set(fa).size===1 && grainsAt(A,fa[0])>=2){ca++; const fb=ub.get(s); if(!fb)continue; if(new Set(fb).size===1 && grainsAt(B,fb[0])>=2) cab++;}}
for(const [s,fb] of ub){ if(new Set(fb).size===1 && grainsAt(B,fb[0])>=2) cb++; }
console.log({ca,cb,cab});
