import { limits } from './limits.js';
import { stationStepFrames } from './settings.js';

/**
 * 多组同期录音的共同伸缩入口。
 *
 * 每组输入都是一条双声道 PCM16 WAV 解码后的音频：
 * channels[0] 是左声道对缝参考，channels[1] 是右声道交件节目。
 * 所有组必须具有相同采样率和帧数；选择路径只使用参考声道，
 * 合成各组独立的单声道成品，不跨组借用相似度。
 */

export const COMMON_ENTRY_LIMITS = Object.freeze({
  groupCountMin: 2,
  groupCountMax: 4,
  windowCountMin: 2,
  windowCountMax: 24,
  candidateCountMin: 1,
  candidateCountMax: 9,
  stepSeconds: 0.02,
  roundDigits: 6,
});

export class CommonStretchError extends Error {
  constructor(message, code = 'COMMON_INPUT_INVALID') {
    super(message);
    this.name = 'CommonStretchError';
    this.code = code;
  }
}

export class CommonPathError extends CommonStretchError {
  constructor(message) {
    super(message, 'NO_COMPLETE_COMMON_PATH');
    this.name = 'CommonPathError';
  }
}

const ROUND_SCALE = 10 ** COMMON_ENTRY_LIMITS.roundDigits;

export function commonStepFrames(rate) {
  if (!Number.isInteger(rate) || rate < limits.minRate || rate > limits.maxRate) {
    throw new CommonStretchError(`采样率须为 ${limits.minRate}–${limits.maxRate} Hz 的整数`);
  }
  return stationStepFrames(rate);
}

function isNumericChannel(value) {
  return ArrayBuffer.isView(value) && !(value instanceof DataView) && typeof value.length === 'number';
}

function normalizeGroup(input, index) {
  const audio = input?.audio ?? input;
  const rate = Number.isInteger(audio?.rate) ? audio.rate : input?.rate;
  const channels = audio?.channels ?? input?.channels;
  if (!Number.isInteger(rate)) throw new CommonStretchError(`第 ${index + 1} 组缺少有效采样率`);
  if (rate < limits.minRate || rate > limits.maxRate) {
    throw new CommonStretchError(`第 ${index + 1} 组采样率 ${rate} 不受支持`);
  }
  if (!Array.isArray(channels) || channels.length !== 2) {
    throw new CommonStretchError(`第 ${index + 1} 组必须是双声道 WAV（左参考、右节目）`);
  }
  const [reference, program] = channels;
  if (!isNumericChannel(reference) || !isNumericChannel(program)) {
    throw new CommonStretchError(`第 ${index + 1} 组声道数据无效`);
  }
  if (reference.length !== program.length) {
    throw new CommonStretchError(`第 ${index + 1} 组左右声道帧数不一致`);
  }
  return {
    name: input?.name ?? audio?.name ?? `第 ${index + 1} 组`,
    rate,
    frames: reference.length,
    reference,
    program,
  };
}

function normalizeCandidateLists(innerStarts, windowCount, frames, window) {
  const expectedLayers = windowCount - 2;
  if (!Array.isArray(innerStarts) || innerStarts.length !== expectedLayers) {
    throw new CommonStretchError(
      `共有 ${windowCount} 个窗，需要为 ${expectedLayers} 个中间窗各提供 1–9 个整数起点`,
    );
  }
  const maxStart = frames - window;
  return innerStarts.map((list, layerIndex) => {
    if (!Array.isArray(list) || list.length < COMMON_ENTRY_LIMITS.candidateCountMin
      || list.length > COMMON_ENTRY_LIMITS.candidateCountMax) {
      throw new CommonStretchError(
        `第 ${layerIndex + 1} 个中间窗必须提供 ${COMMON_ENTRY_LIMITS.candidateCountMin}–${COMMON_ENTRY_LIMITS.candidateCountMax} 个起点`,
      );
    }
    const starts = [];
    for (const rawStart of list) {
      if (typeof rawStart !== 'number' || !Number.isInteger(rawStart)) {
        throw new CommonStretchError(`第 ${layerIndex + 1} 个中间窗的起点必须是整数：${String(rawStart)}`);
      }
      if (rawStart < 0 || rawStart > maxStart) {
        throw new CommonStretchError(
          `第 ${layerIndex + 1} 个中间窗起点 ${rawStart} 越界，允许范围为 0–${maxStart}`,
        );
      }
      if (!starts.includes(rawStart)) starts.push(rawStart);
    }
    return starts.sort((a, b) => a - b);
  });
}

