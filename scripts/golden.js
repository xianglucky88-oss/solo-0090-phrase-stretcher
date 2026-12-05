import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, renderRevision, findCommonPlan } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35),B=stretch(original,.72);
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:A});
const aB=archiveDelivery({label:'B',ratio:.72,original,delivered:B});
const S=1629,L=40,D=10;
function repl(delta){const c0=new Int16Array(L);for(let i=0;i<L;i++)c0[i]=Math.max(-32768,Math.min(32767,Math.round(original.channels[0][S+i]*32768)+delta));const c1=new Int16Array(L);for(let i=0;i<L;i++)c1[i]=Math.round(original.channels[1][S+i]*32768);return {rate:original.rate,channels:[c0,c1].map(x=>{const f=new Float32Array(L);for(let i=0;i<L;i++)f[i]=x[i]/32768;return f;})};}
function affected(grains,start,len){const set=new Set();for(const g of grains)for(let i=0;i<g.window;i++){const s=g.start+i;if(s>=start&&s<start+len)set.add(g.output+i);}return [...set].sort((a,b)=>a-b);}
const affA=affected(A.grains,S,L), affB=affected(B.grains,S,L);
const t=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:S,length:L,replacements:[repl(D)]}],marks:[]});
const plan={choices:[1]};
// check identity rule: unmarked change anywhere -> evaluate pass? findCommonPlan says? 
const res=findCommonPlan(t);
console.log('unmarked replacement => status',res.status,'(should be version-failure or conflict, not common)');
// now mark every affected frame in both with exact revised values so common passes
const valsA=affA.map(f=>frameProv(t,0,f)), valsB=affB.map(f=>frameProv(t,1,f));
function frameProv(tt,di,f){ // use exported provenance
  return null;
}
import { frameProvenance } from '../domain/revision.js';
const pvA=affA.map(f=>frameProvenance(t,plan,0,f).pcm[0]);
const pvB=affB.map(f=>frameProvenance(t,plan,1,f).pcm[0]);
const marks=[...affA.map((f,i)=>({delivery:0,frame:f,channel:0,min:pvA[i],max:pvA[i]})),...affB.map((f,i)=>({delivery:1,frame:f,channel:0,min:pvB[i],max:pvB[i]}))];
const tc=createRevisionTicket({original,deliveries:[aA,aB],ranges:[{start:S,length:L,replacements:[repl(D)]}],marks});
console.log('marked =>',findCommonPlan(tc).status);
// render and verify original changed only in range
const out=renderRevision(tc,{choices:[1]});
let origDiff=0; for(let c=0;c<2;c++)for(let i=0;i<38400;i++){ if(i>=S&&i<S+L)continue; if(Math.round(out.original.channels[c][i]*32768)!==Math.round(original.channels[c][i]*32768)) origDiff++; }
console.log('original unchanged outside range:',origDiff===0);
// archived deliveries unchanged outside changed sets
let adiff=0; for(const f of Array.from({length:A.audio.channels[0].length},(_,i)=>i)) { if(affA.includes(f))continue; if(out.deliveries[0].pcm[0][f]!==aA.pcm[0][f]) adiff++; }
let bdiff=0; for(let f=0;f<B.audio.channels[0].length;f++){ if(affB.includes(f))continue; if(out.deliveries[1].pcm[0][f]!==aB.pcm[0][f]) bdiff++; }
console.log('deliveries unchanged outside:',adiff,bdiff);
