import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35);
function q(v){return Math.min(32767,Math.max(-32768,Math.round(v*32768)));}
function frame(A,f){
  let acc=0,total=0;
  for(const g of A.grains){ if(f<g.output||f>=g.output+g.window)continue; const i=f-g.output; const w=windowWeights(g.window)[i]; total+=w; acc=Math.fround(acc+w*original.channels[0][g.start+i]); }
  return {q:q(Math.fround(acc/total)),acc,total};
}
// archived pcm computed by revision archive
import { archiveDelivery } from '../domain/revision.js';
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
for(const f of [319,320,321,329,330]) console.log('f',f,'calc',frame(A,f).q,'arch',aA.pcm[0][f]);
// replace source 320..329 +10
const d=10;
for(const f of [320,325,329,330]){
  let acc=0,total=0;
  for(const g of A.grains){ if(f<g.output||f>=g.output+g.window)continue; const i=f-g.output; const w=windowWeights(g.window)[i]; total+=w;
    const s=g.start+i; const sample = (s>=320&&s<330)? original.channels[0][s]+d/32768 : original.channels[0][s];
    acc=Math.fround(acc+w*sample);
  }
  console.log('replaced f',f,'q',q(Math.fround(acc/total)),'delta',q(Math.fround(acc/total))-aA.pcm[0][f]);
}
