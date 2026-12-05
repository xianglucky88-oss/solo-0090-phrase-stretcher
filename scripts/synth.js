import { archiveDelivery, createRevisionTicket, findCommonPlan, frameProvenance, renderRevision } from '../domain/revision.js';
import { windowWeights } from '../domain/windows.js';
const rate=8000, frames=800;
const ch=new Float32Array(frames);
for(let i=0;i<frames;i++){ const v=Math.round(12000*Math.sin(2*Math.PI*80*i/rate)+4000*Math.sin(2*Math.PI*240*i/rate)); ch[i]=v/32768; }
const original={rate,channels:[ch]};
function mixGrains(audio, grains, outFrames){
  const acc=new Float32Array(outFrames); const total=new Float64Array(outFrames);
  for(const g of grains){const w=windowWeights(g.window);for(let i=0;i<g.window;i++){const o=g.output+i;if(o>=outFrames)continue;total[o]+=w[i];acc[o]=Math.fround(acc[o]+Math.fround(w[i]*audio.channels[0][g.start+i]));}}
  const out=new Float32Array(outFrames);for(let i=0;i<outFrames;i++)out[i]=total[i]>0?acc[i]/total[i]:0;
  return {rate:audio.rate,channels:[out]};
}
const grainsA=[{output:0,nominal:0,start:0,score:null,window:500},{output:300,nominal:300,start:300,score:null,window:500}];
const grainsB=[{output:0,nominal:0,start:0,score:null,window:400},{output:200,nominal:200,start:300,score:null,window:400}];
const audioA=mixGrains(original,grainsA,800);
const audioB=mixGrains(original,grainsB,600);
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:{audio:audioA,grains:grainsA}});
const aB=archiveDelivery({label:'B',ratio:.72,original,delivered:{audio:audioB,grains:grainsB}});
// verify archive pcm matches mix
function cmp(d,audio){let n=0;for(let i=0;i<d.frames;i++){const q=Math.min(32767,Math.max(-32768,Math.round(audio.channels[0][i]*32768)));if(q!==d.pcm[0][i])n++;}return n;}
console.log('A mismatch',cmp(aA,audioA),'B',cmp(aB,audioB));
// usage
function usage(g){const u=new Map();for(const gr of g)for(let i=0;i<gr.window;i++){const s=gr.start+i,o=gr.output+i;if(o<800){if(!u.has(s))u.set(s,[]);u.get(s).push(o);}}return u;}
const uA=usage(grainsA),uB=usage(grainsB);
for(const s of [349,350,351,600,0]) console.log('s',s,'A',uA.get(s),'B',uB.get(s));
function parts(grains,f){const arr=[];let total=0;for(const g of grains)if(f>=g.output&&f<g.output+g.window){const i=f-g.output,w=windowWeights(g.window)[i];total+=w;arr.push({s:g.start+i,w});}return{arr,total};}
for(const [name,grains,uf] of [['A',grainsA,800],['B',grainsB,600]]) for(const f of [250,350,500,600,700]){const p=parts(grains,f);console.log(name,f,'pcm',a(name==='A'?aA:aB).pcm[0][f],'parts',p.arr.map(x=>`${x.s}@${(x.w/p.total).toFixed(3)}`).join(' '));}
function a(x){return x;}
console.log('orig pcm 350',Math.round(original.channels[0][350]*32768),'600',Math.round(original.channels[0][600]*32768));
