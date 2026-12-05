import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
const original = readWave(writeWave(sampleAudio()));
const A = stretch(original, 1.35);
const B = stretch(original, 0.72);
// which source frames sit in overlap region of A?
let inOverlap=0, total=0;
for(let s=0;s<38400;s++){
  total++;
  const outs=A.grains.filter(g=>s>=g.start&&s<g.start+g.window);
  if(outs.length>1) inOverlap++;
}
console.log('source frames per grain overlap A',inOverlap,'/',total);
