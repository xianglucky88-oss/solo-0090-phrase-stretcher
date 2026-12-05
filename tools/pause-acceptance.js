// 停顿复查验收：用任务书给出的三组 8 kHz 双声道场景核对领域实现。
// 运行：npm run pause（或 node tools/pause-acceptance.js）
import assert from 'node:assert/strict';
import { stretch } from '../domain/stretch.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import {
  reviewPauses,
  planReviewSession,
  inspectProductFrame,
  findBestWitness,
} from '../domain/pause-review.js';

const rate = 8000;

/** 构造 8 kHz 双声道录音；spikes 为 [帧, 左码值, 右码值] 的 PCM16 码值写点。 */
function makeRecording(frames, spikes = []) {
  const channels = [new Float32Array(frames), new Float32Array(frames)];
  for (const [frame, leftCode, rightCode] of spikes) {
    channels[0][frame] = leftCode / 32768;
    channels[1][frame] = rightCode / 32768;
  }
  // 走一遍真实 WAV 编码/解码，确保复查面对的是 WAV 里的 PCM16 码值。
  return readWave(writeWave({ rate, channels }));
}

function stretchTo(source, targetFrames) {
  return stretch(source, targetFrames / source.channels[0].length);
}

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

function printReport(title, review) {
  console.log(`\n[复查报告] ${title}（码值上限 ${review.quietCeiling} · 最短 ${review.minPauseFrames} 帧 · 最多跨 ${review.maxSkipFrames} 帧）`);
  if (!review.pauses.length) console.log('  没有达到最短长度的停顿');
  for (const p of review.pauses) {
    const w = p.witness;
    const witness = w
      ? `最长可证 ${w.length} 帧；成品 ${w.productStart}–${w.productEnd - 1}；源录 ${w.sourceStart}–${w.sourceEnd}；跳过 ${w.skipCost}`
        + (w.jumps.length ? `；跳接 ${w.jumps.map((j) => `成品第 ${j.atProduct} 帧关节 ${j.fromSource}→${j.toSource}`).join('，')}` : '；无跳接')
      : '无可证见证';
    const flags = p.contaminatedFrames.length ? `；成品安静但混入超线源声的帧：${p.contaminatedFrames.join('、')}` : '';
    console.log(`  · 停顿 #${p.index + 1} 成品第 ${p.start}–${p.end - 1}（${p.frames} 帧）：${witness}${flags}`);
  }
}

console.log('停顿复查验收');

// 场景一：960 帧全零 -> 959 帧；上限 0、最短 1 帧。
const zero960 = makeRecording(960);
const out959 = stretchTo(zero960, 959);

const review959Skip0 = reviewPauses({
  source: zero960, result: out959,
  quietCeiling: 0, minPauseFrames: 1, maxSkipFrames: 0,
});
printReport('960 帧全零缩至 959 · 最多跨 0 帧', review959Skip0);
check('959 成品整体是一个计入头尾的安静段', () => {
  assert.equal(review959Skip0.pauses.length, 1);
  assert.deepEqual([review959Skip0.pauses[0].start, review959Skip0.pauses[0].end], [0, 959]);
});
check('无跳接时最长见证 639 帧，落在成品 320–958、原录 321–959', () => {
  const w = review959Skip0.pauses[0].witness;
  assert.equal(w.length, 639);
  assert.deepEqual([w.productStart, w.productEnd], [320, 959]);
  assert.deepEqual([w.sourceStart, w.sourceEnd], [321, 959]);
  assert.equal(w.skipCost, 0);
  assert.deepEqual(w.jumps, []);
});

const review959Skip1 = reviewPauses({
  source: zero960, result: out959,
  quietCeiling: 0, minPauseFrames: 1, maxSkipFrames: 1,
});
printReport('960 帧全零缩至 959 · 最多跨 1 帧', review959Skip1);
check('允许跨过一帧时全 959 帧可证，跳接按更早位置裁定在成品 320 关节', () => {
  const w = review959Skip1.pauses[0].witness;
  assert.equal(w.length, 959);
  assert.deepEqual([w.productStart, w.productEnd], [0, 959]);
  assert.deepEqual([w.sourceStart, w.sourceEnd], [0, 959]);
  assert.equal(w.skipCost, 1);
  assert.equal(w.jumps.length, 1);
  assert.deepEqual([w.jumps[0].atProduct, w.jumps[0].fromSource, w.jumps[0].toSource, w.jumps[0].skipped],
    [320, 319, 321, 1]);
});

