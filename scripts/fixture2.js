import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, renderRevision, frameProvenance, originalFingerprint } from '../domain/revision.js';
import { mkdir, writeFile } from 'node:fs/promises';

const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
const archiveA = archiveDelivery({ label: 'A 1.35倍', ratio: 1.35, original, delivered: A });
const archiveB = archiveDelivery({ label: 'B 0.72倍', ratio: 0.72, original, delivered: B });

function pcmReplacement(start, valuesCh0) {
  const len = valuesCh0.length;
  const ch0 = Int16Array.from(valuesCh0.map(v => Math.max(-32768, Math.min(32767, v))));
  const ch1 = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    ch1[i] = Math.max(-32768, Math.min(32767, Math.round(original.channels[1][start + i] * 32768)));
  }
  return { rate: original.rate, channels: [ch0, ch1].map(x => { const f = new Float32Array(x.length); for (let j = 0; j < x.length; j++) f[j] = x[j] / 32768; return f; }) };
}

function origPcm(c, i){ return Math.round(original.channels[c][i]*32768); }

// Range 1: source 1629..1668, footprint in A: 40 frames? earlier found 40 frames (2 grains?).
// Let's inspect footprint.
function footprint(r,s){const outs=new Set();for(const g of r.grains)if(s>=g.start&&s<g.start+g.window)outs.add(g.output+(s-g.start));return [...outs];}
function grainsAt(r,f){return r.grains.filter(g=>f>=g.output&&f<g.output+g.window).map(g=>g.start);}
const S1=1629, L1=40;
console.log('S1 A footprint', footprint(A,S1), 'uses',footprint(A,S1).length);
console.log('S1 B footprint', footprint(B,S1));
console.log('glA@2138', grainsAt(A,2138), 'glB@1338', grainsAt(B,1338));

const r1 = { start:S1, length:L1, replacements:[
  pcmReplacement(S1, Array.from({length:L1},(_,i)=>origPcm(0,S1+i)+40)),
  pcmReplacement(S1, Array.from({length:L1},(_,i)=>origPcm(0,S1+i)-40)),
]};
const ticket = createRevisionTicket({ original, deliveries:[archiveA, archiveB], ranges:[r1], marks:[] });
const res = findCommonPlan(ticket);
console.log(res.status, res.message);
// per-range evaluation manually: check each choice what frames change
for (const choice of [0,1,2]) {
  const t = createRevisionTicket({ original, deliveries:[archiveA, archiveB], ranges:[{...r1, replacements:r1.replacements}], marks:[] });
  // render with plan by forcing? renderRevision validates via evaluate; choice render:
  const plan={choices:[choice]};
  try { const out=renderRevision(t, plan); 
    const archA=archiveA; let dA=[], dB=[];
    for(let f=0;f<archA.frames;f++) if(out.deliveries[0].pcm[0][f]!==archA.pcm[0][f]) dA.push(f);
    for(let f=0;f<archiveB.frames;f++) if(out.deliveries[1].pcm[0][f]!==archiveB.pcm[0][f]) dB.push(f);
    console.log('choice',choice,'A changed ch0',dA.join(',')||'-','B changed ch0',dB.join(',')||'-');
  } catch(e){ console.log('choice',choice,'render err',e.message); }
}
