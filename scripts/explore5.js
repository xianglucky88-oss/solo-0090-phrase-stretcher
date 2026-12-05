import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function usage(r){const u=new Map();for(const g of r.grains)for(let i=0;i<g.window;i++){const s=g.start+i,f=g.output+i;if(!u.has(s))u.set(s,[]);u.get(s).push(f);}return u;}
const ua=usage(A),ub=usage(B);
function grainsAt(r,f){return r.grains.filter(g=>f>=g.output&&f<g.output+g.window);}
// s used exactly once in A, whose unique output frame is mixed from >=2 grains
const rows=[];
for(const [s,fa] of ua){ if(fa.length!==1) continue; const f=fa[0]; const gs=grainsAt(A,f); if(gs.length<2) continue; const fb=ub.get(s)??[]; rows.push({s,af:f,aGrains:gs.map(g=>g.output),bFrames:fb, bGrains:fb.map(f2=>grainsAt(B,f2).length)}); }
console.log('A-once cross-seam:',rows.length);
for(const r of rows.slice(0,30)) console.log(JSON.stringify(r));
console.log('--- by B frame count and grain count ---');
const agg={};for(const r of rows){const k=r.bFrames.length+'/'+Math.max(0,...r.bGrains);agg[k]=(agg[k]||0)+1;}console.log(agg);