// 场景二：同一条全零录音伸到 1120；单独圈选成品 464、496 两帧。
const out1120 = stretchTo(zero960, 1120);
const review1120 = reviewPauses({
  source: zero960, result: out1120,
  quietCeiling: 0, minPauseFrames: 1, maxSkipFrames: 0,
});
printReport('960 帧全零伸至 1120 · 圈选 464/496 同场', review1120);
check('1120 成品两帧各自都能单独用原录第 400 帧作证', () => {
  for (const frame of [464, 496]) {
    const w = findBestWitness(review1120.evidence, frame, frame + 1, 0);
    assert.equal(w.length, 1);
    assert.equal(w.sourceStart, 400);
  }
});
const session = planReviewSession(review1120, [
  { id: 'circle-464', start: 464, end: 465, label: '成品第 464 帧' },
  { id: 'circle-496', start: 496, end: 497, label: '成品第 496 帧' },
]);
check('同场全局分配：464 -> 原录 400，496 -> 原录 432，共证 2 帧且源帧不重复', () => {
  assert.equal(session.totalProven, 2);
  assert.equal(session.regions[0].id, 'circle-464');
  assert.equal(session.regions[1].id, 'circle-496');
  assert.equal(session.regions[0].witness.steps[0].source, 400);
  assert.equal(session.regions[1].witness.steps[0].source, 432);
  assert.deepEqual(session.usedSourceFrames, [400, 432]);
  assert.equal(session.regions[0].witness.steps[0].grainIndex, 2); // 第 3 个合成窗
  assert.equal(session.regions[1].witness.steps[0].grainIndex, 2);
});

// 场景三：源录 719/751 写 ±50（左右反号），再伸到 1120，最短停顿 63。
const spiked = makeRecording(960, [
  [719, -50, 50],
  [751, 50, -50],
]);
const outSpiked = stretchTo(spiked, 1120);
const reviewSpiked = reviewPauses({
  source: spiked, result: outSpiked,
  quietCeiling: 0, minPauseFrames: 63, maxSkipFrames: 0,
});
printReport('尖峰源录（719/751 写 ±50）伸至 1120 · 最短 63 帧', reviewSpiked);
const pause848 = reviewSpiked.pauses.find((p) => p.start === 848 && p.end === 911);
check('成品 848–910（含两端共 63 帧）是一个最短 63 帧的停顿', () => {
  assert.ok(pause848, '未找到 848–911 停顿');
  assert.equal(pause848.frames, 63);
});
check('该停顿最长见证只有 31 帧', () => {
  assert.equal(pause848.witnessLength, 31);
});
check('第 879 帧 PCM16 码值为零但点查可见两处超线源声（源 719、751）', () => {
  const probe = inspectProductFrame(reviewSpiked, 879);
  assert.deepEqual(probe.outputCodes, [0, 0]);
  assert.equal(probe.outputQuiet, true);
  assert.equal(probe.overLineContributions.length, 2);
  assert.deepEqual(probe.overLineContributions.map((c) => c.source).sort((a, b) => a - b), [719, 751]);
  assert.ok(probe.overLineContributions.every((c) => c.overLine));
  assert.equal(probe.hasQuietSourcePair, false);
  assert.equal(findBestWitness(reviewSpiked.evidence, 879, 880, 0), null);
  assert.ok(pause848.contaminatedFrames.includes(879));
  assert.ok(reviewSpiked.flaggedFrames.some((f) => f.frame === 879 && f.overLineCount === 2));
});
check('超线源声在成品 847/911 形成非零帧，把 63 帧安静段夹出边界', () => {
  assert.equal(reviewSpiked.outputCodes[0][847], -40);
  assert.equal(reviewSpiked.outputCodes[1][847], 40);
  assert.equal(reviewSpiked.outputCodes[0][911], 39);
  assert.equal(reviewSpiked.outputCodes[1][911], -39);
});

// 原速旁路同样可核查：ratio=1 走单窗原样映射（960 帧 = 0.12 秒，满足 WAV 下限）。
const bypassResult = stretch(zero960, 1);
const reviewBypass = reviewPauses({
  source: zero960, result: bypassResult,
  quietCeiling: 0, minPauseFrames: 1, maxSkipFrames: 0,
});
check('原速旁路：单窗、960 帧整体可证且源帧一一对应', () => {
  assert.equal(bypassResult.grains.length, 1);
  assert.equal(reviewBypass.pauses.length, 1);
  const w = reviewBypass.pauses[0].witness;
  assert.equal(w.length, 960);
  assert.deepEqual([w.productStart, w.sourceStart], [0, 0]);
  assert.equal(w.sourceEnd, 959);
});

// 争用诊断：两个选区只能用同一个源帧时，全局只证一段，另一段标为 contention。
{
  const fakeReview = {
    rate: 8000,
    maxSkipFrames: 0,
    evidence: {
      outputFrames: 3,
      byFrame: new Map([
        [0, [{ product: 0, source: 5, grainIndex: 0, offset: 0, sourceQuiet: true, sourceCodes: [0, 0] }]],
        [1, [{ product: 1, source: 5, grainIndex: 0, offset: 1, sourceQuiet: true, sourceCodes: [0, 0] }]],
      ]),
    },
  };
  const plan = planReviewSession(fakeReview, [
    { id: 'a', start: 0, end: 1 },
    { id: 'b', start: 1, end: 2 },
  ]);
  check('多段争用同一段原录时最大化总证实并标出争用方', () => {
    assert.equal(plan.totalProven, 1);
    const statuses = plan.regions.map((r) => r.status);
    assert.ok(statuses.includes('assigned'));
    const loser = plan.regions.find((r) => r.status === 'contention');
    assert.ok(loser, '应存在 contention 状态的选区');
    assert.deepEqual(loser.contentionSources, [5]);
    assert.ok(plan.sharedSourceFrames.some((s) => s.source === 5 && s.regionIds.length === 2));
  });
}

console.log(`\n全部 ${passed} 组验收通过`);
