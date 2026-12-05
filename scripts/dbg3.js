import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, frameProvenance } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35), B=stretch(original,.72);
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
const aB=archiveDelivery({label:'B',ratio:.72,original,delivered:B});
const d=10;
const ch0=new Int16Array(10); for(let i=0;i<10;i++)ch0[i]=Math.round(original.channels[0][320+i]*32768)+d;
const ch1=new Int16Array(10); for(let i=0;i<10;i++)ch1[i]=Math.round(original.channels[1][320+i]*32768);
const rep={rate:original.rate,channels:[ch0,ch1].map(x=>{const f=new Float32Array(x.length);for(let j=0;j<x.length;j++)f[j]=x[j]/32768;return f;})};
const ticket=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:320,length:10,replacements:[rep]}],marks:[{delivery:0,frame:320,channel:0,min:2252,max:2500}]});
// Import internal evaluate via any export? Not exported. Reimplement quickly using provenance & changed.
console.log('marks', ticket.marks);
