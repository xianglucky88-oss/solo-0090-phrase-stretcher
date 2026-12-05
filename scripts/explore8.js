import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
function parts(r,f){const out=[];let total=0;for(const g of r.grains){if(f<g.output||f>=g.output+g.window)continue;const i=f-g.output;const w=windowWeights(g.window)[i];total+=w;out.push({s:g.start+i,w,win:g.window,g:g.output});}return{out,total};}
// For every output frame where two grains overlap in both versions, list sources.
const aMixed=[];for(let f=0;f<A.audio.channels[0].length;f++){const p=parts(A,f);if(p.out.length>1)aMixed.push({f,p});}
console.log('A mixed frames',aMixed.length);
// choose a mixed frame in A and a mixed frame in B and see source lists
for(const idx of [0,1,2,3,10,100,1000]){const {f,p}=aMixed[idx];console.log('A',f,p.out.map(x=>`${x.s}@${(x.w/p.total).toFixed(3)}`).join(' '));}
console.log('B mixed');
for(let f=0;f<B.audio.channels[0].length;f++){const p=parts(B,f);if(p.out.length>1&&f<10000){console.log('B',f,p.out.map(x=>`${x.s}@${(x.w/p.total).toFixed(3)}`).join(' '));if(f>900)break;}}
