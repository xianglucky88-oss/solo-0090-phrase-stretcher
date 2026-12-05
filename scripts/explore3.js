import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';

const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function usage(r) {
  const u = new Map();
  for (const g of r.grains) for (let i=0;i<g.window;i++) {
    const s=g.start+i, f=g.output+i;
    if (!u.has(s)) u.set(s, []);
    u.get(s).push(f);
  }
  return u;
}
const ua=usage(A), ub=usage(B);
function counts(u){const c={};for(const v of u.values())c[v.length]=(c[v.length]||0)+1;return c;}
console.log('A usage',counts(ua));
console.log('B usage',counts(ub));
// both versions: source frame used exactly once in each
let good=[];
for (const [s,fa] of ua) { const fb=ub.get(s); if(fa.length===1&&fb&&fb.length===1) good.push({s,fa:fa[0],fb:fb[0]}); }
console.log('exactly once each',good.length,'e.g.',good.slice(400,410));

function contrib(r,f){const p=[];let t=0;for(const g of r.grains){if(f<g.output||f>=g.output+g.window)continue;const i=f-g.output;const w=windowWeights(g.window)[i];t+=w;p.push({g:g.output,s:g.start+i,w});}return{parts:p,total:t};}
// find cross-seam frames (2 grains) in both with same source set for a chosen s
let candidates=[];
for (const {s,fa,fb} of good) {
  const ca=contrib(A,fa), cb=contrib(B,fb);
  if (ca.parts.length>1&&cb.parts.length>1&&ca.parts.length===2&&cb.parts.length===2) {
    candidates.push({s,fa,fb,ca, cb});
  }
}
console.log('cross-seam candidates',candidates.length);
console.log(JSON.stringify(candidates.slice(0,5),null,1));
