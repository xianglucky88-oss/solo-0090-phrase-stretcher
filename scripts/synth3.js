import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, renderRevision, frameProvenance } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:{audio:original,grains:[{output:0,nominal:0,start:0,score:null,window:38400}]}});
console.log('aA',aA.frames,aA.pcm[0][320]);
function rel(start,len,delta){const ch0=new Int16Array(len);for(let i=0;i<len;i++)ch0[i]=Math.round(original.channels[0][start+i]*32768)+delta;const ch1=new Int16Array(len);for(let i=0;i<len;i++)ch1[i]=Math.round(original.channels[1][start+i]*32768);return {rate:original.rate,channels:[ch0,ch1].map(x=>{const f=new Float32Array(x.length);for(let i=0;i<x.length;i++)f[i]=x[i]/32768;return f;})};}
const aB=archiveDelivery({label:'B',ratio:1.0,original,delivered:{audio:original,grains:[{output:0,nominal:0,start:0,score:null,window:38400}]}});
const t=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:320,length:10,replacements:[rel(320,10,10)]}],marks:[{delivery:0,frame:320,channel:0,min:2252,max:2500}]});
const res=findCommonPlan(t);
console.log(res.status,res.message);
if(res.status==='common'){const out=renderRevision(t,res.plan);console.log('A@320',out.deliveries[0].pcm[0][320],'B@320',out.deliveries[1].pcm[0][320]);}
