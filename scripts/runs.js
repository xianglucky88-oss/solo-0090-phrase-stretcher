import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original=readWave(writeWave(sampleAudio()));
const A=stretch(original,1.35),B=stretch(original,.72);
function footList(r,s){const o=[];for(const g of r.grains)if(s>=g.start&&s<g.start+g.window)o.push({f:g.output+(s-g.start),g:g.output});return o;}
function at(r,f){return r.grains.filter(g=>f>=g.output&&f<g.output+g.window).length;}
// build per-s info
const runs=[];let cur=null;
for(let s=0;s<38400;s++){
  const fa=footList(A,s),fb=footList(B,s);
  const ok=fa.length===1&&fb.length===1&&at(A,fa[0].f)>1&&at(B,fb[0].f)>1;
  const info={s,fa:fa[0]?.f,fb:fb[0]?.f,ok};
  if(cur && ok && cur.ok && info.fa===cur.last.fa+1 && info.fb===cur.last.fb+1){ cur.last=info; cur.len++; }
  else { cur={start:info,last:info,len:ok?1:0,ok}; if(ok) runs.push(cur); }
}
const good=runs.filter(r=>r.len>=4).sort((a,b)=>b.len-a.len);
console.log('runs>=4:',good.length);
for(const r of good.slice(0,25)) console.log('s',r.start.s,'..',r.last.s,'len',r.len,'fA',r.start.fa,'..',r.last.fa,'fB',r.start.fb,'..',r.last.fb);
