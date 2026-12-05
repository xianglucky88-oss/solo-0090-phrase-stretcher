import { windowWeights } from './windows.js';

const MAX_SEGMENTS = 8;
const MAX_REPLACEMENTS = 2;

function clampPcm(value) {
  return Math.min(32767, Math.max(-32768, Math.round(value)));
}

function quantizePcm(value) {
  return clampPcm(value * 32768);
}

function toPcm(audio) {
  const length = audio.channels[0].length;
  return audio.channels.map(channel => {
    const out = new Int16Array(length);
    for (let i = 0; i < length; i++) out[i] = quantizePcm(channel[i]);
    return out;
  });
}

export function pcmToAudio(pcm, rate) {
  return {
    rate,
    channels: pcm.map(channel => {
      const out = new Float32Array(channel.length);
      for (let i = 0; i < channel.length; i++) out[i] = channel[i] / 32768;
      return out;
    })
  };
}

export function frameCount(audio) {
  return audio.channels[0].length;
}

export function channelCount(audio) {
  return audio.channels.length;
}

// Exact identity is every PCM16 sample value, the rate, the channel count and
// the frame count. Filenames never participate.
export function sameOriginal(first, second) {
  if (first.rate !== second.rate || channelCount(first) !== channelCount(second) || frameCount(first) !== frameCount(second)) {
    return false;
  }
  const a = first.channels.map(channel => Int16Array.from(channel, sample => quantizePcm(sample)));
  const b = second.channels.map(channel => Int16Array.from(channel, sample => quantizePcm(sample)));
  for (let c = 0; c < a.length; c++) {
    for (let i = 0; i < a[c].length; i++) if (a[c][i] !== b[c][i]) return false;
  }
  return true;
}

function fnvStep(hash, value) {
  return Math.imul(hash ^ (value & 0xffff), 16777619) >>> 0;
}

export function originalFingerprint(audio) {
  const pcm = toPcm(audio);
  let low = 2166136261, high = 4018200721;
  for (const channel of pcm) {
    for (let i = 0; i < channel.length; i++) {
      low = fnvStep(low, channel[i] & 0xffff);
      high = fnvStep(high, (channel[i] >>> 8) & 0xffff);
    }
  }
  return `${audio.rate}:${channelCount(audio)}:${frameCount(audio)}:${low.toString(16)}:${high.toString(16)}`;
}

function validCoverage(grains, frames) {
  let cursor = 0;
  const sorted = [...grains].sort((a, b) => a.output - b.output);
  for (const grain of sorted) {
    if (grain.output > cursor) return false;
    cursor = Math.max(cursor, grain.output + grain.window);
    if (cursor >= frames) return true;
  }
  return cursor >= frames;
}

/**
 * Freeze one delivered version with its actual PCM16 samples, plus the exact
 * source windows and blend weights it used. A later revision reuses this
 * archive and never searches for new seams.
 */
export function archiveDelivery({ label, ratio, original, delivered }) {
  if (typeof label !== 'string' || !label) throw new Error('留档需要一个版本名称');
  if (!original || !delivered || !delivered.audio || !Array.isArray(delivered.grains) || delivered.grains.length === 0) {
    throw new Error('留档需要原录和完整交付结果');
  }
  const sourceFrames = frameCount(original);
  const outFrames = frameCount(delivered.audio);
  if (channelCount(delivered.audio) !== channelCount(original) || delivered.audio.rate !== original.rate) {
    throw new Error('交付件与原录的采样规格不一致');
  }
  const weightsBySize = new Map();
  const grains = delivered.grains.map(grain => {
    const { output, nominal, start, score, window } = grain;
    if (![output, nominal, start, window].every(Number.isInteger) || window < 1) throw new Error('交付结果包含无效源窗');
    if (output < 0 || output + window > outFrames || start < 0 || start + window > sourceFrames) throw new Error('源窗越过素材边界');
    if (score !== null && !Number.isFinite(score)) throw new Error('交付结果包含无效对齐分数');
    if (!weightsBySize.has(window)) weightsBySize.set(window, windowWeights(window));
    return { output, nominal, start, score, window };
  });
  if (!validCoverage(grains, outFrames)) throw new Error('交付结果没有覆盖全部输出帧');
  return {
    label,
    ratio,
    rate: original.rate,
    channels: channelCount(original),
    frames: outFrames,
    sourceFrames,
    fingerprint: originalFingerprint(original),
    originalPcm: toPcm(original),
    originalSamples: original.channels.map(channel => channel.slice()),
    pcm: toPcm(delivered.audio),
    grains,
    _weightsBySize: weightsBySize,
    _parts: null,
    _usage: null
  };
}

