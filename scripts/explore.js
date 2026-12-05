import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { windowWeights } from '../domain/windows.js';

const source = readWave(writeWave(sampleAudio()));
const va = stretch(source, 1.35).audio;
const vb = stretch(source, 0.72).audio;

function deps(result) {
  const win = result.grains[0].window;
  const weights = windowWeights(win);
  const frames = result.audio.channels[0].length;
  const map = new Map(); // output frame -> array of {s,w,g}
  for (const g of result.grains) {
    for (let i = 0; i < g.window; i++) {
      const f = g.output + i;
      if (f >= frames) continue;
      const s = g.start + i;
      if (!map.has(f)) map.set(f, []);
      map.get(f).push({ s, w: weights[i], g: g.output });
    }
  }
  return map;
}
const da = deps(stretch(source, 1.35));
const db = deps(stretch(source, 0.72));

// Build reverse map source frame -> affected outputs per version
function reverse(dmap, len) {
  const rev = new Map();
  for (const [f, arr] of dmap) for (const d of arr) {
    if (!rev.has(d.s)) rev.set(d.s, []);
    rev.get(d.s).push({ f, w: d.w, g: d.g });
  }
  return rev;
}
const ra = reverse(da), rb = reverse(db);

console.log('source frames', source.channels[0].length, 'A out', va.channels[0].length, 'B out', vb.channels[0].length);
console.log('grain counts', da.size, db.size);

// Look for source frames where both versions affected, small counts
let both = [];
for (const [s, fa] of ra) {
  const fb = rb.get(s);
  if (fb) both.push({ s, fa, fb });
}
both.sort((x, y) => (x.fa.length + x.fb.length) - (y.fa.length + y.fb.length));
console.log('both candidates', both.length);
for (const c of both.slice(0, 12)) {
  console.log('s', c.s, 'A', c.fa.map(x => `${x.f}@${x.g}`).join(','), 'B', c.fb.map(x => `${x.f}@${x.g}`).join(','));
}
// Multi-grain outputs (seam mixing)
let multi = 0;
for (const [f, arr] of da) if (arr.length > 1) multi++;
console.log('A multi-grain outputs', multi, '/', da.size);
let multiB = 0;
for (const [f, arr] of db) if (arr.length > 1) multiB++;
console.log('B multi-grain outputs', multiB, '/', db.size);
