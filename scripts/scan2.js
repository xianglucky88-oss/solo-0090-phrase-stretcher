import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function usage(r){const u=new Map();for(const g of r.grains)for(let i=0;i<g.window;i++){const s=g.start+i,f=g.output+i;if(!u.has(s))u.set(s,[]);u.get(s).push(f);}return u;}
function gAt(r,f){const a=r.grains.filter(g=>f>=g.output&&f<g.output+g.window);return a;}
const ua=usage(A),ub=usage(B);
// Find s where A's single frame is mixed and B's usage is not all mixed.
let rows=[];
for(const [s,fa] of ua){
  const f=fa[0];
  if(new Set(fa).size!==1||gAt(A,f).length<2) continue;
  const fb=ub.get(s);
  if(!fb) continue;
  const bMixed=fb.every(f2=>gAt(B,f2).length>1);
  const bUnmixed=fb.every(f2=>gAt(B,f2).length===1);
  const bMix=fb.some(f2=>gAt(B,f2).length>1);
  if(!bMixed && bMix) rows.push({s,f,fb,mix:fb.map(f2=>gAt(B,f2).length)});
}
console.log('A mixed & B partially mixed',rows.length);
for(const r of rows.slice(0,20)) console.log(JSON.stringify(r));
console.log('+concise:',rows.slice(0,5).map(r=>r.s));
