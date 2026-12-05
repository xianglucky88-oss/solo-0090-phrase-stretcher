import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { archiveDelivery, createRevisionTicket, renderRevision } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:{audio:original,grains:[{output:0,nominal:0,start:0,score:null,window:38400}]}});
function rel(start,len,delta){const ch0=new Int16Array(len);for(let i=0;i<len;i++)ch0[i]=Math.round(original.channels[0][start+i]*32768)+delta;const ch1=new Int16Array(len);for(let i=0;i<len;i++)ch1[i]=Math.round(original.channels[1][start+i]*32768);return {rate:original.rate,channels:[ch0,ch1].map(x=>{const f=new Float32Array(x.length);for(let i=0;i<x.length;i++)f[i]=x[i]/32768;return f;})};}
const aB=archiveDelivery({label:'B',ratio:1.0,original,delivered:{audio:original,grains:[{output:0,nominal:0,start:0,score:null,window:38400}]}});
const t=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:320,length:10,replacements:[rel(320,10,10)]}],marks:[{delivery:0,frame:319,channel:0,min:-5000,max:5000}]});
try{const out=renderRevision(t,{choices:[1]});console.log('ok A@319',out.deliveries[0].pcm[0][319],'A@320',out.deliveries[0].pcm[0][320],'B@320',out.deliveries[1].pcm[0][320]);}catch(e){console.log('err',e.message);}