/**
 * 不去均值的归一化点积。能量为零时返回 null，表示该接缝不可用。
 */
export function referenceDotProduct(reference, previousStart, nextStart, count) {
  let dot = 0;
  let previousEnergy = 0;
  let nextEnergy = 0;
  for (let j = 0; j < count; j += 1) {
    const previous = reference[previousStart + j];
    const next = reference[nextStart + j];
    dot += previous * next;
    previousEnergy += previous * previous;
    nextEnergy += next * next;
  }
  if (previousEnergy <= 0 || nextEnergy <= 0) return null;
  const rho = dot / Math.sqrt(previousEnergy * nextEnergy);
  return { rho, previousEnergy, nextEnergy };
}

function roundedUnits(rho) {
  return Math.round(rho * ROUND_SCALE);
}

function evaluateSeam(groups, layerIndex, previousStart, nextStart, overlapFrames) {
  const seam = {
    index: layerIndex,
    previousWindow: layerIndex,
    nextWindow: layerIndex + 1,
    previousStart,
    nextStart,
    overlapFrames,
    available: true,
    worstUnits: null,
    groups: [],
  };
  let worstUnits = Number.POSITIVE_INFINITY;

  groups.forEach((group, groupIndex) => {
    // 前窗后半：previousStart + half 开始；后窗前半：nextStart 开始。
    const measurement = referenceDotProduct(
      group.reference,
      previousStart + overlapFrames,
      nextStart,
      overlapFrames,
    );
    if (!measurement) {
      seam.available = false;
      seam.groups.push({
        groupIndex,
        name: group.name,
        available: false,
        rho: null,
        units: null,
        rounded: null,
      });
      return;
    }
    const units = roundedUnits(measurement.rho);
    seam.groups.push({
      groupIndex,
      name: group.name,
      available: true,
      rho: measurement.rho,
      units,
      rounded: units / ROUND_SCALE,
      previousEnergy: measurement.previousEnergy,
      nextEnergy: measurement.nextEnergy,
    });
    if (units < worstUnits) worstUnits = units;
  });

  if (seam.available) seam.worstUnits = worstUnits;
  return seam;
}

function edgeKey(layerIndex, previousStart, nextStart) {
  return `${layerIndex}:${previousStart}:${nextStart}`;
}

/**
 * 在候选起点的分层图中选择全片瓶颈最高、并列时字典序最小的路径。
 *
 * 每个接缝的边权是“所有组、该接缝”四舍五入到六位小数后的最小点积整数单位；
 * 任一组任一侧半窗无能量的边不进入图。使用阈值可达性和后缀回溯，
 * 避免 24 个窗、每层 9 个候选时做笛卡尔积。
 */
