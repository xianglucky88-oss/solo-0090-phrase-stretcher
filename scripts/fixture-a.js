import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave, } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan } from '../domain/revision.js';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';

const original = readWave(writeWave(sampleAudio()));
const a = stretch(original, 1.35);
const b = stretch(original, 0.72);
const archiveA = archiveDelivery({ label: '版 A（1.35 倍）', ratio: 1.35, original, delivered: a });
const archiveB = archiveDelivery({ label: '版 B（0.72 倍）', ratio: 0.72, original, delivered: b });

console.log('A frames', archiveA.frames, 'B frames', archiveB.frames);

await mkdir('/workspace/out/fixture', { recursive: true });
await writeFile('/workspace/out/fixture/源原录.wav', Buffer.from(writeWave(original)));
await writeFile('/workspace/out/fixture/交片A-1.35倍.wav', Buffer.from(writeWave(a.audio)));
await writeFile('/workspace/out/fixture/交片B-0.72倍.wav', Buffer.from(writeWave(b.audio)));

// Find a good cross-seam mark candidate: a frame in each delivery where two windows mix
function seams(delivered, delivery) {
  const out = [];
  for (let f = 0; f < delivered.audio.channels[0].length; f++) {
    const parts = delivered.grains.filter(g => f >= g.output && f < g.output + g.window);
    if (parts.length > 1) out.push(f);
  }
  return out;
}
console.log('A seam frames', seams(a).length, 'B seam frames', seams(b).length);
const aSeam = seams(a)[10], bSeam = seams(b)[10];
console.log('sample seam A', aSeam, 'B', bSeam);
