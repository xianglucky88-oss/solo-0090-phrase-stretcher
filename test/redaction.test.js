import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairProduct, precheckRedaction, CATEGORY, PRECHECK_CODE } from '../domain/redaction.js';
import { assignBedSegments, bruteForceAssign } from '../domain/bed-assign.js';
import { pcm16CodeFromFloat } from '../domain/pcm.js';

function audioFromCodes(rate, codes) {
  return { rate, channels: codes.map(c => Float32Array.from(c, v => v / 32768)) };
}

function optimizationFixture() {
  const rate = 8000, L = 2400, M = 1200;
  const src = [new Int16Array(L).fill(0), new Int16Array(L).fill(0)];
  src[0][299] = 1000; src[1][299] = -1000; src[0][360] = 2000; src[1][360] = -2000;
  src[0][699] = 3000; src[1][699] = -3000; src[0][820] = 4000; src[1][820] = -4000;
  src[0][1199] = 5000; src[1][1199] = -5000; src[0][1260] = 6000; src[1][1260] = -6000;
  const bed = [new Int16Array(M).fill(30000), new Int16Array(M).fill(-30000)];
  const anchor = (f, a, b) => { bed[0][f] = a; bed[1][f] = b; };
  anchor(100, 1000, -1000); anchor(159, 2000, -2000);
  anchor(150, 3000, -3000); anchor(269, 4000, -4000);
  anchor(300, 3000, -3000); anchor(419, 4000, -4000);
  anchor(200, 5000, -5000); anchor(259, 6000, -6000);
  anchor(440, 5000, -5000); anchor(499, 6000, -6000);
  return { rate, src, bed, marks: [[300, 360], [700, 820], [1200, 1260]] };
}

test('旁路直拷下标记区间即底音段，最优分配 SSE=0 且区间互不重叠', () => {
  const f = optimizationFixture();
  const result = repairProduct({
    source: audioFromCodes(f.rate, f.src),
    bed: audioFromCodes(f.rate, f.bed),
    bedCodes: f.bed, ratio: 1, marks: f.marks, keepWeightRatio: 0.5, seamLimit: 500,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.segments.map(s => s.bedStart), [100, 300, 200]);
  assert.equal(result.seamSse, 0);
  assert.ok(result.verification.passed);
  const brute = bruteForceAssign(result.segments, result.segments.map(s => s.candidates));
  const fast = assignBedSegments(result.segments, result.segments.map(s => s.candidates));
  assert.equal(fast.totalCost, brute.totalCost);
  assert.deepEqual(fast.assignments.map(a => a.start), brute.assignments.map(a => a.start));
});

test('比例阈值控制重合成：达标帧按允许源相对权重重算', () => {
  const rate = 8000, L = 2000, target = 2400, W4 = [
    Math.sin(Math.PI * 0.5 / 4) ** 2, Math.sin(Math.PI * 1.5 / 4) ** 2,
    Math.sin(Math.PI * 2.5 / 4) ** 2, Math.sin(Math.PI * 3.5 / 4) ** 2,
  ];
  const src = [new Int16Array(L), new Int16Array(L)];
  for (let f = 0; f < L; f++) { src[0][f] = ((f * 13) % 1200) - 600; src[1][f] = ((f * 7) % 1400) - 700; }
  const normal = [new Int16Array(target), new Int16Array(target)];
  for (let o = 0; o < target; o++) { normal[0][o] = ((o * 7) % 2000) - 1000; normal[1][o] = ((o * 11) % 1800) - 900; }
  const bedCodes = [new Int16Array(8).fill(1234), new Int16Array(8).fill(-1234)];
  const stretchResult = {
    audio: { rate, channels: normal.map(c => Float32Array.from(c, v => v / 32768)) },
    grains: [
      { output: 100, start: 500, window: 4 },
      { output: 101, start: 600, window: 4 },
      { output: 100, start: 700, window: 4 },
    ],
  };
  const base = {
    source: audioFromCodes(rate, src),
    bed: audioFromCodes(rate, bedCodes), bedCodes, ratio: 1.2,
    marks: [[501, 502]], stretchResult, seamLimit: 65535,
  };
  const ok = repairProduct({ ...base, keepWeightRatio: 0.5 });
  assert.equal(ok.categories[101], CATEGORY.RESYNTH);
  for (let c = 0; c < 2; c++) {
    const expected = pcm16CodeFromFloat(
      (W4[0] * src[c][600] / 32768 + W4[1] * src[c][701] / 32768) / (W4[0] + W4[1]));
    assert.equal(ok.codes[c][101], expected);
    assert.equal(ok.codes[c][100], normal[c][100]);
  }
  const blocked = repairProduct({ ...base, keepWeightRatio: 0.6 });
  assert.equal(blocked.categories[101], CATEGORY.BED);
});

test('两类预检失败码可区分且失败不放行', () => {
  const rate = 8000;
  const loud = [new Int16Array(2000).fill(24000), new Int16Array(2000).fill(24000)];
  const silence = [new Int16Array(1200), new Int16Array(1200)];
  const noPlace = precheckRedaction({
    source: audioFromCodes(rate, loud), bed: audioFromCodes(rate, silence), bedCodes: silence,
    ratio: 1, marks: [[800, 1000]], keepWeightRatio: 0.5, seamLimit: 500,
  });
  assert.equal(noPlace.ok, false);
  assert.equal(noPlace.code, PRECHECK_CODE.BED_NO_PLACEMENT);

  const flat = [new Int16Array(4000).fill(1000), new Int16Array(4000).fill(-1000)];
  const shortBed = [new Int16Array(960).fill(500), new Int16Array(960).fill(-500)];
  const conflict = precheckRedaction({
    source: audioFromCodes(rate, flat), bed: audioFromCodes(rate, shortBed), bedCodes: shortBed,
    ratio: 1, marks: [[500, 1000], [2000, 2500]], keepWeightRatio: 0.5, seamLimit: 65535,
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, PRECHECK_CODE.BED_OVERLAP_CONFLICT);
});
