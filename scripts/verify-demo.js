import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, renderRevision, frameProvenance, sameOriginal } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35),B=stretch(original,.72);
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
const aB=archiveDelivery({label:'B',ratio:.72,original,delivered:B});
// 1) mixed-original rejection: same length, different samples
const tampered=readWave(writeWave({rate:original.rate,channels:original.channels.map((c,cx)=>c.map((v,i)=>cx===0&&i===5?v+1e-3:v))}));
console.log('sameOriginal tampered', sameOriginal(original,tampered));
try{createRevisionTicket({original,tampered:true,deliveries:[aA],ranges:[{start:100,length:10,replacements:[{rate:original.rate,channels:original.channels.map(c=>c.slice(100,110))}]}]});console.log('no check?');}catch(e){console.log('ticket orig err',e.message);}
// fake archive from tampered
const aT=archiveDelivery({label:'T',ratio:1.35,original:tampered,delivered:stretch(tampered,1.35)});
try{createRevisionTicket({original,deliveries:[aA,aT],ranges:[{start:100,length:10,replacements:[{rate:original.rate,channels:original.channels.map(c=>c.slice(100,110))}]}]});console.log('MIX ALLOWED (bad)');}catch(e){console.log('mixed rejected:',e.message);}
