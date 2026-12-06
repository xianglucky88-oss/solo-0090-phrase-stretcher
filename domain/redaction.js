import { stretch } from './stretch.js';
import { settings } from './settings.js';
import { quantizeCodes, pcm16CodeFromFloat } from './pcm.js';
import { buildFrameEvidence } from './frame-evidence.js';
import { normalizeMarks, runsOf, timecode } from './marks.js';
import { assignBedSegments } from './bed-assign.js';

/** 成品样帧的三种处置类别。 */
export const CATEGORY = Object.freeze({ KEEP: 0, RESYNTH: 1, BED: 2 });

/** 预检失败码：两类必须可区分，且都不得放行成品。 */
export const PRECHECK_CODE = Object.freeze({
  OK: 'OK',
  BED_NO_PLACEMENT: 'BED_NO_PLACEMENT', // 底音无处可接：某段没有满足接缝上限的连续区间
  BED_OVERLAP_CONFLICT: 'BED_OVERLAP_CONFLICT', // 几段无法同时分到互不重叠的底音
});

const CATEGORY_NAME = Object.freeze({
  [CATEGORY.KEEP]: 'keep',
  [CATEGORY.RESYNTH]: 'resynth',
  [CATEGORY.BED]: 'bed',
});

function regionDescriptor(category, run, rate) {
  return {
    category: CATEGORY_NAME[category],
    start: run.start,
    end: run.end,
    length: run.length,
    startSeconds: run.start / rate,
    endSeconds: run.end / rate,
    startTc: timecode(run.start, rate),
    endTc: timecode(run.end, rate),
  };
}

/** 计算一个替换段在底音起点 start 处的接缝码值差与代价（平方和）。 */
function seamAt(segment, start, bedCodes, codes, channelCount) {
  const deltas = { left: new Array(channelCount).fill(0), right: new Array(channelCount).fill(0) };
  let cost = 0;
  let maxDelta = 0;
  const hasLeft = segment.start > 0;
  const hasRight = segment.end < codes[0].length;
  if (hasLeft) {
    const neighbor = segment.start - 1;
    for (let c = 0; c < channelCount; c++) {
      const d = bedCodes[c][start] - codes[c][neighbor];
      deltas.left[c] = d;
      cost += d * d;
      maxDelta = Math.max(maxDelta, Math.abs(d));
    }
  }
  if (hasRight) {
    const neighbor = segment.end;
    const bedLast = start + segment.length - 1;
    for (let c = 0; c < channelCount; c++) {
      const d = bedCodes[c][bedLast] - codes[c][neighbor];
      deltas.right[c] = d;
      cost += d * d;
      maxDelta = Math.max(maxDelta, Math.abs(d));
    }
  }
  return { start, cost, maxDelta, deltas, hasLeft, hasRight };
}

/**
 * 完整规划/生成。输入：
 * {
 *   source: { rate, channels: Float32Array[] },   // 原录（PCM16 解码）
 *   bed:    { rate, channels: Float32Array[] },   // 同采样率双声道环境底音
 *   bedCodes?: Int16Array[],                      // 可选：直接给底音 PCM16 码值
 *   ratio: number,                                // 工作台原定伸缩倍率
 *   marks: [[s,e], ...],                          // 原录上的标记样帧区间（半开）
 *   keepWeightRatio: number,                      // 录音师设定的原总权重比例 0..1
 *   seamLimit: number,                            // 相邻 PCM16 码值差上限（非负整数）
 *   stretchResult?: object,                       // 可选：复用已算好的正常成品
 * }
 * 返回 { ok:true, released:true, ...product } 或 { ok:false, code, ...failure }。
 */
