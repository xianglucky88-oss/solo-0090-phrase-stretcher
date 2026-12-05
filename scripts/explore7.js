import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
// source frame used by exactly one grain in A (i.e. not in an overlap) AND by exactly one grain in B.
function grainListUse(r){const u=new Map();for(const g of r.grains)for(let i=0;i<g.window;i++){const s=g.start+i;if(!u.has(s))u.set(s,[]);u.get(s).push(g);}return u;}
const ua=grainListUse(A),ub=grainListUse(B);
let n=0;
const rows=[];
for(const [s,ga] of ua){if(ga.length!==1)continue;const gb=ub.get(s);if(!gb)continue;rows.push({s,ga:ga.length,gb:gb.length,af:ga[0].output+s-ga[0].start,bf:gb[0].output+s-gb[0].start});}
console.log('used by exactly one grain in both:',rows.length);
// OK, so in version A nearly every s in a grain also in neighboring grain. Need s at edges?
// Let's count per s: number of grains in each, and whether s is exactly at a window start.
const edge=rows.filter(r=>{const g=ua.get(r.s)[0];return r.s===g.start||r.s===g.start+g.window-1;});
console.log('single-grain-in-both at window edge',edge.length);
console.log(rows.slice(0,20));
