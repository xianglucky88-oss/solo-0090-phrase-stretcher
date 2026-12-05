import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, frameProvenance } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35), B=stretch(original,.72);
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
const aB=archiveDelivery({label:'B',ratio:.72,original,delivered:B});
const S=1629,L=40,D=10;
function repl(delta){const ch0=new Int16Array(L);for(let i=0;i<L;i++)ch0[i]=Math.max(-32768,Math.min(32767,Math.round(original.channels[0][S+i]*32768)+delta));const ch1=new Int16Array(L);for(let i=0;i<L;i++)ch1[i]=Math.round(original.channels[1][S+i]*32768);return {rate:original.rate,channels:[ch0,ch1].map(x=>{const f=new Float32Array(L);for(let i=0;i<L;i++)f[i]=x[i]/32768;return f;})};}
// affected outputs for each version
function affected(grains,start,len){const set=new Set();for(const g of grains)for(let i=0;i<g.window;i++){const s=g.start+i;if(s>=start&&s<start+len){const o=g.output+i;set.add(o);}}return [...set].sort((a,b)=>a-b);}
const affA=affected(A.grains,S,L), affB=affected(B.grains,S,L);
console.log('A affected',affA.length,affA[0],affA.at(-1),'B',affB.length,affB[0],affB.at(-1));
// provenance values with choice 1
const ticket0=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:S,length:L,replacements:[repl(D)]}],marks:[]});
const valsA=affA.map(f=>frameProvenance(ticket0,{choices:[1]},0,f).pcm);
const valsB=affB.map(f=>frameProvenance(ticket0,{choices:[1]},1,f).pcm);
// check unchanged outside? compare archives
let diffA=0,diffB=0;
for(const f of affA){ if(valsA[affA.indexOf(f)][0]!==aA.pcm[0][f]) diffA++; }
console.log('A changed ch0 count',diffA,'of',affA.length,'B changed',affB.filter((f,i)=>valsB[i][0]!==aB.pcm[0][f]).length,'of',affB.length);
// Common: mark both versions all affected frames channel0 with exact revised value
const marksCommon=[];
affA.forEach((f,i)=>marksCommon.push({delivery:0,frame:f,channel:0,min:valsA[i][0],max:valsA[i][0]}));
affB.forEach((f,i)=>marksCommon.push({delivery:1,frame:f,channel:0,min:valsB[i][0],max:valsB[i][0]}));
const tCommon=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:S,length:L,replacements:[repl(D)]}],marks:marksCommon});
const rc=findCommonPlan(tCommon);
console.log('common',rc.status,rc.message,rc.plan?.choices);
// Conflict: only A marks
const tConflict=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:S,length:L,replacements:[repl(D)]}],marks:marksCommon.filter(m=>m.delivery===0)});
const rk=findCommonPlan(tConflict);
console.log('conflict',rk.status,rk.message,rk.feasiblePerDelivery.map(x=>x.count));
// Version failure: A mark outside any range
const baseFrame=1000; const basePcm=aA.pcm[0][baseFrame];
const tFail=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:S,length:L,replacements:[repl(D)]}],marks:[{delivery:0,frame:baseFrame,channel:0,min:basePcm+5,max:basePcm+50}]});
const rf=findCommonPlan(tFail);
console.log('fail',rf.status,rf.message,rf.failingDeliveries);