export function resolveRedaction(input) {
  if (!input || typeof input !== 'object') throw new Error('缺少任务参数');
  const { source, bed, ratio, keepWeightRatio, seamLimit } = input;
  const markIntervals = input.marks ?? [];

  if (!source || !Array.isArray(source.channels) || source.channels.length === 0) {
    throw new Error('缺少原录音频');
  }
  if (!bed || !Array.isArray(bed.channels) || bed.channels.length === 0) {
    throw new Error('缺少环境底音');
  }
  if (bed.rate !== source.rate) {
    throw new Error(`底音采样率 ${bed.rate} Hz 与原录 ${source.rate} Hz 不一致`);
  }
  const channelCount = source.channels.length;
  if (bed.channels.length !== channelCount) {
    throw new Error(`底音声道数 ${bed.channels.length} 与原录声道数 ${channelCount} 不一致`);
  }
  if (!Number.isFinite(keepWeightRatio) || keepWeightRatio < 0 || keepWeightRatio > 1) {
    throw new Error('剩余源声权重比例 keepWeightRatio 须在 0 到 1 之间');
  }
  if (!Number.isInteger(seamLimit) || seamLimit < 0) {
    throw new Error('接缝码值差上限 seamLimit 须为非负整数');
  }

  const options = settings(source, ratio); // 复用工作台原有倍率校验与目标帧数
  const { length, target } = options;
  const marks = normalizeMarks(markIntervals, length);

  const stretchResult = input.stretchResult ?? stretch(source, ratio);
  const bypass = options.target === options.length;
  const evidence = buildFrameEvidence(stretchResult, target, bypass);

  // 正常成品的 PCM16 码值：未受影响帧原样保留这些码值与时间位置。
  const normalCodes = quantizeCodes(stretchResult.audio.channels);
  const bedCodes = input.bedCodes ?? quantizeCodes(bed.channels);
  const bedFrames = bedCodes[0].length;

  // —— 逐成品帧判定：保留 / 剩余源声重合成 / 必须底音替换 ——
  const categories = new Uint8Array(target);
  const frameInfo = new Array(target);
  for (let output = 0; output < target; output++) {
    const terms = evidence.terms[output];
    let totalWeight = 0;
    let allowedWeight = 0;
    const allowedTerms = [];
    let affected = false;
    for (const term of terms) {
      totalWeight += term.weight;
      const isMarked = term.weight > 0 && marks.marked[term.source] === 1;
      if (isMarked) affected = true;
      else {
        allowedWeight += term.weight;
        allowedTerms.push(term);
      }
    }
    let category = CATEGORY.KEEP;
    let weightFraction = totalWeight > 0 ? allowedWeight / totalWeight : 0;
    if (affected) {
      const reachesRatio = allowedWeight > 0 && weightFraction >= keepWeightRatio;
      category = reachesRatio ? CATEGORY.RESYNTH : CATEGORY.BED;
    }
    categories[output] = category;
    frameInfo[output] = { affected, totalWeight, allowedWeight, weightFraction, allowedTerms };
  }

  // 可写成品码值：先复制正常成品，再把重合成帧按剩余源帧的原相对权重重算并量化。
  const codes = normalCodes.map(channel => Int16Array.from(channel));
  let resynthFrames = 0;
  for (let output = 0; output < target; output++) {
    if (categories[output] !== CATEGORY.RESYNTH) continue;
    const info = frameInfo[output];
    for (let c = 0; c < channelCount; c++) {
      let sum = 0;
      for (const term of info.allowedTerms) sum += term.weight * source.channels[c][term.source];
      codes[c][output] = pcm16CodeFromFloat(sum / info.allowedWeight);
    }
    resynthFrames++;
  }

  // 不能重合成的连续样帧 => 替换段（按成品时间顺序编号）。
  const segments = runsOf(categories, CATEGORY.BED).map((run, id) => ({
    id,
    outputStart: run.start,
    outputEnd: run.end,
    start: run.start,
    end: run.end,
    length: run.length,
  }));

  // —— 每个替换段的接缝可行候选（硬上限）与代价 ——
  const candidateLists = [];
  for (const segment of segments) {
    const maxStart = bedFrames - segment.length;
    if (maxStart < 0) {
      candidateLists.push([]);
      segment.candidates = [];
      segment.closest = null;
      continue;
    }
    const candidates = [];
    let closest = null;
    for (let start = 0; start <= maxStart; start++) {
      const seam = seamAt(segment, start, bedCodes, codes, channelCount);
      if (closest === null || seam.maxDelta < closest.maxDelta ||
        (seam.maxDelta === closest.maxDelta && seam.cost < closest.cost)) {
        closest = seam;
      }
      if (seam.maxDelta <= seamLimit) candidates.push(seam);
    }
    segment.candidates = candidates;
    segment.closest = closest;
    candidateLists.push(candidates);
  }

  const counts = {
    keep: 0,
    resynth: resynthFrames,
    bed: segments.reduce((sum, s) => sum + s.length, 0),
  };
  for (let i = 0; i < target; i++) if (categories[i] === CATEGORY.KEEP) counts.keep++;

  const base = {
    ok: true,
    rate: source.rate,
    sourceFrames: length,
    targetFrames: target,
    ratio,
    bypass,
    parameters: { keepWeightRatio, seamLimit },
    marks: marks.intervals,
    categories,
    categoryCounts: counts,
    segments,
    bedFrames,
    stretch: stretchResult,
    evidence,
    normalCodes,
    bedCodes,
    codes,
    frameInfo,
  };

  if (segments.length === 0) {
    return finalizeProduct(base, { assignment: [], totalCost: 0, nodes: 0 }, []);
  }

  // 失败类别一：存在根本没有可接位置的段（底音短于段，或任何起点都超接缝上限）。
  const noPlacement = segments.find(segment => segment.candidates.length === 0);
  if (noPlacement) {
    return {
      ...base,
      ok: false,
      released: false,
      code: PRECHECK_CODE.BED_NO_PLACEMENT,
      stage: 'connect',
      message: `替换段 #${noPlacement.id}（成品帧 ${noPlacement.outputStart}–${noPlacement.outputEnd}，长 ${noPlacement.length}）在底音中无处可接`,
      failure: describeNoPlacement(noPlacement, bedFrames, seamLimit),
      precheck: precheckSummary(base, { code: PRECHECK_CODE.BED_NO_PLACEMENT, message: `底音无处可接：${noPlacement.id}` }),
    };
  }

  // 失败类别二：各段都有可接位置，但无法同时分到互不重叠的底音区间。
  const solution = assignBedSegments(segments, candidateLists);
  if (!solution) {
    const required = segments.reduce((sum, s) => sum + s.length, 0);
    return {
      ...base,
      ok: false,
      released: false,
      code: PRECHECK_CODE.BED_OVERLAP_CONFLICT,
      stage: 'packing',
      message: `${segments.length} 个替换段无法同时分配互不重叠的底音区间`,
      failure: {
        code: PRECHECK_CODE.BED_OVERLAP_CONFLICT,
        segmentCount: segments.length,
        bedFrames,
        requiredBedFrames: required,
        totalLengthFits: required <= bedFrames,
        segments: segments.map(s => ({
          id: s.id, outputStart: s.outputStart, outputEnd: s.outputEnd, length: s.length,
          feasibleStarts: s.candidates.length,
        })),
      },
      precheck: precheckSummary(base, { code: PRECHECK_CODE.BED_OVERLAP_CONFLICT, message: '几段无法同时分到互不重叠的底音区间' }),
    };
  }

  return finalizeProduct(base, solution, solution.assignments);
}

