import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, renderRevision, frameProvenance } from '../domain/revision.js';
const original = readWave(writeWave(sampleAudio()));
const a = stretch(original, 1.35);
const b = stretch(original, 0.72);
const archiveA = archiveDelivery({ label: 'A', ratio: 1.35, original, delivered: a });
const archiveB = archiveDelivery({ label: 'B', ratio: .72, original, delivered: b });
// helper: make a fake replacement covering range with +delta in channel 0
function makeReplacement(start, len, delta, sign=1) {
  const ch = [];
  for (let c=0;c<2;c++) ch.push(new Int16Array(len));
  for (let i=0;i<len;i++) {
    ch[0][i]=Math.max(-32768,Math.min(32767,Math.round(original.channels[0][start+i]*32768)+sign*delta));
    ch[1][i]=Math.round(original.channels[1][start+i]*32768);
  }
  return { rate: original.rate, channels: ch.map(x=>{const f=new Float32Array(x.length);for(let j=0;j<x.length;j++)f[j]=x[j]/32768;return f;}) };
}
// choose a range inside a spot used by both. Use s=1629 range length 40.
const range = { start: 1629, length: 40, replacements: [makeReplacement(1629,40,50,1), makeReplacement(1629,40,200,-1)] };
const ticket = createRevisionTicket({ original, deliveries:[archiveA,archiveB], marks:[], ranges:[range] });
const plan0 = { choices:[0] };
// Render with keep-original must reproduce archives exactly
const r0 = renderRevision(ticket, plan0);
function cmpDeliveries(out) {
  const da=out.deliveries[0], db=out.deliveries[1];
  let badA=0,badB=0;
  for(let c=0;c<da.channels;c++)for(let f=0;f<da.frames;f++) if(da.pcm[c][f]!==archiveA.pcm[c][f]) badA++;
  for(let c=0;c<db.channels;c++)for(let f=0;f<db.frames;f++) if(db.pcm[c][f]!==archiveB.pcm[c][f]) badB++;
  return {badA,badB};
}
console.log('keep original', cmpDeliveries(r0));
// Choose replacement 1; verify changed frames only where source 1629..1668 used, and that unaffected frames equal archive.
const plan1 = { choices:[1] };
let evaluated = findCommonPlan(ticket); // marks empty: both versions pass trivially under any choice
console.log('status', evaluated.status);
// Render manual via evaluator not exported. Just render plan1 and compare frame by frame.
// We need to know which frames should change; use provenance to identify usage. Simpler: compute changed frames ourselves.
const usage = new Map();
for (const g of a.grains) for (let i=0;i<g.window;i++){const s=g.start+i, f=g.output+i; if(!usage.has(s))usage.set(s,[]); usage.get(s).push(f);}
const changedA = new Set();
for (let s=1629;s<1669;s++) if (usage.has(s)) for (const f of usage.get(s)) changedA.add(f);
console.log('expected changed A frames count', changedA.size);
const r1 = renderRevision(ticket, plan1);
let diffOutside=0, diffInside=0;
for(let f=0;f<archiveA.frames;f++){ const isIn=changedA.has(f); if(!isIn && r1.deliveries[0].pcm[0][f]!==archiveA.pcm[0][f]) diffOutside++; if(isIn && r1.deliveries[0].pcm[0][f]!==archiveA.pcm[0][f]) diffInside++; }
console.log('A channel0 diff outside',diffOutside,'inside',diffInside);
// Channel 1 should be identical everywhere since replacement ch1 equals original
let diffCh1=0;for(let f=0;f<archiveA.frames;f++) if(r1.deliveries[0].pcm[1][f]!==archiveA.pcm[1][f]) diffCh1++;
console.log('A channel1 diffs',diffCh1);