function partsFor(delivery, frame) {
  if (!delivery._parts) {
    delivery._parts = new Map();
    for (const grain of delivery.grains) {
      const weights = delivery._weightsBySize.get(grain.window);
      for (let i = 0; i < grain.window; i++) {
        const output = grain.output + i;
        if (output >= delivery.frames) continue;
        let list = delivery._parts.get(output);
        if (!list) delivery._parts.set(output, list = []);
        list.push({ grain, index: i, weight: weights[i], sourceFrame: grain.start + i });
      }
    }
  }
  return delivery._parts.get(frame) ?? [];
}

function usageFor(delivery) {
  if (!delivery._usage) {
    const usage = new Map();
    for (const grain of delivery.grains) {
      for (let i = 0; i < grain.window; i++) {
        const source = grain.start + i;
        const output = grain.output + i;
        if (output >= delivery.frames) continue;
        let list = usage.get(source);
        if (!list) usage.set(source, list = []);
        list.push(output);
      }
    }
    delivery._usage = usage;
  }
  return delivery._usage;
}

// Effective weights after normalization at one output frame.
function contributions(delivery, frame) {
  const parts = partsFor(delivery, frame);
  let total = 0;
  for (const part of parts) total += part.weight;
  return { parts, total };
}

// Rebuild one output frame exactly as the archived version did: same source
// windows, same weights, same Float32 accumulation and PCM16 quantization.
// `overlay` maps replaced source frames to their new Int16 sample arrays.
function frameValues(delivery, overlay, frame) {
  const { parts, total } = contributions(delivery, frame);
  const acc = new Float64Array(delivery.channels);
  for (const part of parts) {
    const replaced = overlay.get(part.sourceFrame);
    for (let c = 0; c < delivery.channels; c++) {
      const sample = replaced ? replaced[c] / 32768 : delivery.originalSamples[c][part.sourceFrame];
      acc[c] = Math.fround(acc[c] + part.weight * sample);
    }
  }
  const values = new Int16Array(delivery.channels);
  if (total > 0) for (let c = 0; c < delivery.channels; c++) values[c] = quantizePcm(Math.fround(acc[c] / total));
  return values;
}

function pcmOf(audio) {
  return toPcm(audio);
}

function validateReplacement(replacement, index, { rate, channels, length }) {
  const bad = `第 ${index + 1} 份替代录音须与原录同采样率、同声道数且与范围同帧数`;
  if (!replacement || !Array.isArray(replacement.channels) || replacement.channels.length !== channels) throw new Error(bad);
  if (replacement.rate !== rate) throw new Error(bad);
  for (const channel of replacement.channels) {
    if (!channel || channel.length !== length) throw new Error(bad);
  }
  return toPcm(replacement);
}

/**
 * Merge independently archived versions into one revision ticket. Every
 * version must carry the same original PCM16 samples, so a same-named,
 * same-length file with different samples cannot be mixed in.
 */
export function createRevisionTicket({ original, deliveries, marks = [], ranges = [] }) {
  if (!original || !deliveries || deliveries.length === 0) throw new Error('返修单需要原录和至少一个留档版本');
  const spec = { rate: original.rate, channels: channelCount(original), frames: frameCount(original) };
  for (const delivery of deliveries) {
    if (delivery.rate !== spec.rate || delivery.channels !== spec.channels || delivery.sourceFrames !== spec.frames) {
      throw new Error(`版本「${delivery.label}」的原录采样规格不一致`);
    }
    const stored = pcmToAudio(delivery.originalPcm, delivery.rate);
    if (!sameOriginal(original, stored)) {
      throw new Error(`版本「${delivery.label}」的原录样值与返修单原录不同，拒绝混用不同原录`);
    }
  }
  if (ranges.length > MAX_SEGMENTS) throw new Error(`可替换范围最多 ${MAX_SEGMENTS} 段`);

  const preparedRanges = ranges.map((range, index) => {
    const start = range.start, length = range.length;
    if (!Number.isInteger(start) || !Number.isInteger(length) || start < 0 || length < 1 || start + length > spec.frames) {
      throw new Error(`第 ${index + 1} 段范围越过原录边界`);
    }
    const replacements = range.replacements ?? [];
    if (replacements.length < 1 || replacements.length > MAX_REPLACEMENTS) {
      throw new Error(`第 ${index + 1} 段须提供 1–${MAX_REPLACEMENTS} 份替代录音`);
    }
    const pcm = replacements.map((replacement, option) => validateReplacement(replacement, option, { ...spec, length }));
    return { index, start, length, end: start + length, pcm };
  });
  for (let i = 0; i < preparedRanges.length; i++) {
    for (let j = i + 1; j < preparedRanges.length; j++) {
      const a = preparedRanges[i], b = preparedRanges[j];
      if (a.start < b.end && b.start < a.end) throw new Error(`第 ${i + 1} 段与第 ${j + 1} 段范围重叠`);
    }
  }

  const preparedMarks = marks.map((mark, index) => {
    const delivery = deliveries[mark.delivery];
    if (!delivery) throw new Error(`第 ${index + 1} 条审听标记指向不存在的版本`);
    const { frame, channel, min, max } = mark;
    if (!Number.isInteger(frame) || frame < 0 || frame >= delivery.frames) throw new Error(`第 ${index + 1} 条审听标记的输出帧越界`);
    if (!Number.isInteger(channel) || channel < 0 || channel >= delivery.channels) throw new Error(`第 ${index + 1} 条审听标记的声道越界`);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < -32768 || max > 32767 || min > max) {
      throw new Error(`第 ${index + 1} 条审听标记的样值区间无效`);
    }
    return { delivery: mark.delivery, frame, channel, min, max };
  });

  if (preparedRanges.length === 0) throw new Error('返修单至少需要一段可替换范围');
  return { original, originalPcm: pcmOf(original), spec, deliveries, marks: preparedMarks, ranges: preparedRanges, _effects: new Map() };
}