function describeNoPlacement(segment, bedFrames, seamLimit) {
  const tooShort = bedFrames < segment.length;
  return {
    code: PRECHECK_CODE.BED_NO_PLACEMENT,
    segmentId: segment.id,
    outputStart: segment.outputStart,
    outputEnd: segment.outputEnd,
    segmentLength: segment.length,
    bedFrames,
    reason: tooShort ? 'bed-shorter-than-segment' : 'seam-limit-exceeded',
    seamLimit,
    closest: segment.closest ? {
      start: segment.closest.start,
      maxChannelDelta: segment.closest.maxDelta,
      sse: segment.closest.cost,
      deltas: segment.closest.deltas,
    } : null,
  };
}

function finalizeProduct(base, solution, assignments) {
  const { codes, bedCodes, categories, segments, rate } = base;

  // 按最优分配把底音连续区间逐帧写入成品码值（两路同帧起点，原样码值）。
  const bedUsage = [];
  let seamSse = 0;
  for (const assignment of assignments) {
    const segment = segments[assignment.segmentIndex];
    const candidate = assignment.candidate;
    const start = candidate.start;
    for (let k = 0; k < segment.length; k++) {
      const output = segment.outputStart + k;
      const bedFrame = start + k;
      for (let c = 0; c < codes.length; c++) codes[c][output] = bedCodes[c][bedFrame];
    }
    segment.bedStart = start;
    segment.bedEnd = start + segment.length;
    segment.cost = candidate.cost;
    segment.seams = {
      left: candidate.deltas.left.map((delta, c) => ({ channel: c + 1, delta })),
      right: candidate.deltas.right.map((delta, c) => ({ channel: c + 1, delta })),
    };
    seamSse += candidate.cost;
    bedUsage.push({ segmentId: segment.id, bedStart: segment.bedStart, bedEnd: segment.bedEnd });
  }
  bedUsage.sort((a, b) => a.bedStart - b.bedStart);

  // 交付前独立复核：同长、区间互不重叠且任一底帧至多一次、接缝上限、SSE。
  const verification = verifyProduct(base, bedUsage, seamSse);

  const report = buildReport(base, bedUsage, seamSse, verification, solution);
  return {
    ...base,
    ok: true,
    released: true,
    code: PRECHECK_CODE.OK,
    audio: codes.map(channel => Float32Array.from(channel, value => value / 32768)),
    assignment: assignments.map(a => ({ segmentId: segments[a.segmentIndex].id, bedStart: a.start, cost: a.cost })),
    bedUsage,
    seamSse,
    solverNodes: solution.nodes ?? 0,
    verification,
    report,
    precheck: precheckSummary(base, { code: PRECHECK_CODE.OK, seamSse }),
  };
}

