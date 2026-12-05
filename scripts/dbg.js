import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket } from '../domain/revision.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
const archiveA = archiveDelivery({ label: 'A', ratio: 1.35, original, delivered: A });
const archiveB = archiveDelivery({ label: 'B', ratio: .72, original, delivered: B });
function pcmReplacement(start, vals){const len=vals.length;const ch0=Int16Array.from(vals);const ch1=new Int16Array(len);for(let i=0;i<len;i++)ch1[i]=Math.round(original.channels[1][start+i]*32768);return {rate:original.rate,channels:[ch0,ch1].map(x=>{const f=new Float32Array(x.length);for(let j=0;j<x.length;j++)f[j]=x[j]/32768;return f;})};}
const S1=1629,L1=40;
const vals=Array.from({length:L1},(_,i)=>Math.round(original.channels[0][S1+i]*32768)+40);
const r1={start:S1,length:L1,replacements:[pcmReplacement(S1,vals)]};
const ticket=createRevisionTicket({original,deliveries:[archiveA,archiveB],ranges:[r1],marks:[]});
// directly investigate: compute frame 2138 values via provenance overlay
import { frameProvenance } from '../domain/revision.js';
const plan={choices:[1]};
const prov=frameProvenance(ticket,plan,0,2138);
console.log(JSON.stringify(prov,null,1));
