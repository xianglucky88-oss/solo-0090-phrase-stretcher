// 接收预检与保峰交付命令行：
//   node tools/delivery-cli.js precheck 输入.wav
//   node tools/delivery-cli.js deliver 输入.wav 计划.json [输出.wav]
// 计划 JSON：{ "maxStepDelta": 1, "segments": [
//   { "start": 10, "end": 20, "factors": [0.9, 0.75], "protectedFrames": [12, 18] } ] }
import { readFile, writeFile } from 'node:fs/promises';
import { readWaveCodes } from '../domain/int-pcm.js';
import { precheckDelivery } from '../domain/receiver-check.js';
import { deliverPeakSafe } from '../domain/delivery.js';
import { codesToAudio } from '../domain/int-pcm.js';

async function loadWav(path) {
  const buffer=await readFile(path);
  const arrayBuffer=buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset+buffer.byteLength);
  return readWaveCodes(arrayBuffer);
}

function printPrecheck(report) {
  console.log(JSON.stringify({
    pass:report.pass,
    frames:report.frames,
    limit:report.limit,
    peakByChannel:report.peakByChannel,
    violationCount:report.violationCount,
    firstViolations:report.violations.map(entry=>({ channel:entry.channel, list:entry.list.slice(0,10) })),
  }, null, 2));
}

async function main() {
  const [command, inputPath, planPath, outputPath]=process.argv.slice(2);
  if (!command || !inputPath) {
    console.error('用法：delivery-cli.js precheck 输入.wav | deliver 输入.wav 计划.json [输出.wav]');
    process.exit(1);
  }
  const { rate, channels }=await loadWav(inputPath);
  if (command==='precheck') {
    printPrecheck(precheckDelivery(channels));
    return;
  }
  if (command!=='deliver') throw new Error(`未知命令 ${command}`);
  if (!planPath) throw new Error('deliver 需要计划 JSON 路径');
  const plan=JSON.parse(await readFile(planPath, 'utf8'));
  const audio=codesToAudio(rate, channels);
  const outcome=deliverPeakSafe(audio, plan);
  if (!outcome.feasible) {
    console.log(JSON.stringify({
      feasible:false,
      keptOriginal:true,
      conflictSpans:outcome.conflictSpans,
      precheck: { pass:outcome.precheck.pass, violationCount:outcome.precheck.violationCount },
    }, null, 2));
    process.exitCode=2;
    return;
  }
  const target=outputPath ?? inputPath.replace(/\.wav$/i, '')+'.peak-safe.wav';
  await writeFile(target, Buffer.from(outcome.wav));
  const gearProfile=[...outcome.gearByFrame].map(gear=>gear);
  console.log(JSON.stringify({
    feasible:true,
    output:target,
    frames:outcome.frames,
    totalCost:outcome.totalCost,
    acceptance: { pass:outcome.acceptance.pass, peakByChannel:outcome.acceptance.peakByChannel },
    gearProfile,
  }, null, 2));
}

main().catch(error => { console.error(error.message); process.exit(1); });
