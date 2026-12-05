import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';
import { encodeInterleaved } from '../domain/pcm.js';
const original = readWave(writeWave(sampleAudio()));
const a = stretch(original, 1.35);
// Compare stretch() float output vs a naive float computed from grains
function naive(delivered){
  const {channels}=original;
  const out=delivered.audio.channels.map(c=>new Float32Array(c.length));
  for(let f=0;f<out[0].length;f++){
    let parts=[],total=0;
    for(const g of delivered.grains){ if(f<g.output||f>=g.output+g.window)continue; const i=f-g.output, w=windowWeights(g.window)[i]; total+=w; parts.push({g,i,w}); }
    for(let c=0;c<out.length;c++){
      let acc=0;
      for(const p of parts) acc+=p.w*channels[c][p.g.start+p.i];
      out[c][f]=acc/total;
    }
  }
  return out;
}
const nv=naive(a);
let maxdiff=0;
for(let c=0;c<nv.length;c++)for(let f=0;f<nv[c].length;f++) maxdiff=Math.max(maxdiff,Math.abs(nv[c][f]-a.audio.channels[c][f]));
console.log('stretch vs naive maxdiff',maxdiff);
// compare PCM16 at frame 20
const q=x=>Math.min(32767,Math.max(-32768,Math.round(x*32768)));
for(let f=0;f<40;f++) console.log(f, q(naive(a)[0][f]), q(a.audio.channels[0][f]), a.audio.channels[0][f]);
