import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery } from '../domain/revision.js';
import { windowWeights } from '../domain/windows.js';
const original = readWave(writeWave(sampleAudio()));
const a = stretch(original, 1.35);
const d=archiveDelivery({label:'A',ratio:1.35,original,delivered:a});
console.log('archive grain 0',JSON.stringify(d.grains[0]));
console.log('pcm20',d.pcm[0][20],'orig sample',original.channels[0][20]);
let parts=[],total=0;
const f=20;
for(const g of d.grains){ if(f<g.output||f>=g.output+g.window)continue; const i=f-g.output, w=windowWeights(g.window)[i]; total+=w; parts.push({g,i,w}); }
console.log('parts',parts.length,'total',total);
let acc=0;for(const p of parts) acc=Math.fround(acc+p.w*original.channels[0][p.g.start+p.i]);
console.log('acc',acc,'q',Math.round(Math.fround(acc/total)*32768));
console.log('d.pcm grain0 win',d.grains[0].window,d.grains[0].start,d.grains[0].output);