function optionsFor(range) {
  return range.pcm.length + 1; // keep the original first, then listed replacements
}

function enumerateChoices(ranges, visit) {
  const choices = new Array(ranges.length).fill(0);
  let total = 1;
  for (const range of ranges) total *= optionsFor(range);
  for (let code = 0; code < total; code++) {
    let value = code;
    for (let i = 0; i < ranges.length; i++) {
      choices[i] = value % optionsFor(ranges[i]);
      value = Math.floor(value / optionsFor(ranges[i]));
    }
    visit(choices);
  }
}

// Source frames and per-channel output frames a given range/choice disturbs.
function rangeEffect(ticket, deliveryIndex, rangeIndex, choice) {
  const key = `${deliveryIndex}:${rangeIndex}:${choice}`;
  let effect = ticket._effects.get(key);
  if (effect) return effect;
  const delivery = ticket.deliveries[deliveryIndex];
  const range = ticket.ranges[rangeIndex];
  effect = {
    overlay: new Map(),
    changed: Array.from({ length: delivery.channels }, () => new Set())
  };
  if (choice !== 0) {
    const replacement = range.pcm[choice - 1];
    const usage = usageFor(delivery);
    for (let i = 0; i < range.length; i++) {
      const source = range.start + i;
      const sample = replacement.map(channel => channel[i]);
      effect.overlay.set(source, sample);
      const outputs = usage.get(source);
      if (!outputs) continue;
      for (let c = 0; c < delivery.channels; c++) {
        if (delivery.originalPcm[c][source] === sample[c]) continue;
        for (const output of outputs) effect.changed[c].add(output);
      }
    }
  }
  ticket._effects.set(key, effect);
  return effect;
}

function marksFor(ticket, deliveryIndex) {
  let map = ticket._marks?.get(deliveryIndex);
  if (map) return map;
  if (!ticket._marks) ticket._marks = new Map();
  map = new Map();
  for (const mark of ticket.marks) {
    if (mark.delivery !== deliveryIndex) continue;
    const key = `${mark.frame}:${mark.channel}`;
    let list = map.get(key);
    if (!list) map.set(key, list = []);
    list.push(mark);
  }
  ticket._marks.set(deliveryIndex, map);
  return map;
}

/**
 * Check one joint selection for one version. A mark fixes the allowed PCM16
 * interval at its output frame and channel; every other written sample must
 * stay identical to that version's archive, including samples where the same
 * source frame is mixed in again.
 */