export function selectCommonPath(groups, options) {
  const normalizedGroups = groups.map(normalizeGroup);
  if (normalizedGroups.length < COMMON_ENTRY_LIMITS.groupCountMin
    || normalizedGroups.length > COMMON_ENTRY_LIMITS.groupCountMax) {
    throw new CommonStretchError(
      `共同入口一次接收 ${COMMON_ENTRY_LIMITS.groupCountMin}–${COMMON_ENTRY_LIMITS.groupCountMax} 组 WAV`,
    );
  }

  const windowCount = options?.windowCount ?? options?.windows;
  if (!Number.isInteger(windowCount)
    || windowCount < COMMON_ENTRY_LIMITS.windowCountMin
    || windowCount > COMMON_ENTRY_LIMITS.windowCountMax) {
    throw new CommonStretchError(
      `窗数须为 ${COMMON_ENTRY_LIMITS.windowCountMin}–${COMMON_ENTRY_LIMITS.windowCountMax} 的整数`,
    );
  }

  const rate = normalizedGroups[0].rate;
  const frames = normalizedGroups[0].frames;
  for (const group of normalizedGroups.slice(1)) {
    if (group.rate !== rate) throw new CommonStretchError('所有 WAV 的采样率必须相同');
    if (group.frames !== frames) throw new CommonStretchError('所有 WAV 的帧数必须相同');
  }

  const stepFrames = commonStepFrames(rate);
  const overlapFrames = stepFrames;
  const windowFrames = stepFrames * 2;
  const targetFrames = (windowCount + 1) * stepFrames;
  const lastStart = frames - windowFrames;
  if (lastStart < 0) {
    throw new CommonStretchError(`源录音 ${frames} 帧少于共同窗长 ${windowFrames} 帧`);
  }

  const innerStarts = options.innerStarts ?? options.candidateStarts ?? options.starts ?? [];
  const candidateLayers = normalizeCandidateLists(innerStarts, windowCount, frames, windowFrames);
  const layers = [[0], ...candidateLayers, [lastStart]];

  const edgesByLayer = Array.from({ length: windowCount - 1 }, () => []);
  const edgeByKey = new Map();
  for (let layerIndex = 0; layerIndex < windowCount - 1; layerIndex += 1) {
    for (const previousStart of layers[layerIndex]) {
      for (const nextStart of layers[layerIndex + 1]) {
        // 一路选下来的源起点不能回退。
        if (previousStart > nextStart) continue;
        const seam = evaluateSeam(
          normalizedGroups,
          layerIndex,
          previousStart,
          nextStart,
          overlapFrames,
        );
        const edge = {
          layerIndex,
          previousStart,
          nextStart,
          seam,
          weight: seam.worstUnits,
        };
        edgesByLayer[layerIndex].push(edge);
        edgeByKey.set(edgeKey(layerIndex, previousStart, nextStart), edge);
      }
    }
  }

  const weights = [...new Set(
    edgesByLayer.flat().map(edge => edge.weight).filter(weight => weight !== null),
  )].sort((a, b) => a - b);

  const hasPathAtThreshold = (threshold) => {
    let reachable = new Set([0]);
    for (let layerIndex = 0; layerIndex < windowCount - 1; layerIndex += 1) {
      const nextReachable = new Set();
      for (const edge of edgesByLayer[layerIndex]) {
        if (edge.weight === null || edge.weight < threshold) continue;
        if (reachable.has(edge.previousStart)) nextReachable.add(edge.nextStart);
      }
      reachable = nextReachable;
      if (reachable.size === 0) return false;
    }
    return reachable.has(lastStart);
  };

  if (weights.length === 0 || !hasPathAtThreshold(weights[0])) {
    throw new CommonPathError('没有完整路径：候选起点不单调，或某条接缝在某组参考半窗中无能量');
  }

  let low = 0;
  let high = weights.length - 1;
  let bestWeightIndex = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (hasPathAtThreshold(weights[middle])) {
      bestWeightIndex = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const bestWeight = weights[bestWeightIndex];

  // 后缀可达集合用于在最高成绩路径中按成品窗顺序取最小起点。
  const suffixReachable = Array.from({ length: windowCount }, () => new Set());
  suffixReachable[windowCount - 1].add(lastStart);
  for (let layerIndex = windowCount - 2; layerIndex >= 0; layerIndex -= 1) {
    for (const edge of edgesByLayer[layerIndex]) {
      if (edge.weight === null || edge.weight < bestWeight) continue;
      if (suffixReachable[layerIndex + 1].has(edge.nextStart)) {
        suffixReachable[layerIndex].add(edge.previousStart);
      }
    }
  }

  const starts = [0];
  for (let layerIndex = 0; layerIndex < windowCount - 1; layerIndex += 1) {
    const previousStart = starts[layerIndex];
    let chosen = null;
    for (const nextStart of layers[layerIndex + 1]) {
      if (previousStart > nextStart) continue;
      const edge = edgeByKey.get(edgeKey(layerIndex, previousStart, nextStart));
      if (!edge || edge.weight === null || edge.weight < bestWeight) continue;
      if (!suffixReachable[layerIndex + 1].has(nextStart)) continue;
      chosen = nextStart;
      break; // 各层候选已升序，第一个可行者就是该窗最小起点。
    }
    if (chosen === null) throw new CommonPathError('最高成绩路径重建失败');
    starts.push(chosen);
  }

  const seams = starts.slice(0, -1).map((previousStart, layerIndex) => {
    const nextStart = starts[layerIndex + 1];
    const edge = edgeByKey.get(edgeKey(layerIndex, previousStart, nextStart));
    if (!edge) throw new CommonPathError('选中路径缺少接缝评估');
    return edge.seam;
  });

  const selection = {
    rate,
    sourceFrames: frames,
    frames: targetFrames,
    windowCount,
    stepFrames,
    windowFrames,
    overlapFrames,
    starts,
    scoreUnits: bestWeight,
    score: bestWeight / ROUND_SCALE,
    seams,
    groups: normalizedGroups,
  };
  return selection;
}

function clampCorrelation(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * 按题定公式为一组节目合成单声道成品。只使用该组右声道节目和该组自己的点积。
 */
export function synthesizeCommonGroup(group, selection, groupIndex) {
  const { stepFrames: hop, windowCount, starts, seams, frames: targetFrames } = selection;
  const overlapFrames = hop;
  const output = new Float64Array(targetFrames);
  const program = group.program;

  // 成品开头的非重叠区：第一窗的前半。
  for (let j = 0; j < hop; j += 1) output[j] = program[starts[0] + j];

  for (let seamIndex = 0; seamIndex < windowCount - 1; seamIndex += 1) {
    const seam = seams[seamIndex];
    const measurement = seam.groups[groupIndex];
    if (!measurement?.available || measurement.rho === null) {
      throw new CommonPathError('选中的完整路径包含不可用接缝');
    }
    // 合成使用未舍入点积，并限制到 [0,1]。
    const rho = clampCorrelation(measurement.rho);
    const previousStart = starts[seamIndex];
    const nextStart = starts[seamIndex + 1];
    const outputStart = (seamIndex + 1) * hop;

    for (let j = 0; j < overlapFrames; j += 1) {
      const t = j / overlapFrames;
      const previousWeight = 1 - t;
      const nextWeight = t;
      const previousSample = program[previousStart + overlapFrames + j];
      const nextSample = program[nextStart + j];
      const mixed = previousWeight * previousSample + nextWeight * nextSample;
      const levelCompensation = Math.sqrt(
        previousWeight * previousWeight
        + nextWeight * nextWeight
        + 2 * previousWeight * nextWeight * rho,
      );
      output[outputStart + j] = mixed / levelCompensation;
    }
  }

  // 成品末尾的非重叠区：最后一窗的后半。
  const tailOutputStart = windowCount * hop;
  const lastStart = starts[windowCount - 1];
  for (let j = 0; j < hop; j += 1) {
    output[tailOutputStart + j] = program[lastStart + overlapFrames + j];
  }

  return {
    name: group.name,
    groupIndex,
    audio: { rate: selection.rate, channels: [output] },
    starts: [...starts],
    score: selection.score,
    seamScores: seams.map(seam => seam.groups[groupIndex]),
  };
}

/**
 * 共同伸缩入口：校验、选路，并为每组节目生成一条独立单声道音频。
 * 没有完整路径时抛出 CommonPathError，调用方必须保留上一次成功成品。
 */
export function stretchCommon(input) {
  const groups = input?.groups;
  if (!Array.isArray(groups)) throw new CommonStretchError('缺少 groups：需要 2–4 组双声道 WAV 音频');
  const selection = selectCommonPath(groups, input);
  const outputs = selection.groups.map((group, groupIndex) =>
    synthesizeCommonGroup(group, selection, groupIndex));
  return {
    entry: 'common-multi-group',
    ...selection,
    outputs,
    products: outputs,
  };
}

export const stretchCommonEnsemble = stretchCommon;
