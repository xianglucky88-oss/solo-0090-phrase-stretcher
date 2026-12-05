import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, renderRevision, compareChoices } from '../domain/revision.js';
const original = readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35), B=stretch(original,0.72);
const archiveA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
const archiveB=archiveDelivery({label:'B',ratio:.72,original,delivered:B});
function repl(start,mapFn){const len=mapFn.length ? 0:0; const vals=mapFn; const ch0=Int16Array.from(vals); const ch1=new Int16Array(vals.length); for(let i=0;i<vals.length;i++) ch1[i]=Math.round(original.channels[1][start+i]*32768); return {rate:original.rate,channels:[ch0,ch1].map(x=>{const f=new Float32Array(x.length);for(let j=0;j<x.length;j++)f[j]=x[j]/32768;return f;})};}
const S=320,L=10; // first A range start, footprint overlaps grain0/1 at output 320 (frame 320 grains 2)
const orig0=Array.from({length:L},(_,i)=>Math.round(original.channels[0][S+i]*32768));
// choose delta to make A output 320 deviate
const r1={start:S,length:L,replacements:[repl(S,orig0.map(v=>v+10))]};
const ticket=createRevisionTicket({original,deliveries:[archiveA,archiveB],ranges:[r1]});
// inspect A output 320 current pcm and effect on both
const aPcm=archiveA.pcm[0][320], bPcm=archiveB.pcm[0][320];
console.log('A pcm@320',aPcm,'B pcm@320',bPcm);
// mark A frame 320 to value >= aPcm+6, B unmarked must stay. Replacement +10 should pass A and change B.
const mk=createRevisionTicket({original,deliveries:[archiveA,archiveB],ranges:[r1],marks:[{delivery:0,frame:320,channel:0,min:aPcm+6,max:aPcm+200}]});
const res=findCommonPlan(mk);
console.log('mark-only-A status',res.status,res.message);
// print per-version feasibility
if(res.status==='conflict') console.log('feasible counts',res.feasiblePerDelivery.map(x=>x.count));