function evaluateOne(ticket, delivery, deliveryIndex, choiceSets) {
  const marks = marksFor(ticket, deliveryIndex);
  const overlay = new Map();
  const changed = Array.from({ length: delivery.channels }, () => new Set());
  for (const effect of choiceSets) {
    for (const [source, sample] of effect.overlay) overlay.set(source, sample);
    for (let c = 0; c < delivery.channels; c++) for (const frame of effect.changed[c]) changed[c].add(frame);
  }

  const cache = new Map();
  const valueAt = frame => {
    let value = cache.get(frame);
    if (!value) cache.set(frame, value = frameValues(delivery, overlay, frame));
    return value;
  };

  // Mark intervals take precedence: a marked frame/channel may change, but only
  // within the exact PCM16 range the auditor asked for.
  const failures = [];
  for (const [key, list] of marks) {
    const [frame, channel] = key.split(':').map(Number);
    // A channel whose source samples did not change keeps its archived value.
    const value = changed[channel].has(frame) ? valueAt(frame)[channel] : delivery.pcm[channel][frame];
    for (const mark of list) {
      if (value < mark.min || value > mark.max) failures.push({ kind: 'mark', frame, channel, actual: value, min: mark.min, max: mark.max });
    }
  }
  if (failures.length > 0) {
    return { deliveryIndex, label: delivery.label, pass: false, failures, identityFailures: null };
  }

  // Every other written sample must equal the corresponding archived delivery,
  // including every output where the same source frame is mixed again.
  let identityFailures = 0;
  for (let c = 0; c < delivery.channels; c++) {
    for (const frame of changed[c]) {
      if (marks.has(`${frame}:${c}`)) continue;
      if (valueAt(frame)[c] !== delivery.pcm[c][frame]) {
        identityFailures++;
        break;
      }
    }
    if (identityFailures > 0) break;
  }
  return {
    deliveryIndex,
    label: delivery.label,
    pass: identityFailures === 0,
    failures,
    identityFailures
  };
}

function evaluateChoices(ticket, choices) {
  return ticket.deliveries.map((delivery, index) => {
    const effects = [];
    for (let r = 0; r < ticket.ranges.length; r++) {
      if (choices[r] !== 0) effects.push(rangeEffect(ticket, index, r, choices[r]));
    }
    return evaluateOne(ticket, delivery, index, effects);
  });
}

function replacedCount(choices) {
  let count = 0;
  for (const choice of choices) if (choice !== 0) count++;
  return count;
}

