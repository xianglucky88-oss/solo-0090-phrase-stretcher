import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';

const original = readWave(writeWave(sampleAudio()));
const a = stretch(original, 1.35);
const b = stretch(original, 0.72);

function parts(grainList, frame) {
  const out = [];
  let total = 0;
  for (const g of grainList) {
    if (frame < g.output || frame >= g.output + g.window) continue;
    const i = frame - g.output;
    const w = windowWeights(g.window)[i];
    total += w;
    out.push({ s: g.start + i, w, g: g.output, win: g.window });
  }
  return { out, total };
}
for (const [name, r] of [['A', a], ['B', b]]) {
  for (const f of [330, 1000, 2000, 5000, 10000]) {
    const p = parts(r.grains, f);
    console.log(name, 'frame', f, 'grains', r.grains.filter(g => f >= g.output && f < g.output + g.window).map(g => g.output), 'parts', p.out.map(x => `${x.s}:${(x.w / p.total).toFixed(4)}`).join(' '), 'total', p.total.toFixed(4));
  }
}
