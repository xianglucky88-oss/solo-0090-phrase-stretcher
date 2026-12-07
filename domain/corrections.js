const EPS = 1e-9;
const RATIO_LIMIT = 2;
const QUANT = 1 / 32768;
const DEFAULT_GUARD_SECONDS = .005;

import { cloneAudio } from './matrix.js';

function finite(value, name) {
  if (!Number.isFinite(value)) throw new Error(`${name}必须是数字`);
  return value;
}

export function validateMarks(marks, originalRate, backupRate) {
  finite(originalRate, '原录采样率');
  finite(backupRate, '备份采样率');
  if (!marks || !marks.length) throw new Error('请至少给出两个对拍标记');
  const list = marks.map(mark => {
    if (!mark || typeof mark !== 'object') throw new Error('对拍标记缺少字段');
    const original = finite(mark.original, '对拍标记的原录时刻');
    const backup = finite(mark.backup, '对拍标记的备份时刻');
    if (original < 0 || backup < 0) throw new Error('对拍时刻不能为负');
    return { original, backup };
  });
  list.sort((a, b) => a.original - b.original || a.backup - b.backup);
  for (let i = 1; i < list.length; i++) {
    if (list[i].original - list[i - 1].original < 1 / originalRate - EPS) {
      throw new Error('对拍标记矛盾：两名标记落在同一原录时刻');
    }
    if (list[i].backup - list[i - 1].backup < 1 / backupRate - EPS) {
      throw new Error('对拍标记矛盾：原录时刻递增时备份时刻没有同向递增');
    }
  }
  const unique = [];
  for (const mark of list) {
    const previous = unique.at(-1);
    if (previous && previous.original === mark.original && previous.backup === mark.backup) continue;
    unique.push(mark);
  }
  if (unique.length < 2) throw new Error('请至少给出两个不同的对拍标记');
  return unique;
}

/** 相邻标记之间按时速差线性对应；标记范围之外返回 null，绝不外推。 */
export function makeCorrespondence({ marks, originalRate, backupRate, backupFrames }) {
  const span = { start: marks[0].original, end: marks.at(-1).original };
  function locate(seconds) {
    if (!Number.isFinite(seconds) || seconds < span.start - EPS || seconds > span.end + EPS) return null;
    for (let i = 0; i < marks.length - 1; i++) {
      const left = marks[i], right = marks[i + 1];
      if (seconds <= right.original + EPS) {
        const speed = (right.backup - left.backup) / (right.original - left.original);
        return { position: left.backup + speed * (seconds - left.original), speed };
      }
    }
    return null;
  }
  function mapFrame(frame) {
    const point = locate(frame / originalRate);
    if (!point) return null;
    const position = point.position * backupRate;
    if (position < 0 || position > backupFrames - 1 + EPS) return null;
    return { position: Math.min(backupFrames - 1, Math.max(0, position)), speed: point.speed };
  }
  return { span, marks, locate, mapFrame, originalRate, backupRate, backupFrames };
}

/** 备份时刻处按相邻备份帧取线性值。 */
export function readBackupSamples(channels, position) {
  const length = channels[0].length;
  const index = Math.floor(position);
  const next = Math.min(length - 1, index + 1);
  const weight = position - index;
  return channels.map(channel => channel[index] * (1 - weight) + channel[next] * weight);
}

function clipHalfPlane(polygon, a, b, c) {
  const norm = Math.hypot(a, b);
  if (norm < EPS) return c <= EPS ? polygon : [];
  a /= norm; b /= norm; c /= norm;
  const out = [];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i];
    const q = polygon[(i + 1) % polygon.length];
    const fp = a * p[0] + b * p[1] + c;
    const fq = a * q[0] + b * q[1] + c;
    const pin = fp <= EPS;
    const qin = fq <= EPS;
    if (pin) out.push(p);
    if (pin !== qin) {
      const t = fp / (fp - fq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  const merged = [];
  for (const point of out) {
    const previous = merged.at(-1);
    if (previous && Math.hypot(point[0] - previous[0], point[1] - previous[1]) < 1e-12) continue;
    merged.push(point);
  }
  if (merged.length > 1) {
    const first = merged[0], last = merged.at(-1);
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-12) merged.pop();
  }
  return merged.length >= 3 ? merged : [];
}

/**
 * 所有能让每个见证帧满足 |原样 - (比例甲*备份甲 + 比例乙*备份乙)| <= 误差 的固定比例。
 * 比例限制在 [-2, 2]，结果是凸多边形的顶点。
 */