// Fewest replaced ranges first; then compare per-range choices in ticket
// order. Choice 0 keeps the original and always sorts before replacements;
// replacements follow the order they were listed in the ticket.
export function compareChoices(a, b) {
  const countA = replacedCount(a), countB = replacedCount(b);
  if (countA !== countB) return countA - countB;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

export function describeChoices(ticket, choices) {
  return ticket.ranges.map((range, index) => ({
    range: index + 1,
    start: range.start,
    length: range.length,
    choice: choices[index],
    label: choices[index] === 0 ? '保留原录' : `替代录音 ${choices[index]}`
  }));
}

function planFor(ticket, choices) {
  return {
    choices: choices.slice(),
    replaced: replacedCount(choices),
    ranges: describeChoices(ticket, choices)
  };
}

/**
 * Enumerate all joint selections and classify the outcome:
 * - common: a deliverable common plan exists;
 * - conflict: each version can pass alone, but no joint plan exists;
 * - version-failure: at least one version cannot pass even by itself.
 */
export function findCommonPlan(ticket) {
  const common = [];
  const feasible = ticket.deliveries.map(() => []);
  enumerateChoices(ticket.ranges, choices => {
    const results = evaluateChoices(ticket, choices);
    let allPass = true;
    results.forEach((result, index) => {
      if (result.pass) feasible[index].push(choices.slice());
      else allPass = false;
    });
    if (allPass) common.push(choices.slice());
  });

  const failing = ticket.deliveries
    .map((delivery, index) => ({ label: delivery.label, index }))
    .filter(({ index }) => feasible[index].length === 0);

  if (failing.length > 0) {
    return {
      status: 'version-failure',
      deliverable: false,
      failingDeliveries: failing,
      feasiblePerDelivery: [],
      message: `版本「${failing.map(item => item.label).join('」「')}」单独也通不过审听标记，已拦住共同修订`
    };
  }
  if (common.length === 0) {
    return {
      status: 'conflict',
      deliverable: false,
      failingDeliveries: [],
      feasiblePerDelivery: ticket.deliveries.map((delivery, index) => ({
        label: delivery.label,
        index,
        count: feasible[index].length,
        choices: feasible[index].sort(compareChoices),
        described: feasible[index].sort(compareChoices).map(choices => describeChoices(ticket, choices))
      })),
      message: '两版各自能通过，但没有一套共同的原录修订，已拦住共同修订'
    };
  }
  const best = common.sort(compareChoices)[0];
  const plan = planFor(ticket, best);
  return {
    status: 'common',
    deliverable: true,
    failingDeliveries: [],
    feasiblePerDelivery: [],
    plan,
    message: `找到共同修订：替换 ${plan.replaced} 段`
  };
}

/**
 * Produce the revised original and both revised deliveries as PCM16, reusing
 * the archived windows and weights. Untouched samples are copied from the
 * archived delivery; affected samples are re-mixed.
 */
export function renderRevision(ticket, plan) {
  if (!plan || !Array.isArray(plan.choices) || plan.choices.length !== ticket.ranges.length) throw new Error('返修单没有可交付的共同方案');
  const results = evaluateChoices(ticket, plan.choices);
  if (!results.every(result => result.pass)) throw new Error('该选择没有通过审听标记与其余样值校验');

  const overlay = new Map();
  const changedByDelivery = ticket.deliveries.map(() => null);
  for (let r = 0; r < ticket.ranges.length; r++) {
    if (plan.choices[r] === 0) continue;
    const effect = rangeEffect(ticket, 0, r, plan.choices[r]);
    // The overlay is version independent: it maps source frames to replacements.
    for (const [source, sample] of effect.overlay) overlay.set(source, sample);
  }
  const original = { rate: ticket.spec.rate, channels: revisedChannels(ticket, plan.choices, overlay) };
  const deliveries = ticket.deliveries.map((delivery, deliveryIndex) => {
    let changed = changedByDelivery[deliveryIndex];
    if (!changed) {
      changed = Array.from({ length: delivery.channels }, () => new Set());
      for (let r = 0; r < ticket.ranges.length; r++) {
        if (plan.choices[r] === 0) continue;
        const effect = rangeEffect(ticket, deliveryIndex, r, plan.choices[r]);
        for (let c = 0; c < delivery.channels; c++) for (const frame of effect.changed[c]) changed[c].add(frame);
      }
      changedByDelivery[deliveryIndex] = changed;
    }
    const pcm = delivery.pcm.map(channel => channel.slice());
    const frames = new Set();
    for (const set of changed) for (const frame of set) frames.add(frame);
    for (const frame of frames) {
      const values = frameValues(delivery, overlay, frame);
      for (let c = 0; c < delivery.channels; c++) if (changed[c].has(frame)) pcm[c][frame] = values[c];
    }
    return {
      label: delivery.label,
      deliveryIndex,
      rate: delivery.rate,
      channels: delivery.channels,
      frames: delivery.frames,
      pcm,
      audio: pcmToAudio(pcm, delivery.rate)
    };
  });
  return { original, deliveries, plan, results };
}

function revisedChannels(ticket, choices, overlay) {
  const channels = ticket.original.channels.map(channel => channel.slice());
  for (let c = 0; c < ticket.spec.channels; c++) {
    for (const [source, sample] of overlay) channels[c][source] = sample[c] / 32768;
  }
  return channels;
}

function rangeAt(ticket, sourceFrame) {
  for (const range of ticket.ranges) if (sourceFrame >= range.start && sourceFrame < range.end) return range;
  return null;
}

/**
 * Look up one revised delivered sample: every source frame mixed into it, each
 * one's effective weight, and whether it came from a listed replacement.
 */
export function frameProvenance(ticket, plan, deliveryIndex, frame) {
  const delivery = ticket.deliveries[deliveryIndex];
  if (!delivery) throw new Error('没有该交付版本');
  if (!Number.isInteger(frame) || frame < 0 || frame >= delivery.frames) throw new Error('输出帧越界');
  const choices = plan?.choices ?? ticket.ranges.map(() => 0);
  const overlay = new Map();
  for (let r = 0; r < ticket.ranges.length; r++) {
    if (choices[r] === 0) continue;
    const range = ticket.ranges[r];
    const replacement = range.pcm[choices[r] - 1];
    for (let i = 0; i < range.length; i++) overlay.set(range.start + i, replacement.map(channel => channel[i]));
  }
  const { parts, total } = contributions(delivery, frame);
  const values = frameValues(delivery, overlay, frame);
  return {
    delivery: delivery.label,
    deliveryIndex,
    frame,
    pcm: Array.from(values),
    contributions: parts.map(part => {
      const range = rangeAt(ticket, part.sourceFrame);
      const choice = range ? choices[range.index] : 0;
      return {
        sourceFrame: part.sourceFrame,
        weight: part.weight / total,
        windowStart: part.grain.start,
        windowOutput: part.grain.output,
        windowSize: part.grain.window,
        replacement: range && choice !== 0 ? { range: range.index + 1, choice, start: range.start, length: range.length } : null
      };
    })
  };
}

export const revisionLimits = { maxSegments: MAX_SEGMENTS, maxReplacements: MAX_REPLACEMENTS };
