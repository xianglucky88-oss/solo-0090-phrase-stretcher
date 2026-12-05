import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, renderRevision } from '../domain/revision.js';
const original = readWave(writeWave(sampleAudio()));
const a = stretch(original, 1.35);
const b = stretch(original, 0.72);
const archiveA = archiveDelivery({label:'A',ratio:1.35,original,delivered:a});
const archiveB = archiveDelivery({label:'B',ratio:.72,original,delivered:b});
// Recreate from archived contributions and compare every output sample to archived PCM.
import { windowWeights } from '../domain/windows.js';
function recompute(delivery){
  const pcm=delivery.pcm.map(c=>c.slice());
  for(let f=0;f<delivery.frames;f++){
    let parts=[],total=0;
    for(const g of delivery.grains){
      if(f<g.output||f>=g.output+g.window)continue;
      const i=f-g.output, w=windowWeights(g.window)[i]; total+=w;
      parts.push({g,i,w});
    }
    for(let c=0;c<delivery.channels;c++){
      let acc=0;
      for(const p of parts) acc=Math.fround(acc+p.w*original.channels[c][p.g.start+p.i]);
      pcm[c][f]=Math.min(32767,Math.max(-32768,Math.round(Math.fround(acc/total)*32768)));
    }
  }
  return pcm;
}
for(const [name,d] of [['A',archiveA],['B',archiveB]]){
  const calc=recompute(d); let bad=0, first=null;
  for(let c=0;c<d.channels;c++)for(let f=0;f<d.frames;f++) if(calc[c][f]!==d.pcm[c][f]){bad++; if(!first)first={c,f:calc[c][f],a:d.pcm[c][f]};}
  console.log(name,'mismatches',bad,first);
}
