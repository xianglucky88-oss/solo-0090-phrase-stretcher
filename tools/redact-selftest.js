/**
 * 红action 流水线自检：
 *   node tools/redact-selftest.js
 * 覆盖：证据重建与正常码值一致性、权重比例阈值与剩余源重合成公式、
 *       极轻权重污染、三段底音分配的暴力最优对照、两类预检失败码、
 *       CLI 端到端写件与回读。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeWave, writeWaveCodes } from '../domain/wav-write.js';
import { readWaveCodes } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { sampleAudio } from '../domain/sample.js';
import { quantizeCodes, pcm16CodeFromFloat } from '../domain/pcm.js';
import { buildFrameEvidence } from '../domain/frame-evidence.js';
import { repairProduct, precheckRedaction, CATEGORY, PRECHECK_CODE } from '../domain/redaction.js';
import { assignBedSegments, bruteForceAssign } from '../domain/bed-assign.js';
import { parseMarksInput } from '../domain/marks.js';

const root = resolve(fileURLToPath(import.meta.url), '../../');
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (error) { console.error(`  ✗ ${name}\n    ${error.stack ?? error.message}`); process.exitCode = 1; }
}
const codesToAudio = ({ rate = 8000, channels }) => ({ rate, channels: channels.map(c => Float32Array.from(c, v => v / 32768)) });
const wavBuffer = (rate, codeChannels) =>
  Buffer.from(writeWave({ rate, channels: codeChannels.map(c => Float32Array.from(c, v => v / 32768)) }));
const readWavFile = path => {
  const buffer = readFileSync(path);
  return readWaveCodes(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
};

console.log('1. 伸缩证据重建与正常成品码值');
test('真实 stretch(1.35) 的逐帧贡献与窗权重完全一致', () => {
  const source = sampleAudio(16000);
  const result = stretch(source, 1.35);
  const target = result.audio.channels[0].length;
  const evidence = buildFrameEvidence(result, target, false);
  assert.equal(evidence.terms.length, target);
  for (const grain of result.grains) {
    const W = grain.window;
    for (let k = 0; k < W; k++) {
      const o = grain.output + k;
      const term = evidence.terms[o].find(t => t.source === grain.start + k && Math.abs(t.weight - Math.sin(Math.PI * (k + 0.5) / W) ** 2) < 1e-15);
      assert.ok(term, `输出帧 ${o} 缺少 grain ${grain.output} 的贡献`);
    }
  }
  const normal = quantizeCodes(result.audio.channels);
  const back = readWaveCodes(writeWave({ rate: source.rate, channels: result.audio.channels }));
  for (let c = 0; c < 2; c++) for (let o = 0; o < target; o++) assert.equal(back.codes[c][o], normal[c][o]);
});
test('1 倍旁路证据为恒等权重 1', () => {
  const source = sampleAudio(16000);
  const result = stretch(source, 1);
  const ev = buildFrameEvidence(result, source.channels[0].length, true);
  for (let o = 0; o < 100; o++) assert.deepEqual(ev.terms[o], [{ source: o, weight: 1 }]);
});
test('parseMarksInput 支持数组/文本/对象', () => {
  assert.deepEqual(parseMarksInput('100-200\n[300, 400] # 名\n500，600'), [[100, 200], [300, 400], [500, 600]]);
  assert.throws(() => parseMarksInput('abc'));
});

console.log('2. 阈值判定、重合成公式与原样保留（构造合成窗证据）');
function syntheticUnitJob(keepRatio) {
  const rate = 8000, L = 2000, target = 2400;
  const src0 = new Int16Array(L), src1 = new Int16Array(L);
  for (let f = 0; f < L; f++) { src0[f] = ((f * 13) % 1200) - 600; src1[f] = ((f * 7) % 1400) - 700; }
  const normal0 = new Int16Array(target), normal1 = new Int16Array(target);
  for (let o = 0; o < target; o++) { normal0[o] = ((o * 7) % 2000) - 1000; normal1[o] = ((o * 11) % 1800) - 900; }
  const w = [Math.sin(Math.PI * 0.5 / 4) ** 2, Math.sin(Math.PI * 1.5 / 4) ** 2, Math.sin(Math.PI * 2.5 / 4) ** 2, Math.sin(Math.PI * 3.5 / 4) ** 2];
  const stretchResult = {
    audio: { rate, channels: [Float32Array.from(normal0, v => v / 32768), Float32Array.from(normal1, v => v / 32768)] },
    grains: [
      { output: 100, nominal: 100, start: 500, score: 1, window: 4 }, // o101: src501 w1（标记）
      { output: 101, nominal: 101, start: 600, score: 1, window: 4 }, // o101 k0: src600 w0（允许）
      { output: 100, nominal: 100, start: 700, score: 1, window: 4 }, // o101 k1: src701 w1（允许）
    ],
  };
  const bedCodes = [new Int16Array(8).fill(1234), new Int16Array(8).fill(-1234)];
  return {
    input: {
      source: { rate, channels: [Float32Array.from(src0, v => v / 32768), Float32Array.from(src1, v => v / 32768)] },
      bed: { rate, channels: bedCodes.map(c => Float32Array.from(c, v => v / 32768)) },
      bedCodes, ratio: 1.2, marks: [[501, 502]], keepWeightRatio: keepRatio, seamLimit: 65535, stretchResult,
    },
    normalCodes: [normal0, normal1], srcCodes: [src0, src1], weights: w,
  };
}
test('比例达标：受影响帧只用允许源帧按原相对权重重合成；未受影响帧码值不变', () => {
  const { input, normalCodes, srcCodes, weights: w } = syntheticUnitJob(0.5);
  const result = repairProduct(input);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.categories[100], CATEGORY.KEEP);
  assert.equal(result.categories[102], CATEGORY.KEEP);
  assert.equal(result.categories[101], CATEGORY.RESYNTH);
  for (let c = 0; c < 2; c++) {
    assert.equal(result.codes[c][100], normalCodes[c][100]);
    assert.equal(result.codes[c][102], normalCodes[c][102]);
    const expected = pcm16CodeFromFloat(
      (w[0] * (srcCodes[c][600] / 32768) + w[1] * (srcCodes[c][701] / 32768)) / (w[0] + w[1]));
    assert.equal(result.codes[c][101], expected);
  }
  assert.equal(result.categoryCounts.resynth, 1);
});
test('比例不达标：同一帧转为底音替换段并写入底音码值', () => {
  const { input } = syntheticUnitJob(0.6);
  const result = repairProduct(input);
  assert.equal(result.ok, true);
  assert.equal(result.categories[101], CATEGORY.BED);
  assert.equal(result.segments.length, 1);
  const seg = result.segments[0];
  assert.equal(seg.outputStart, 101); assert.equal(seg.outputEnd, 102);
  const start = seg.bedStart;
  for (let c = 0; c < 2; c++) assert.equal(result.codes[c][101], input.bedCodes[c][start]);
  assert.ok(result.verification.passed);
});
test('标记帧权重再小（窗边缘约 6e-6）只要非零即受影响', () => {
  const rate = 8000, L = 2000, target = 2400, W = 640;
  const zero = () => new Float32Array(L);
  const normal = [new Float32Array(target), new Float32Array(target)];
  const grain = { output: 0, nominal: 0, start: 0, score: null, window: W };
  const bedCodes = [new Int16Array(960), new Int16Array(960)];
  const result = repairProduct({
    source: { rate, channels: [zero(), zero()] },
    bed: { rate, channels: bedCodes.map(c => Float32Array.from(c, v => v / 32768)) },
    bedCodes, ratio: 1.2, marks: [[0, 1]], keepWeightRatio: 0, seamLimit: 65535,
    stretchResult: { audio: { rate, channels: normal }, grains: [grain] },
  });
  assert.equal(result.ok, true);
  assert.equal(result.categories[0], CATEGORY.BED);
  assert.ok(result.frameInfo[0].totalWeight < 1e-4 && result.frameInfo[0].totalWeight > 0);
});

console.log('3. 端到端旁路三替换段 + 全局最优分配（对暴力枚举）');
function buildOptimizationJob() {
  const rate = 8000, L = 2400, M = 1200;
  const src = [new Int16Array(L).fill(0), new Int16Array(L).fill(0)];
  // 每段两侧实际存在的邻居码值（旁路下即原录码值）
  const neighbors = {
    A: { left: [1000, -1000], right: [2000, -2000], mark: [300, 360] },
    B: { left: [3000, -3000], right: [4000, -4000], mark: [700, 820] },
    C: { left: [5000, -5000], right: [6000, -6000], mark: [1200, 1260] },
  };
  for (const key of Object.keys(neighbors)) {
    const n = neighbors[key];
    src[0][n.mark[0] - 1] = n.left[0]; src[1][n.mark[0] - 1] = n.left[1];
    src[0][n.mark[1]] = n.right[0]; src[1][n.mark[1]] = n.right[1];
  }
  // 底音：全为远距离填充码，仅在锚点帧写入与邻居匹配的边缘码。
  const bed = [new Int16Array(M).fill(30000), new Int16Array(M).fill(-30000)];
  const anchor = (f, v0, v1) => { bed[0][f] = v0; bed[1][f] = v1; };
  anchor(100, 1000, -1000); anchor(159, 2000, -2000);   // A 零代价 s=100 [100,160)
  anchor(400, 1200, -1200); anchor(459, 1800, -1800);   // A 次优 s=400 代价 160000
  anchor(150, 3000, -3000); anchor(269, 4000, -4000);    // B 零代价 s=150 [150,270)
  anchor(300, 3000, -3000); anchor(419, 4000, -4000);    // B 零代价 s=300 [300,420)
  anchor(200, 5000, -5000); anchor(259, 6000, -6000);    // C 零代价 s=200 [200,260)
  anchor(440, 5000, -5000); anchor(499, 6000, -6000);     // C 零代价 s=440 [440,500)
  const marks = [neighbors.A.mark, neighbors.B.mark, neighbors.C.mark];
  return { rate, src, bed, marks, neighbors };
}
test('求解器选出全局 SSE 最小且字典序确定的互不重叠分配', () => {
  const job = buildOptimizationJob();
  const result = repairProduct({
    source: codesToAudio({ rate: job.rate, channels: job.src }),
    bed: codesToAudio({ rate: job.rate, channels: job.bed }),
    bedCodes: job.bed, ratio: 1, marks: job.marks, keepWeightRatio: 0.5, seamLimit: 500,
  });
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(result.segments.map(s => [s.id, s.outputStart, s.outputEnd, s.length]),
    [[0, 300, 360, 60], [1, 700, 820, 120], [2, 1200, 1260, 60]]);
  assert.deepEqual(result.segments.map(s => s.bedStart), [100, 300, 200]);
  assert.equal(result.seamSse, 0);
  assert.ok(result.verification.passed, result.verification.errors.join(';'));
  // 与暴力枚举全部候选组合对照
  const lists = result.segments.map(s => s.candidates);
  const brute = bruteForceAssign(result.segments, lists);
  const fast = assignBedSegments(result.segments, lists);
  assert.equal(fast.totalCost, brute.totalCost);
  assert.deepEqual(fast.assignments.map(a => a.start), brute.assignments.map(a => a.start));
  assert.equal(brute.totalCost, 0);
  // 成品码值：保留帧逐码等于正常成品（旁路=原录），底音帧逐码等于所分配底音区间
  for (const s of result.segments) {
    for (let k = 0; k < s.length; k++) {
      for (let c = 0; c < 2; c++) {
        assert.equal(result.codes[c][s.outputStart + k], job.bed[c][s.bedStart + k]);
      }
    }
    const left = result.codes.map(ch => ch[s.outputStart - 1]);
    const right = result.codes.map(ch => ch[s.outputEnd]);
    assert.deepEqual(left, [job.neighbors[['A', 'B', 'C'][s.id]].left[0], job.neighbors[['A', 'B', 'C'][s.id]].left[1]]);
    assert.deepEqual(right, [job.neighbors[['A', 'B', 'C'][s.id]].right[0], job.neighbors[['A', 'B', 'C'][s.id]].right[1]]);
  }
  // 三类位置都存在且可从报告区分
  assert.ok(result.report.regions.keep.length > 0);
  assert.equal(result.report.regions.bed.length, 3);
  assert.equal(result.categoryCounts.bed, 240);
  assert.equal(result.categoryCounts.keep, 2160);
});

console.log('4. 预检两类失败必须区分');
test('底音无处可接 -> BED_NO_PLACEMENT（接缝上限下无候选）', () => {
  const rate = 8000, L = 2000;
  const src = [new Int16Array(L).fill(24000), new Int16Array(L).fill(24000)];
  const bed = [new Int16Array(1200), new Int16Array(1200)]; // 全静音
  const pre = precheckRedaction({
    source: codesToAudio({ rate, channels: src }), bed: codesToAudio({ rate, channels: bed }),
    bedCodes: bed, ratio: 1, marks: [[800, 1000]], keepWeightRatio: 0.5, seamLimit: 500,
  });
  assert.equal(pre.ok, false);
  assert.equal(pre.code, PRECHECK_CODE.BED_NO_PLACEMENT);
  const result = repairProduct({
    source: codesToAudio({ rate, channels: src }), bed: codesToAudio({ rate, channels: bed }),
    bedCodes: bed, ratio: 1, marks: [[800, 1000]], keepWeightRatio: 0.5, seamLimit: 500,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'BED_NO_PLACEMENT');
  assert.equal(result.failure.reason, 'seam-limit-exceeded');
});
test('各段可接但底音区间无法互不重叠 -> BED_OVERLAP_CONFLICT', () => {
  const rate = 8000, L = 4000;
  const src = [new Int16Array(L).fill(1000), new Int16Array(L).fill(-1000)];
  const bed = [new Int16Array(960).fill(500), new Int16Array(960).fill(-500)];
  const pre = precheckRedaction({
    source: codesToAudio({ rate, channels: src }), bed: codesToAudio({ rate, channels: bed }),
    bedCodes: bed, ratio: 1, marks: [[500, 1000], [2000, 2500]], keepWeightRatio: 0.5, seamLimit: 65535,
  });
  assert.equal(pre.ok, false);
  assert.equal(pre.code, PRECHECK_CODE.BED_OVERLAP_CONFLICT);
  assert.equal(pre.segmentCount, 2);
});
test('底音比段还短也归入无处可接', () => {
  const rate = 8000, L = 1000;
  const src = [new Int16Array(L), new Int16Array(L)];
  const bed = [new Int16Array(100), new Int16Array(100)];
  const result = repairProduct({
    source: codesToAudio({ rate, channels: src }), bed: codesToAudio({ rate, channels: bed }),
    bedCodes: bed, ratio: 1, marks: [[100, 400]], keepWeightRatio: 0.5, seamLimit: 10,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, PRECHECK_CODE.BED_NO_PLACEMENT);
  assert.equal(result.failure.reason, 'bed-shorter-than-segment');
});
test('无替换段时预检直接放行且不使用底音', () => {
  const source = sampleAudio(16000);
  const bed = [new Int16Array(16000), new Int16Array(16000)];
  const pre = precheckRedaction({
    source, bed: codesToAudio({ rate: 16000, channels: bed }), bedCodes: bed,
    ratio: 1.35, marks: [], keepWeightRatio: 0.5, seamLimit: 1000,
  });
  assert.equal(pre.ok, true);
  assert.equal(pre.segmentCount, 0);
});

console.log('5. CLI 端到端（job.json + WAV 文件 + 退出码 + 回读）');
const workdir = mkdtempSync(join(tmpdir(), 'redact-selftest-'));
test('CLI 成功场景写出同长 PCM16 并生成报告', () => {
  const job = buildOptimizationJob();
  const dir = join(workdir, 'ok');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'source.wav'), wavBuffer(job.rate, job.src));
  writeFileSync(join(dir, 'bed.wav'), wavBuffer(job.rate, job.bed));
  writeFileSync(join(dir, 'job.json'), JSON.stringify({
    source: 'source.wav', bed: 'bed.wav', output: 'out/final.wav', report: 'out/report.json',
    ratio: 1, keepWeightRatio: 0.5, seamLimit: 500, marks: job.marks,
  }, null, 2));
  const run = spawnSync(process.execPath, [join(root, 'tools/redact.js'), join(dir, 'job.json')], { encoding: 'utf8' });
  assert.equal(run.status, 0, `stdout=${run.stdout}\nstderr=${run.stderr}`);
  const final = readWavFile(join(dir, 'out/final.wav'));
  assert.equal(final.rate, 8000);
  assert.equal(final.codes[0].length, 2400);
  const report = JSON.parse(readFileSync(join(dir, 'out/report.json'), 'utf8'));
  assert.equal(report.released, true);
  assert.deepEqual(report.regions.bed.map(r => [r.start, r.end, r.bedStart]), [[300, 360, 100], [700, 820, 300], [1200, 1260, 200]]);
  assert.ok(report.verification.passed);
  // 回读成品中床段码值与底音文件对应区间一致
  const bedOnDisk = readWavFile(join(dir, 'bed.wav'));
  for (const r of report.regions.bed) {
    for (let k = 0; k < r.end - r.start; k++) {
      assert.equal(final.codes[0][r.start + k], bedOnDisk.codes[0][r.bedStart + k]);
      assert.equal(final.codes[1][r.start + k], bedOnDisk.codes[1][r.bedStart + k]);
    }
  }
});
test('CLI 无处可接以退出码 3 失败且不写成品', () => {
  const rate = 8000;
  const src = [new Int16Array(2000).fill(24000), new Int16Array(2000).fill(24000)];
  const bed = [new Int16Array(1200), new Int16Array(1200)];
  const dir = join(workdir, 'no-place');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'source.wav'), wavBuffer(rate, src));
  writeFileSync(join(dir, 'bed.wav'), wavBuffer(rate, bed));
  writeFileSync(join(dir, 'job.json'), JSON.stringify({
    source: 'source.wav', bed: 'bed.wav', output: 'out/final.wav', report: 'out/report.json',
    ratio: 1, keepWeightRatio: 0.5, seamLimit: 500, marks: [[800, 1000]],
  }));
  const run = spawnSync(process.execPath, [join(root, 'tools/redact.js'), join(dir, 'job.json')], { encoding: 'utf8' });
  assert.equal(run.status, 3, run.stderr);
  assert.match(run.stderr, /BED_NO_PLACEMENT/);
  assert.ok(!readFileSyncSafe(join(dir, 'out/final.wav')));
  const report = JSON.parse(readFileSync(join(dir, 'out/report.json'), 'utf8'));
  assert.equal(report.released, false);
  assert.equal(report.code, 'BED_NO_PLACEMENT');
});
test('CLI 区间冲突以退出码 4 失败且与无处可接区分', () => {
  const rate = 8000;
  const src = [new Int16Array(4000).fill(1000), new Int16Array(4000).fill(-1000)];
  const bed = [new Int16Array(960).fill(500), new Int16Array(960).fill(-500)];
  const dir = join(workdir, 'conflict');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'source.wav'), wavBuffer(rate, src));
  writeFileSync(join(dir, 'bed.wav'), wavBuffer(rate, bed));
  writeFileSync(join(dir, 'job.json'), JSON.stringify({
    source: 'source.wav', bed: 'bed.wav', output: 'out/final.wav', report: 'out/report.json',
    ratio: 1, keepWeightRatio: 0.5, seamLimit: 65535, marks: [[500, 1000], [2000, 2500]],
  }));
  const run = spawnSync(process.execPath, [join(root, 'tools/redact.js'), join(dir, 'job.json')], { encoding: 'utf8' });
  assert.equal(run.status, 4, run.stderr);
  assert.match(run.stderr, /BED_OVERLAP_CONFLICT/);
  assert.ok(!readFileSyncSafe(join(dir, 'out/final.wav')));
});

function readFileSyncSafe(path) {
  try { return readFileSync(path); } catch { return null; }
}

console.log('6. 真实伸缩设定端到端（搜索对齐 + 三类处置 + 全量公式复核）');
test('真实 stretch(1.25) 下三类位置齐全，重合成码值逐帧符合公式，WAV 回读一致', () => {
  const rate = 16000, L = 24000;
  const src0 = new Float32Array(L), src1 = new Float32Array(L);
  const nameRanges = [[7000, 7450], [15000, 15450]];
  const inName = f => nameRanges.some(([a, b]) => f >= a && f < b);
  for (let i = 0; i < L; i++) {
    const t = i / rate, part = Math.floor(t / 0.5), phrase = (t - part * 0.5) / 0.5;
    const env = phrase > 0.85 ? 0 : Math.sin(Math.PI * Math.min(1, phrase / 0.85)) ** 0.6;
    const freq = [220, 277, 330, 247][part % 4];
    let v = env * (0.5 * Math.sin(t * freq * Math.PI * 2) + 0.12 * Math.sin(t * freq * Math.PI * 4));
    if (inName(i)) v = 0.8 * Math.sin(2 * Math.PI * 880 * t) + 0.2 * Math.sin(2 * Math.PI * 1320 * t);
    src0[i] = v; src1[i] = -0.7 * v;
  }
  const source = { rate, channels: [src0, src1] };
  const M = 12000;
  const bedCodes = [new Int16Array(M), new Int16Array(M)];
  let seed = 7;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < M; i++) {
    bedCodes[0][i] = Math.round(1500 * Math.sin(2 * Math.PI * 55 * i / rate) + 1200 * (rnd() * 2 - 1));
    bedCodes[1][i] = Math.round(1400 * Math.sin(2 * Math.PI * 55 * i / rate + 1.3) + 1100 * (rnd() * 2 - 1));
  }
  const bed = { rate, channels: bedCodes.map(c => Float32Array.from(c, v => v / 32768)) };
  const input = { source, bed, bedCodes, ratio: 1.25, marks: nameRanges, keepWeightRatio: 0.5, seamLimit: 30000 };
  const pre = precheckRedaction(input);
  assert.equal(pre.ok, true, JSON.stringify(pre));
  const result = repairProduct(input);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.targetFrames, Math.round(L * 1.25));
  assert.ok(result.categoryCounts.keep > 1000);
  assert.ok(result.categoryCounts.resynth > 0, `应有重合成帧，实际 ${result.categoryCounts.resynth}`);
  assert.ok(result.segments.length >= 2, `应有至少两个底音段，实际 ${result.segments.length}`);
  assert.ok(result.categoryCounts.bed > 100);
  assert.ok(result.verification.passed, result.verification.errors.join(';'));
  // 正常成品码值独立重算：所有 keep 帧必须逐码等于正常成品
  const freshNormal = quantizeCodes(stretch(source, 1.25).audio.channels);
  for (let c = 0; c < 2; c++) for (let o = 0; o < result.targetFrames; o++) {
    assert.equal(result.normalCodes[c][o], freshNormal[c][o]);
    if (result.categories[o] === CATEGORY.KEEP) assert.equal(result.codes[c][o], freshNormal[c][o]);
  }
  // 全部 resynth 帧逐帧复核加权公式
  for (let o = 0; o < result.targetFrames; o++) {
    if (result.categories[o] !== CATEGORY.RESYNTH) continue;
    const info = result.frameInfo[o];
    assert.ok(info.allowedWeight > 0 && info.weightFraction >= 0.5);
    for (let c = 0; c < 2; c++) {
      let acc = 0;
      for (const term of info.allowedTerms) acc += term.weight * source.channels[c][term.source];
      assert.equal(result.codes[c][o], pcm16CodeFromFloat(acc / info.allowedWeight));
    }
  }
  // 底音区间互不重叠、不越界，且成品床段码值逐帧来自所分配区间
  const used = new Uint8Array(M);
  for (const usage of result.bedUsage) {
    for (let f = usage.bedStart; f < usage.bedEnd; f++) { assert.equal(used[f], 0); used[f] = 1; }
  }
  for (const segment of result.segments) {
    for (let k = 0; k < segment.length; k++) for (let c = 0; c < 2; c++) {
      assert.equal(result.codes[c][segment.outputStart + k], bedCodes[c][segment.bedStart + k]);
    }
  }
  // 写出 PCM16 再回读：同采样率、同帧数、码值完全一致
  const dir = mkdtempSync(join(tmpdir(), 'redact-real-'));
  const wavPath = join(dir, 'final.wav');
  writeFileSync(wavPath, Buffer.from(writeWaveCodes({ rate, codes: result.codes })));
  const back = readWavFile(wavPath);
  assert.equal(back.rate, rate);
  assert.equal(back.codes[0].length, result.targetFrames);
  for (let c = 0; c < 2; c++) assert.deepEqual(Array.from(back.codes[c]), Array.from(result.codes[c]));
  rmSync(dir, { recursive: true, force: true });
});

console.log(`\n自检完成：${passed} 组断言通过${process.exitCode ? '，存在失败' : ''}；临时夹具目录 ${workdir}`);
if (!process.exitCode) rmSync(workdir, { recursive: true, force: true });
