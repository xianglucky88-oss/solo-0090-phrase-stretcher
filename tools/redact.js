#!/usr/bin/env node
/**
 * 姓名移除 / 底音修复交件命令行。
 *
 * 用法：
 *   node tools/redact.js <job.json> [--precheck-only]
 *
 * job.json 字段（路径相对 job 文件所在目录）：
 * {
 *   "source": "source.wav",        // 原录 PCM16 WAV
 *   "bed":    "bed.wav",           // 同采样率双声道环境底音 PCM16 WAV
 *   "output": "out/final.wav",     // 同长成品输出路径（预检通过才写出）
 *   "report": "out/report.json",   // 复查报告路径（可选）
 *   "ratio": 1.35,                 // 工作台原定伸缩倍率
 *   "keepWeightRatio": 0.5,        // 录音师设定的原总权重比例
 *   "seamLimit": 2000,             // 接缝两路相邻 PCM16 码值差上限
 *   "marks": [[1200,1800]],        // 原录标记样帧区间 [起,止)
 *   "marksFile": "marks.json"      // 或从文件读取区间（数组或 {marks:[...]}）
 * }
 *
 * 退出码：0 放行；3=底音无处可接 BED_NO_PLACEMENT；
 *         4=底音区间冲突 BED_OVERLAP_CONFLICT；1=其它错误。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readWaveCodes } from '../domain/wav-read.js';
import { writeWaveCodes } from '../domain/wav-write.js';
import { repairProduct, PRECHECK_CODE } from '../domain/redaction.js';
import { parseMarksInput } from '../domain/marks.js';

const jobPath = process.argv[2];
const precheckOnly = process.argv.includes('--precheck-only');
if (!jobPath || process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('用法: node tools/redact.js <job.json> [--precheck-only]');
  process.exit(jobPath ? 0 : 1);
}

function resolveFromJob(baseDir, pathValue) {
  return resolve(baseDir, String(pathValue));
}

async function readJsonMaybe(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function main() {
  const jobFile = resolve(fileURLToPath(import.meta.url), '../../', jobPath);
  const jobDir = dirname(jobFile);
  const job = await readJsonMaybe(jobFile);

  if (!job.source || !job.bed) throw new Error('job.json 必须包含 source 与 bed 路径');
  const ratio = Number(job.ratio ?? 1);
  const keepWeightRatio = Number(job.keepWeightRatio ?? 0);
  const seamLimit = Number(job.seamLimit ?? 0);

  let marks = job.marks;
  if (job.marksFile) {
    const parsed = await readJsonMaybe(resolveFromJob(jobDir, job.marksFile));
    marks = parseMarksInput(parsed);
  } else {
    marks = parseMarksInput(marks ?? []);
  }

  const [sourceBuffer, bedBuffer] = await Promise.all([
    readFile(resolveFromJob(jobDir, job.source)),
    readFile(resolveFromJob(jobDir, job.bed)),
  ]);
  const source = readWaveCodes(sourceBuffer.buffer.slice(sourceBuffer.byteOffset, sourceBuffer.byteOffset + sourceBuffer.byteLength));
  const bed = readWaveCodes(bedBuffer.buffer.slice(bedBuffer.byteOffset, bedBuffer.byteOffset + bedBuffer.byteLength));

  const result = repairProduct({
    source: { rate: source.rate, channels: source.channels },
    bed: { rate: bed.rate, channels: bed.channels },
    bedCodes: bed.codes,
    ratio,
    marks,
    keepWeightRatio,
    seamLimit,
  });

  const reportPath = job.report ? resolveFromJob(jobDir, job.report) : null;
  const outputPath = job.output ? resolveFromJob(jobDir, job.output) : null;

  if (!result.ok) {
    const report = {
      released: false,
      code: result.code,
      stage: result.stage,
      message: result.message,
      failure: result.failure ?? null,
      precheck: result.precheck,
      parameters: { ratio, keepWeightRatio, seamLimit },
      source: { rate: source.rate, frames: source.channels[0].length },
      bed: { rate: bed.rate, frames: bed.codes[0].length },
    };
    if (reportPath) {
      await mkdir(dirname(reportPath), { recursive: true });
      await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
    }
    console.error(`预检未通过 [${result.code}] ${result.message}`);
    console.error(JSON.stringify(result.failure ?? result.precheck, null, 2));
    process.exit(result.code === PRECHECK_CODE.BED_NO_PLACEMENT ? 3 : 4);
  }

  if (!precheckOnly && outputPath) {
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, Buffer.from(writeWaveCodes({ rate: result.rate, codes: result.codes })));
  }
  if (reportPath) {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(result.report, null, 2), 'utf8');
  }

  console.log(`预检通过 [${PRECHECK_CODE.OK}]：${result.targetFrames} 帧 @ ${result.rate} Hz，` +
    `保留 ${result.categoryCounts.keep} / 重合成 ${result.categoryCounts.resynth} / 底音 ${result.categoryCounts.bed} 帧，` +
    `${result.segments.length} 个替换段，接缝 SSE=${result.seamSse}`);
  for (const segment of result.segments) {
    console.log(`  段 #${segment.id} 成品 ${segment.outputStart}-${segment.outputEnd} -> 底音 ${segment.bedStart}-${segment.bedEnd} ` +
      `(长 ${segment.length}, SSE=${segment.cost})`);
  }
  if (result.verification?.passed === false) {
    throw new Error('交付前复核失败：' + result.verification.errors.join('；'));
  }
  if (precheckOnly) console.log('(--precheck-only：未写出成品 WAV)');
  else if (outputPath) console.log(`已写出成品：${outputPath}`);
  if (reportPath) console.log(`复查报告：${reportPath}`);
}

main().catch(error => {
  console.error(`错误：${error.message}`);
  process.exit(1);
});
