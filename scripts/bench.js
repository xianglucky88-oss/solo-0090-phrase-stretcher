import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35),B=stretch(original,.72);
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
const aB=archiveDelivery({label:'B',ratio:.72,original,delivered:B});
function repl(start,len,d){const c0=new Int16Array(len);for(let i=0;i<len;i++)c0[i]=Math.round(original.channels[0][start+i]*32768)+d;const c1=new Int16Array(len);for(let i=0;i<len;i++)c1[i]=Math.round(original.channels[1][start+i]*32768);return {rate:original.rate,channels:[c0,c1].map(x=>{const f=new Float32Array(len);for(let i=0;i<len;i++)f[i]=x[i]/32768;return f;})};}
const ranges=[];
for(let k=0;k<8;k++) ranges.push({start:1000+k*2000,length:100,replacements:[repl(1000+k*2000,100,5),repl(1000+k*2000,100,-5)]});
const t=createRevisionTicket({original,deliveries:[aA,aB],ranges,marks:[]});
const t0=performance.now();
const res=findCommonPlan(t);
console.log('status',res.status,'ms',(performance.now()-t0).toFixed(0));