export function fitPolygon(observations, tolerance) {
  let polygon = [[-RATIO_LIMIT, -RATIO_LIMIT], [RATIO_LIMIT, -RATIO_LIMIT], [RATIO_LIMIT, RATIO_LIMIT], [-RATIO_LIMIT, RATIO_LIMIT]];
  for (const { original, first, second } of observations) {
    polygon = clipHalfPlane(polygon, -first, -second, original - tolerance);
    if (!polygon.length) return [];
    polygon = clipHalfPlane(polygon, first, second, -original - tolerance);
    if (!polygon.length) return [];
  }
  return polygon;
}

export function polygonRange(polygon, first, second) {
  let low = Infinity, high = -Infinity;
  for (const [alpha, beta] of polygon) {
    const value = alpha * first + beta * second;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return [low, high];
}

export function polygonBounds(polygon) {
  let alphaLow = Infinity, alphaHigh = -Infinity, betaLow = Infinity, betaHigh = -Infinity;
  for (const [alpha, beta] of polygon) {
    alphaLow = Math.min(alphaLow, alpha);
    alphaHigh = Math.max(alphaHigh, alpha);
    betaLow = Math.min(betaLow, beta);
    betaHigh = Math.max(betaHigh, beta);
  }
  return { alpha: [alphaLow, alphaHigh], beta: [betaLow, betaHigh] };
}

function normalizeGaps(gaps, length, channelCount) {
  if (!gaps || !gaps.length) throw new Error('请先标出缺口');
  const grouped = new Map();
  for (const gap of gaps) {
    if (!gap || typeof gap !== 'object') throw new Error('缺口缺少字段');
    const channel = gap.channel, start = gap.start, end = gap.end;
    if (!Number.isInteger(channel) || channel < 0 || channel >= channelCount) throw new Error('缺口声道超出原录范围');
    if (!Number.isInteger(start) || !Number.isInteger(end)) throw new Error('缺口起止帧须为整数');
    if (start < 0 || end >= length || start > end) throw new Error('缺口须落在原录的帧范围内');
    if (!grouped.has(channel)) grouped.set(channel, []);
    grouped.get(channel).push({ channel, start, end });
  }
  for (const [channel, list] of grouped) {
    list.sort((a, b) => a.start - b.start);
    const merged = [];
    for (const gap of list) {
      const previous = merged.at(-1);
      if (previous && gap.start <= previous.end + 1) previous.end = Math.max(previous.end, gap.end);
      else merged.push({ ...gap });
    }
    grouped.set(channel, merged);
  }
  return grouped;
}

function overlapsGap(frame, gaps, guard) {
  for (const gap of gaps) {
    if (frame >= gap.start - guard && frame <= gap.end + guard) return true;
    if (gap.start > frame) break;
  }
  return false;
}


/** 只写缺口内样点；首末样点还须落在相邻保留样点的最大样值差之内。 */
function chooseGapValues({ gap, correspondence, backup, polygon, tolerance, maxStep, length, channel }) {
  const startPoint = correspondence.mapFrame(gap.start);
  const endPoint = correspondence.mapFrame(gap.end);
  if (!startPoint || !endPoint) return { state: 'undetermined', reason: '缺口落在对拍标记的对应范围外，不得外推' };
  const frames = [];
  const previous = gap.start > 0 ? channel[gap.start - 1] : null;
  const following = gap.end < length - 1 ? channel[gap.end + 1] : null;
  for (let frame = gap.start; frame <= gap.end; frame++) {
    const mapped = correspondence.mapFrame(frame);
    if (!mapped) return { state: 'undetermined', reason: '缺口落在对拍标记的对应范围外，不得外推' };
    const [first, second] = readBackupSamples(backup.channels, mapped.position);
    const [rawLow, rawHigh] = polygonRange(polygon, first, second);
    const low = rawHigh - tolerance, high = rawLow + tolerance;
    if (low > high + EPS) {
      return { state: 'undetermined', reason: '见证成立，但各合格比例在缺口内的预期相差超出交件误差' };
    }
    frames.push({ low, high, rawLow, rawHigh });
  }
  const first = frames[0], last = frames.at(-1);
  const clamp = (target, anchor) => {
    target.low = Math.max(target.low, anchor - maxStep);
    target.high = Math.min(target.high, anchor + maxStep);
  };
  if (previous !== null) clamp(first, previous);
  if (following !== null) clamp(last, following);
  if (first.low > first.high + EPS || last.low > last.high + EPS) {
    return { state: 'undetermined', reason: '缺口接回原音的两处边界超出最大相邻样值差' };
  }
  const values = frames.map(({ low, high }) => (low + high) / 2);
  values[0] = (first.low + first.high) / 2;
  values[values.length - 1] = (last.low + last.high) / 2;
  for (let i = 0; i < values.length; i++) {
    values[i] = Math.max(-1, Math.min(1, Math.round(values[i] * 32768) / 32768));
  }
  let maxError = 0;
  for (let i = 0; i < values.length; i++) {
    maxError = Math.max(maxError, frames[i].rawHigh - values[i], values[i] - frames[i].rawLow);
  }
  if (maxError > tolerance + QUANT + EPS) {
    return { state: 'undetermined', reason: '修补值无法同时落在各合格比例的交件误差内' };
  }
  const entryStep = previous === null ? null : values[0] - previous;
  const exitStep = following === null ? null : following - values.at(-1);
  if (entryStep !== null && Math.abs(entryStep) > maxStep + EPS) {
    return { state: 'undetermined', reason: '缺口接回原音的两处边界超出最大相邻样值差' };
  }
  if (exitStep !== null && Math.abs(exitStep) > maxStep + EPS) {
    return { state: 'undetermined', reason: '缺口接回原音的两处边界超出最大相邻样值差' };
  }
  return { state: 'repairable', values, entryStep, exitStep, maxError };
}

function witnessSegments(observations, gaps) {
  const segments = [];
  let open = null;
  for (const observation of observations) {
    if (open && observation.frame !== open.end + 1) {
      segments.push(open);
      open = null;
    }
    if (!open) open = { start: observation.frame, end: observation.frame, backupStart: observation.position, backupEnd: observation.position, frames: 0 };
    open.end = observation.frame;
    open.backupEnd = observation.position;
    open.frames++;
  }
  if (open) segments.push(open);
  void gaps;
  return segments;
}

export function repairRecording(original, backup, options = {}) {
  if (!original?.channels?.length) throw new Error('缺少原录');
  if (!backup?.channels?.length) throw new Error('缺少备份录音');
  if (backup.channels.length !== 2) throw new Error('备份录音须包含两条声道');
  const witnessTolerance = finite(options.witnessTolerance ?? .01, '见证误差范围');
  const deliveryTolerance = finite(options.deliveryTolerance ?? .01, '交件误差');
  const maxStep = finite(options.maxStep ?? .25, '最大相邻样值差');
  if (witnessTolerance < 0 || deliveryTolerance < 0 || maxStep < 0) throw new Error('误差与样值差不能为负');
  const length = original.channels[0].length;
  const rate = original.rate;
  const guard = Math.max(1, Math.round(rate * (options.guardSeconds ?? DEFAULT_GUARD_SECONDS)));
  const gaps = normalizeGaps(options.gaps, length, original.channels.length);
  const marks = validateMarks(options.marks, original.rate, backup.rate);
  const correspondence = makeCorrespondence({
    marks, originalRate: original.rate, backupRate: backup.rate, backupFrames: backup.channels[0].length,
  });
  const backupFrames = backup.channels[0].length;
  const firstFrame = Math.max(0, Math.ceil(correspondence.span.start * rate));
  const lastFrame = Math.min(length - 1, Math.floor(correspondence.span.end * rate));
  const spanBackupStart = correspondence.mapFrame(firstFrame)?.position ?? null;
  const spanBackupEnd = correspondence.mapFrame(lastFrame)?.position ?? null;
  const output = cloneAudio(original);
  const sides = [];
  for (let channelIndex = 0; channelIndex < original.channels.length; channelIndex++) {
    const channelGaps = gaps.get(channelIndex) ?? [];
    if (!channelGaps.length) continue;
    const channel = original.channels[channelIndex];
    const observations = [];
    for (let frame = firstFrame; frame <= lastFrame; frame++) {
      const mapped = correspondence.mapFrame(frame);
      if (!mapped || overlapsGap(frame, channelGaps, guard)) continue;
      const [first, second] = readBackupSamples(backup.channels, mapped.position);
      observations.push({ frame, original: channel[frame], first, second, position: mapped.position });
    }
    const side = { channel: channelIndex, witnessFrames: observations.length, gaps: [], segments: [] };
    if (!observations.length) {
      side.state = 'undetermined';
      side.reason = '对拍范围内没有正常见证帧，缺口无法确定';
      for (const gap of channelGaps) side.gaps.push({ ...gap, state: 'undetermined', backupStart: null, backupEnd: null });
      sides.push(side);
      continue;
    }
    const polygon = fitPolygon(observations, witnessTolerance);
    if (!polygon.length) {
      side.state = 'conflict';
      side.reason = '见证矛盾：没有任何一组固定比例能让全部正常见证帧落在此误差范围内';
      for (const gap of channelGaps) side.gaps.push({ ...gap, state: 'conflict', backupStart: null, backupEnd: null });
      sides.push(side);
      continue;
    }
    side.bounds = polygonBounds(polygon);
    side.ratios = polygon.map(([alpha, beta]) => [alpha, beta]);
    side.segments = witnessSegments(observations);
    const tolerance = Math.max(0, deliveryTolerance - QUANT);
    const plans = channelGaps.map(gap => {
      const plan = chooseGapValues({ gap, correspondence, backup, polygon, tolerance, maxStep, length, channel });
      return {
        gap, plan,
        backupStart: correspondence.mapFrame(gap.start)?.position ?? null,
        backupEnd: correspondence.mapFrame(gap.end)?.position ?? null,
      };
    });
    const failing = plans.find(({ plan }) => plan.state !== 'repairable');
    if (failing) {
      side.state = failing.plan.state;
      side.reason = failing.plan.reason;
      for (const { gap, backupStart, backupEnd } of plans) {
        side.gaps.push({ ...gap, state: failing.plan.state, backupStart, backupEnd });
      }
    } else {
      side.state = 'repairable';
      side.reason = '见证成立，缺口可按共同比例补录';
      side.maxError = 0;
      for (const { gap, plan, backupStart, backupEnd } of plans) {
        for (let i = 0; i < plan.values.length; i++) output.channels[channelIndex][gap.start + i] = plan.values[i];
        side.maxError = Math.max(side.maxError, plan.maxError);
        side.gaps.push({
          ...gap, state: 'repairable', backupStart, backupEnd,
          entryStep: plan.entryStep, exitStep: plan.exitStep,
        });
      }
    }
    sides.push(side);
  }
  return {
    audio: output, sides, marks,
    span: { ...correspondence.span, backupStart: spanBackupStart, backupEnd: spanBackupEnd },
    gaps, backupFrames, rate: rate, backupRate: backup.rate,
  };
}

/** 核对交付样点：保留帧须与原录逐样值一致，修补帧须落在交件误差内。 */
export function verifyRepair(result, originalAudio, backup, options = {}) {
  const deliveryTolerance = finite(options.deliveryTolerance ?? .01, '交件误差');
  const messages = [];
  for (const side of result.sides) {
    const channel = originalAudio.channels[side.channel];
    const patched = new Set();
    for (const gap of side.gaps) {
      if (gap.state !== 'repairable') continue;
      for (let frame = gap.start; frame <= gap.end; frame++) patched.add(frame);
    }
    for (let frame = 0; frame < channel.length; frame++) {
      const before = channel[frame];
      const after = result.audio.channels[side.channel][frame];
      if (!patched.has(frame) && after !== before) {
        messages.push(`声道 ${side.channel + 1} 第 ${frame} 帧在缺口外被改动`);
        break;
      }
    }
    if (side.state !== 'repairable') {
      messages.push(`声道 ${side.channel + 1} 保留缺口：${side.reason}`);
      continue;
    }
    if (side.maxError > deliveryTolerance + EPS + QUANT) {
      messages.push(`声道 ${side.channel + 1} 的修补偏差 ${side.maxError.toFixed(4)} 超出交件误差`);
    }
    const maxStep = finite(options.maxStep ?? .25, '最大相邻样值差');
    for (const gap of side.gaps) {
      const entry = gap.start > 0 ? channel[gap.start - 1] : null;
      const exit = gap.end < channel.length - 1 ? channel[gap.end + 1] : null;
      const output = result.audio.channels[side.channel];
      if (entry !== null && Math.abs(output[gap.start] - entry) > maxStep + QUANT + EPS) {
        messages.push(`声道 ${side.channel + 1} 缺口起点的相邻样值差超出上限`);
      }
      if (exit !== null && Math.abs(exit - output[gap.end]) > maxStep + QUANT + EPS) {
        messages.push(`声道 ${side.channel + 1} 缺口终点的相邻样值差超出上限`);
      }
    }
  }
  void backup;
  return { ok: messages.length === 0, messages, maxError: Math.max(0, ...result.sides.map(side => side.maxError ?? 0)) };
}
