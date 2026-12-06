/**
 * 生成一个可复查的演示任务（合成素材，无需外部数据）：
 *   node tools/make-redaction-example.js
 * 产物在 examples/redaction/：
 *   source.wav  3 秒立体声口述样音（含两处“姓名”特征段）
 *   bed.wav     2 秒同采样率立体声环境底音
 *   marks.json  录音师标出的原录样帧区间
 *   job.json    交件任务参数（倍率/剩余权重比例/接缝上限）
 *   out/final.wav   同长 PCM16 成品（由 tools/redact.js 实际写出）
 *   out/report.json 三类位置与分配的复查报告
 */
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { writeWave } from '../domain/wav-write.js';

const root = resolve(fileURLToPath(import.meta.url), '../../');
const outDir = resolve(root, 'examples/redaction');
mkdirSync(resolve(outDir, 'out'), { recursive: true });

const RATE = 16000;
const L = 48000; // 3.0 s
const NAME_RANGES = [[14000, 14900], [30000, 30900]];
const RATIO = 1.25;
const KEEP_WEIGHT_RATIO = 0.5;
const SEAM_LIMIT = 8000;
const BED_FRAMES = 32000; // 2.0 s

const inName = frame => NAME_RANGES.some(([start, end]) => frame >= start && frame < end);
const source0 = new Float32Array(L);
const source1 = new Float32Array(L);
for (let i = 0; i < L; i++) {
  const t = i / RATE;
  const part = Math.floor(t / 0.5);
  const phrase = (t - part * 0.5) / 0.5;
  const envelope = phrase > 0.85 ? 0 : Math.sin(Math.PI * Math.min(1, phrase / 0.85)) ** 0.6;
  const freq = [220, 277, 330, 247, 294, 220, 349, 262][part % 8];
  let value = envelope * (0.5 * Math.sin(t * freq * Math.PI * 2) + 0.12 * Math.sin(t * freq * Math.PI * 4));
  if (inName(i)) {
    // 两处不能留在成品中的姓名：独特高腔调、更响
    value = 0.8 * Math.sin(2 * Math.PI * 880 * t + 6 * Math.sin(2 * Math.PI * 6 * t))
      + 0.25 * Math.sin(2 * Math.PI * 1320 * t);
  }
  source0[i] = value;
  source1[i] = -0.7 * value;
}

let seed = 20261206;
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const bed0 = new Int16Array(BED_FRAMES);
const bed1 = new Int16Array(BED_FRAMES);
for (let i = 0; i < BED_FRAMES; i++) {
  const noise = random() * 2 - 1;
  const drone = 1800 * Math.sin(2 * Math.PI * 55 * i / RATE) + 900 * Math.sin(2 * Math.PI * 110 * i / RATE + 1.3);
  bed0[i] = Math.round(drone + 1400 * noise + 500 * Math.sin(2 * Math.PI * 220 * i / RATE));
  bed1[i] = Math.round(0.9 * drone + 1300 * noise + 500 * Math.sin(2 * Math.PI * 220 * i / RATE + 0.7));
}

writeFileSync(resolve(outDir, 'source.wav'), Buffer.from(writeWave({ rate: RATE, channels: [source0, source1] })));
writeFileSync(resolve(outDir, 'bed.wav'), Buffer.from(writeWave({
  rate: RATE,
  channels: [Float32Array.from(bed0, v => v / 32768), Float32Array.from(bed1, v => v / 32768)],
})));
writeFileSync(resolve(outDir, 'marks.json'), JSON.stringify({
  description: '录音师在原录上标出的不得混入成品的姓名样帧区间（半开区间，原录帧坐标，16 kHz）',
  marks: NAME_RANGES,
}, null, 2));
writeFileSync(resolve(outDir, 'job.json'), JSON.stringify({
  source: 'source.wav',
  bed: 'bed.wav',
  marksFile: 'marks.json',
  output: 'out/final.wav',
  report: 'out/report.json',
  ratio: RATIO,
  keepWeightRatio: KEEP_WEIGHT_RATIO,
  seamLimit: SEAM_LIMIT,
}, null, 2));

const run = spawnSync(process.execPath, [resolve(root, 'tools/redact.js'), resolve(outDir, 'job.json')], {
  cwd: root,
  encoding: 'utf8',
});
process.stdout.write(run.stdout);
process.stderr.write(run.stderr);
if (run.status !== 0) {
  console.error(`示例任务失败（退出码 ${run.status}）`);
  process.exit(run.status ?? 1);
}
const report = JSON.parse(readFileSync(resolve(outDir, 'out/report.json'), 'utf8'));
const summary = {
  targetFrames: report.targetFrames,
  categoryCounts: report.categoryCounts,
  bedRegions: report.regions.bed.map(r => ({ output: [r.start, r.end], bed: [r.bedStart, r.bedEnd], sse: r.seamSse })),
  resynthRuns: report.regions.resynth.map(r => [r.start, r.end]),
  verificationPassed: report.verification.passed,
  seamSse: report.seamSse,
};
console.log('示例产物摘要：', JSON.stringify(summary, null, 2));
if (!report.verification.passed) process.exit(2);
if (!(report.categoryCounts.keep > 0 && report.categoryCounts.resynth > 0 && report.categoryCounts.bed > 0)) {
  console.error('示例未同时出现三类处置位置，需要调整素材/参数');
  process.exit(3);
}
console.log(`\n示例已生成：${resolve(outDir, 'out/final.wav')}`);