function verifyProduct(base, bedUsage, seamSse) {
  const { codes, categories, segments, targetFrames, bedFrames, parameters } = base;
  const errors = [];
  if (codes.some(channel => channel.length !== targetFrames)) errors.push('成品帧数与目标帧数不一致');
  const used = new Uint8Array(bedFrames);
  for (const usage of bedUsage) {
    if (usage.bedStart < 0 || usage.bedEnd > bedFrames) errors.push(`段 #${usage.segmentId} 底音区间越界`);
    for (let f = usage.bedStart; f < usage.bedEnd; f++) {
      if (used[f]) errors.push(`底音源帧 ${f} 被使用超过一次`);
      used[f] = 1;
    }
  }
  // 接缝复核直接读最终码值。
  let recomputedSse = 0;
  for (const segment of segments) {
    if (segment.outputStart > 0) {
      for (let c = 0; c < codes.length; c++) {
        const d = codes[c][segment.outputStart] - codes[c][segment.outputStart - 1];
        recomputedSse += d * d;
        if (Math.abs(d) > parameters.seamLimit) errors.push(`段 #${segment.id} 左接缝声道 ${c + 1} 码值差 ${d} 超上限`);
      }
    }
    if (segment.outputEnd < targetFrames) {
      for (let c = 0; c < codes.length; c++) {
        const d = codes[c][segment.outputEnd - 1] - codes[c][segment.outputEnd];
        recomputedSse += d * d;
        if (Math.abs(d) > parameters.seamLimit) errors.push(`段 #${segment.id} 右接缝声道 ${c + 1} 码值差 ${d} 超上限`);
      }
    }
    for (let o = segment.outputStart; o < segment.outputEnd; o++) {
      if (categories[o] !== CATEGORY.BED) errors.push(`段 #${segment.id} 内帧 ${o} 类别不是 bed`);
    }
  }
  if (Math.abs(recomputedSse - seamSse) > 0) errors.push('接缝 SSE 与分配代价不一致');
  return { passed: errors.length === 0, errors, seamSse: recomputedSse };
}

function buildReport(base, bedUsage, seamSse, verification, solution) {
  const { rate, sourceFrames, targetFrames, ratio, parameters, marks, categories, categoryCounts, segments } = base;
  const keepRuns = runsOf(categories, CATEGORY.KEEP).map(run => regionDescriptor(CATEGORY.KEEP, run, rate));
  const resynthRuns = runsOf(categories, CATEGORY.RESYNTH).map(run => regionDescriptor(CATEGORY.RESYNTH, run, rate));
  const bedRegions = segments.map(segment => ({
    ...regionDescriptor(CATEGORY.BED, segment, rate),
    segmentId: segment.id,
    bedStart: segment.bedStart,
    bedEnd: segment.bedEnd,
    bedStartTc: timecode(segment.bedStart, rate),
    bedEndTc: timecode(segment.bedEnd, rate),
    seamSse: segment.cost,
    seams: segment.seams,
  }));
  return {
    format: 'phrase-stretcher-redaction/1',
    released: true,
    rate,
    sourceFrames,
    targetFrames,
    targetSeconds: targetFrames / rate,
    ratio,
    bypass: base.bypass,
    parameters: { ...parameters },
    marks: marks.map(([start, end]) => ({ start, end, startTc: timecode(start, rate), endTc: timecode(end, rate) })),
    categoryCounts: { ...categoryCounts },
    regions: { keep: keepRuns, resynth: resynthRuns, bed: bedRegions },
    bedUsage,
    seamSse,
    solverNodes: solution.nodes ?? 0,
    verification,
  };
}

function precheckSummary(base, extra) {
  const { segments, categoryCounts, targetFrames } = base;
  return {
    ok: extra.code === PRECHECK_CODE.OK,
    code: extra.code,
    targetFrames,
    categoryCounts: { ...categoryCounts },
    segmentCount: segments.length,
    segments: segments.map(s => ({
      id: s.id,
      outputStart: s.outputStart,
      outputEnd: s.outputEnd,
      length: s.length,
      feasibleStarts: s.candidates?.length ?? 0,
      bedStart: s.bedStart ?? null,
      cost: s.cost ?? null,
    })),
    seamSse: extra.seamSse ?? null,
    message: extra.code === PRECHECK_CODE.OK
      ? (segments.length === 0 ? '无需底音替换：所有受影响帧均可按剩余源声重合成' : '预检通过：存在满足接缝上限且互不重叠的底音分配')
      : (extra.message ?? base.message ?? null),
  };
}

/** 只做预检，返回可序列化的预检结论（两类失败码严格区分）。 */
export function precheckRedaction(input) {
  const result = resolveRedaction(input);
  return result.precheck;
}

/** 生成同长 PCM16 成品与复查报告；预检不通过时返回 { ok:false, ... } 且不产出成品。 */
export function repairProduct(input) {
  return resolveRedaction(input);
}
