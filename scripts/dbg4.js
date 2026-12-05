import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket } from '../domain/revision.js';
import { windowWeights } from '../domain/windows.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35);
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
const grains=A.grains.filter(g=>320>=g.output&&320<g.output+g.window);
console.log('grains at 320',grains.map(g=>({o:g.output,s:g.start,w:g.window})));
let total=0,acc=0;
for(const g of grains){const i=320-g.output;const w=windowWeights(g.window)[i];total+=w;acc=Math.fround(acc+w*original.channels[0][g.start+i]);}
console.log('calc',Math.round(Math.fround(acc/total)*32768),'arch',aA.pcm[0][320]);
console.log('windowWeights(640)[640]?',windowWeights(640).length, windowWeights(640)[639]);
console.log('grain i values', grains.map(g=>({i:320-g.output,w:windowWeights(g.window)[320-g.output]})));
