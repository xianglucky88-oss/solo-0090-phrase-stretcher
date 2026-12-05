// 停顿复查领域规则：
// 1) 以 WAV/试听所用的 PCM16 码值判定成品帧是否安静（所有声道绝对值都不超过上限）；
// 2) 依据伸缩实际留下的合成窗（grains）建立“成品帧 -> 实际混入的源帧”证据对；
// 3) 在连续安静成品段内求最长可证见证：源帧向前走，相邻成品帧对应相邻源帧，
//    允许在额度内跳过源帧，跳接两侧都必须有对应帧；
// 4) 校听场在多个圈选区之间做全局分配：源帧唯一、按成品时序排序、源录只向前。

export const PCM16_MIN = -32768;
export const PCM16_MAX = 32767;

/** 把工作台内部的归一化浮点音频量化为 WAV 里的 PCM16 码值（与 wav-write 的编码一致）。 */
export function toPcmCodes(audio) {
  return audio.channels.map((channel) => {
    const codes = new Int32Array(channel.length);
    for (let i = 0; i < channel.length; i++) {
      codes[i] = Math.max(PCM16_MIN, Math.min(PCM16_MAX, Math.round(channel[i] * 32768)));
    }
    return codes;
  });
}

export function frameMaxAbs(codes, frame) {
  let max = 0;
  for (const channel of codes) {
    const value = Math.abs(channel[frame]);
    if (value > max) max = value;
  }
  return max;
}

/** 一帧是否安静：每个声道的 PCM16 码值绝对值都不超过上限。 */
export function isQuietFrame(codes, frame, quietCeiling) {
  for (const channel of codes) if (Math.abs(channel[frame]) > quietCeiling) return false;
  return true;
}

function validateOptions({ quietCeiling, minPauseFrames, maxSkipFrames }) {
  if (!Number.isInteger(quietCeiling) || quietCeiling < 0 || quietCeiling > PCM16_MAX) {
    throw new Error('安静码值上限须为 0–32767 的整数码值');
  }
  if (!Number.isInteger(minPauseFrames) || minPauseFrames < 1) {
    throw new Error('最短停顿长度须为不少于 1 的帧数');
  }
  if (!Number.isInteger(maxSkipFrames) || maxSkipFrames < 0) {
    throw new Error('原录最多跨过帧数须为不少于 0 的整数');
  }
}

/**
 * 扫描成品 PCM16 码值中的连续安静段。
 * 录音头尾（第 0 帧与最后一帧之后收尾）同样计入，不做边缘裁切。
 * 返回半开区间 [{ start, end, frames }]，end 为排他边界。
 */
export function findQuietRuns(outputCodes, quietCeiling, minPauseFrames) {
  const frames = outputCodes[0].length;
  const runs = [];
  let start = -1;
  for (let p = 0; p <= frames; p++) {
    const quiet = p < frames && isQuietFrame(outputCodes, p, quietCeiling);
    if (quiet && start < 0) start = p;
    if (!quiet && start >= 0) {
      if (p - start >= minPauseFrames) runs.push({ start, end: p, frames: p - start });
      start = -1;
    }
  }
  return runs;
}

function grainWeight(window, offset) {
  return Math.sin((Math.PI * (offset + 0.5)) / window) ** 2;
}

/**
 * 建立证据索引：每个成品帧列出所有“实际混入”它的源帧贡献。
 * 一个合成窗把窗内每个源帧按偏移一一落到一个成品帧上（带窗权），
 * 重叠相加时同一成品帧可能收到多个窗的贡献。
 */
export function buildEvidence(result, sourceCodes, quietCeiling) {
  const outputFrames = result.audio.channels[0].length;
  const sourceFrames = sourceCodes[0].length;
  const byFrame = new Map();
  result.grains.forEach((grain, grainIndex) => {
    for (let offset = 0; offset < grain.window; offset++) {
      const product = grain.output + offset;
      const source = grain.start + offset;
      // 越过窗末端 / 素材边界的样点不属于该窗。
      if (product < 0 || product >= outputFrames || source < 0 || source >= sourceFrames) continue;
      let list = byFrame.get(product);
      if (!list) { list = []; byFrame.set(product, list); }
      const sourceQuiet = sourceCodes.every((channel) => Math.abs(channel[source]) <= quietCeiling);
      list.push({
        grainIndex,
        grainOutput: grain.output,
        grainStart: grain.start,
        offset,
        weight: grainWeight(grain.window, offset),
        product,
        source,
        sourceQuiet,
      });
    }
  });
  return { byFrame, outputFrames, sourceFrames, sourceCodes };
}

/** 取某个源帧在各声道的 PCM16 码值。 */
export function sourceFrameCodes(evidence, source) {
  return evidence.sourceCodes.map((channel) => channel[source]);
}

/** 点查一个成品帧：成品码值与全部混入源声（含超线标注）。 */
export function inspectProductFrame(review, frame) {
  const { outputCodes, evidence, quietCeiling } = review;
  if (!Number.isInteger(frame) || frame < 0 || frame >= evidence.outputFrames) {
    throw new Error(`成品帧号须在 0–${evidence.outputFrames - 1} 之间`);
  }
  const outputFrameCodes = outputCodes.map((channel) => channel[frame]);
  const contributions = (evidence.byFrame.get(frame) ?? []).map((c) => ({
    ...c,
    sourceCodes: sourceFrameCodes(evidence, c.source),
    overLine: sourceFrameCodes(evidence, c.source).some((code) => Math.abs(code) > quietCeiling),
  }));
  return {
    frame,
    outputCodes: outputFrameCodes,
    outputQuiet: outputFrameCodes.every((code) => Math.abs(code) <= quietCeiling),
    contributions,
    overLineContributions: contributions.filter((c) => c.overLine),
    hasQuietSourcePair: contributions.some((c) => c.sourceQuiet),
  };
}

function compareJumpLists(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i].atProduct !== b[i].atProduct) return a[i].atProduct - b[i].atProduct;
    if (a[i].fromSource !== b[i].fromSource) return a[i].fromSource - b[i].fromSource;
    if (a[i].toSource !== b[i].toSource) return a[i].toSource - b[i].toSource;
  }
  return a.length - b.length;
}

/**
 * 两个见证的优劣排序（用于“单段最长结果并列”的裁定）：
 * 覆盖成品帧多 → 跳过源帧少 → 成品起点早 → 原录起点早 → 跳接位置早。
 * 返回负数表示 a 更优。原始 DP 记录与物化见证都可比较。
 */
export function compareWitnesses(a, b) {
  const lengthOf = (w) => (Number.isInteger(w.length) ? w.length : w.productEnd - w.productStart);
  return (lengthOf(b) - lengthOf(a))
    || (a.skipCost - b.skipCost)
    || (a.productStart - b.productStart)
    || (a.sourceStart - b.sourceStart)
    || compareJumpLists(a.jumps, b.jumps);
}

function makeStartRecord(product, event) {
  return {
    productStart: product,
    productEnd: product + 1,
    sourceStart: event.source,
    endSource: event.source,
    skipCost: 0,
    jumps: [],
    steps: [{ product, source: event.source, grainIndex: event.grainIndex, offset: event.offset }],
  };
}

function extendRecord(previous, product, event, skipped) {
  const jumps = skipped > 0
    ? [...previous.jumps, {
      atProduct: product,
      afterProduct: product - 1,
      fromSource: previous.endSource,
      toSource: event.source,
      skipped,
    }]
    : previous.jumps;
  return {
    productStart: previous.productStart,
    productEnd: product + 1,
    sourceStart: previous.sourceStart,
    endSource: event.source,
    skipCost: previous.skipCost + skipped,
    jumps,
    steps: [...previous.steps, { product, source: event.source, grainIndex: event.grainIndex, offset: event.offset }],
  };
}

function materialize(record) {
  return {
    productStart: record.productStart,
    productEnd: record.productEnd,
    length: record.productEnd - record.productStart,
    sourceStart: record.sourceStart,
    sourceEnd: record.endSource,
    sourceRangeEnd: record.endSource + 1,
    skipCost: record.skipCost,
    jumps: record.jumps.map((j) => ({ ...j })),
    steps: record.steps.map((s) => ({ ...s })),
  };
}

/**
 * 在成品区间 [rangeStart, rangeEnd) 内求最长可证见证。
 * 只使用“实际混入且源帧自身安静”的证据对；maxSkipFrames 为整段允许跨过的源帧总数。
 * 区间内没有任何可用安静源对时返回 null（例如被超线源声占满的点查帧）。
 */
export function findBestWitness(evidence, rangeStart, rangeEnd, maxSkipFrames) {
  let best = null;
  let previous = new Map(); // 键 `${endSource}:${skipCost}` -> 前缀见证记录
  for (let product = rangeStart; product < rangeEnd; product++) {
    const current = new Map();
    const events = (evidence.byFrame.get(product) ?? []).filter((e) => e.sourceQuiet);
    const put = (record) => {
      const key = `${record.endSource}:${record.skipCost}`;
      const old = current.get(key);
      if (!old || compareWitnesses(record, old) < 0) current.set(key, record);
      if (!best || compareWitnesses(record, best) < 0) best = record;
    };
    for (const event of events) {
      put(makeStartRecord(product, event));
      for (const previousRecord of previous.values()) {
        if (product !== previousRecord.productEnd) continue;
        if (event.source <= previousRecord.endSource) continue; // 原录必须向前
        const skipped = event.source - previousRecord.endSource - 1;
        const skipCost = previousRecord.skipCost + skipped;
        if (skipCost > maxSkipFrames) continue;
        put(extendRecord(previousRecord, product, event, skipped));
      }
    }
    previous = current;
  }
  return best ? materialize(best) : null;
}

function normalizeRegion(region, outputFrames) {
  const start = Number.isInteger(region.start) ? region.start : Math.trunc(Number(region.start));
  const end = Number.isInteger(region.end) ? region.end : Math.trunc(Number(region.end));
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('圈选区帧号无效');
  if (start < 0 || end > outputFrames || start >= end) {
    throw new Error(`圈选区须为成品帧的有效区间（0–${outputFrames - 1}，起 < 止的排他边界）`);
  }
  return { id: region.id ?? `region-${start}-${end}`, label: region.label ?? `成品 ${start}–${end - 1} 帧`, start, end };
}

/**
 * 安排整场源声校听。
 *
 * regions 为按成品时序给出的圈选区（半开区间）。每个区至多选一个见证（一段连续链），
 * 跨区约束：按成品顺序，前一区最后用到的源帧必须严格早于后一区最先用到的源帧；
 * 任何源帧至多作证一次（顺序约束已保证链间源帧不相交）。
 * 目标是整场证实的成品帧总数最大；允许区内只证一段、改用同一停顿的另一组对应，
 * 或整个区留空。返回每区分配结果与缺证/争用诊断。
 */
export function planReviewSession(review, regionsInput) {
  const { evidence, maxSkipFrames: maxSkip } = review;
  const outputFrames = evidence.outputFrames;
  const regions = regionsInput.map((r) => normalizeRegion(r, outputFrames))
    .sort((a, b) => (a.start - b.start) || (a.end - b.end) || String(a.id).localeCompare(String(b.id)));

  // 全局层：cursor = 已分配的最后一个源帧（-1 表示此前没有分配）。
  // 每个 cursor 保留当前最优路径节点；节点带父指针以便重建。
  let layer = new Map([[-1, { score: 0, kind: 'start', regionIndex: -1, parent: null, chainEnd: null }]]);

  for (let regionIndex = 0; regionIndex < regions.length; regionIndex++) {
    const region = regions[regionIndex];
    const next = new Map();

    // 该区不分配见证：原样携带此前各路径。
    for (const [cursor, node] of layer) {
      next.set(cursor, { score: node.score, kind: 'carry', regionIndex, parent: node, chainEnd: null });
    }

    // 前缀最优：entryFor(f) = 所有 cursor < f 的层节点中得分最高者。
    const entries = [...layer.entries()].sort((a, b) => a[0] - b[0]);
    const cursors = entries.map(([cursor]) => cursor);
    const prefixBest = [];
    let prefixNode = null;
    for (const [, node] of entries) {
      if (!prefixNode || node.score > prefixNode.score) prefixNode = node; // 平分保留更早 cursor
      prefixBest.push(prefixNode);
    }
    const entryFor = (sourceFirst) => {
      let lo = 0;
      let hi = cursors.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cursors[mid] < sourceFirst) lo = mid + 1;
        else hi = mid;
      }
      return lo > 0 ? prefixBest[lo - 1] : null;
    };

    // 区内链 DP：状态键 endSource:cost，记录累计得分（前驱总分 + 已覆盖帧数）。
    let previousLocal = new Map();
    for (let product = region.start; product < region.end; product++) {
      const currentLocal = new Map();
      const events = (evidence.byFrame.get(product) ?? []).filter((e) => e.sourceQuiet);
      const putLocal = (record) => {
        const key = `${record.endSource}:${record.cost}`;
        const old = currentLocal.get(key);
        if (!old || record.score > old.score || (record.score === old.score && localTie(record, old) < 0)) {
          currentLocal.set(key, record);
        }
      };
      for (const event of events) {
        const entryNode = entryFor(event.source);
        if (!entryNode) continue;
        const startRecord = {
          product, endSource: event.source, cost: 0,
          score: entryNode.score + 1, prev: null, step: event, entryNode,
        };
        putLocal(startRecord);
        for (const previousRecord of previousLocal.values()) {
          if (event.source <= previousRecord.endSource) continue;
          const skipped = event.source - previousRecord.endSource - 1;
          const cost = previousRecord.cost + skipped;
          if (cost > maxSkip) continue;
          putLocal({
            product,
            endSource: event.source,
            cost,
            score: previousRecord.score + 1,
            prev: previousRecord,
            step: event,
            entryNode: previousRecord.entryNode,
          });
        }
      }
      // 链可在当前帧结束：以 endSource 作为新的全局 cursor。
      for (const record of currentLocal.values()) {
        const candidate = {
          score: record.score,
          kind: 'assign',
          regionIndex,
          parent: record.entryNode,
          chainEnd: record,
        };
        const old = next.get(record.endSource);
        if (!old || candidate.score > old.score || (candidate.score === old.score && candidateTie(candidate, old) < 0)) {
          next.set(record.endSource, candidate);
        }
      }
      previousLocal = currentLocal;
    }
    layer = next;
  }

  let finalNode = null;
  for (const node of layer.values()) {
    if (!finalNode || node.score > finalNode.score || (node.score === finalNode.score && candidateTie(node, finalNode) < 0)) {
      finalNode = node;
    }
  }

  const decisions = new Map(); // regionIndex -> witness
  let cursorNode = finalNode;
  while (cursorNode && cursorNode.kind !== 'start') {
    if (cursorNode.kind === 'assign') {
      const steps = [];
      let local = cursorNode.chainEnd;
      while (local) {
        steps.push({
          product: local.product,
          source: local.step.source,
          grainIndex: local.step.grainIndex,
          offset: local.step.offset,
        });
        local = local.prev;
      }
      steps.reverse();
      const witness = materialize({
        productStart: steps[0].product,
        productEnd: steps.at(-1).product + 1,
        sourceStart: steps[0].source,
        endSource: steps.at(-1).source,
        skipCost: cursorNode.chainEnd.cost,
        jumps: buildJumps(steps),
        steps,
      });
      decisions.set(cursorNode.regionIndex, witness);
    }
    cursorNode = cursorNode.parent;
  }

  // 诊断与汇总。
  const bySourceFrame = new Map(); // 源帧 -> 可作证的区 id 列表（争用分析）
  for (const region of regions) {
    for (let p = region.start; p < region.end; p++) {
      for (const event of evidence.byFrame.get(p) ?? []) {
        if (!event.sourceQuiet) continue;
        if (!bySourceFrame.has(event.source)) bySourceFrame.set(event.source, new Set());
        bySourceFrame.get(event.source).add(region.id);
      }
    }
  }
  const sharedSourceFrames = [...bySourceFrame.entries()]
    .filter(([, ids]) => ids.size > 1)
    .map(([source, ids]) => ({ source, regionIds: [...ids] }))
    .sort((a, b) => a.source - b.source);

  const assignments = regions.map((region, index) => {
    const witness = decisions.get(index) ?? null;
    const standalone = findBestWitness(evidence, region.start, region.end, maxSkip);
    let status;
    let reason = null;
    if (witness) {
      status = witness.length >= region.end - region.start ? 'assigned' : 'partial';
    } else if (!standalone) {
      status = 'no-evidence';
      reason = '该区自身没有任何“成品帧→安静源帧”的连续证据（单段证据不足，可能整段混入超线源声）';
    } else {
      status = 'contention';
      reason = '该区有可用证据，但与其他圈选区争用同一段原录或无法满足源帧先后次序';
    }
    const contentionSources = sharedSourceFrames
      .filter((item) => item.regionIds.includes(region.id))
      .map((item) => item.source);
    const usedSourceFrames = witness ? witness.steps.map((step) => step.source) : [];
    return {
      id: region.id,
      label: region.label,
      start: region.start,
      end: region.end,
      regionFrames: region.end - region.start,
      witness,
      status,
      reason,
      standaloneLength: standalone ? standalone.length : 0,
      standaloneSource: standalone ? { start: standalone.sourceStart, end: standalone.sourceEnd } : null,
      contentionSources,
      usedSourceFrames,
    };
  });

  const usedSourceSet = new Set();
  for (const item of assignments) for (const source of item.usedSourceFrames) usedSourceSet.add(source);
  const totalProven = assignments.reduce((sum, item) => sum + (item.witness ? item.witness.length : 0), 0);
  const totalRegionFrames = assignments.reduce((sum, item) => sum + item.regionFrames, 0);

  return {
    regions: assignments,
    orderedIds: regions.map((r) => r.id),
    totalProven,
    totalRegionFrames,
    usedSourceFrames: [...usedSourceSet].sort((a, b) => a - b),
    sharedSourceFrames,
    feasible: totalProven > 0,
  };
}

function buildJumps(steps) {
  const jumps = [];
  for (let i = 1; i < steps.length; i++) {
    const from = steps[i - 1].source;
    const to = steps[i].source;
    if (to > from + 1) {
      jumps.push({
        atProduct: steps[i].product,
        afterProduct: steps[i - 1].product,
        fromSource: from,
        toSource: to,
        skipped: to - from - 1,
      });
    }
  }
  return jumps;
}

function localTie(a, b) {
  if (a.score !== b.score) return b.score - a.score;
  if (a.endSource !== b.endSource) return a.endSource - b.endSource;
  return a.cost - b.cost;
}

function candidateTie(a, b) {
  // 同为最优总分时，优先跳过代价小、分配区更靠前的路径（确定性裁定）。
  const costA = a.chainEnd ? a.chainEnd.cost : 0;
  const costB = b.chainEnd ? b.chainEnd.cost : 0;
  if (costA !== costB) return costA - costB;
  return a.regionIndex - b.regionIndex;
}

/**
 * 对一次已生成的伸缩结果执行完整停顿复查。
 *
 * 参数：
 *   source              原录音频（工作台内部归一化浮点声道）
 *   result              stretch() 的返回 { audio, grains }
 *   quietCeiling        安静码值上限（PCM16 码值绝对值）
 *   minPauseFrames      最短停顿长度（帧）
 *   maxSkipFrames       原录允许跨过的最多帧数
 * 返回可直接驱动界面的复查报告（含码值、证据索引、停顿段、见证、超线混入帧）。
 */
export function reviewPauses({ source, result, quietCeiling, minPauseFrames, maxSkipFrames }) {
  const ceiling = Number(quietCeiling);
  const minFrames = Number(minPauseFrames);
  const maxSkip = Number(maxSkipFrames);
  validateOptions({ quietCeiling: ceiling, minPauseFrames: minFrames, maxSkipFrames: maxSkip });
  if (!source?.channels?.length || !result?.audio?.channels?.length || !Array.isArray(result.grains)) {
    throw new Error('缺少原录或伸缩成品，无法复查停顿');
  }
  const sourceCodes = toPcmCodes(source);
  const outputCodes = toPcmCodes(result.audio);
  const evidence = buildEvidence(result, sourceCodes, ceiling);
  const runs = findQuietRuns(outputCodes, ceiling, minFrames);

  const pauses = runs.map((run, index) => {
    const witness = findBestWitness(evidence, run.start, run.end, maxSkip);
    const contaminated = [];
    for (let product = run.start; product < run.end; product++) {
      const over = (evidence.byFrame.get(product) ?? [])
        .filter((c) => !c.sourceQuiet)
        .map((c) => ({
          product,
          source: c.source,
          grainIndex: c.grainIndex,
          sourceCodes: sourceFrameCodes(evidence, c.source),
          overLine: sourceFrameCodes(evidence, c.source).some((code) => Math.abs(code) > ceiling),
        }));
      if (over.length) {
        contaminated.push({
          frame: product,
          outputCodes: outputCodes.map((channel) => channel[product]),
          contributions: over,
          overLineCount: over.length,
        });
      }
    }
    return {
      id: `pause-${index}`,
      index,
      start: run.start,
      end: run.end,
      frames: run.frames,
      witness,
      witnessLength: witness ? witness.length : 0,
      contaminated,
      contaminatedFrames: contaminated.map((c) => c.frame),
    };
  });

  // 全局标注：成品本身安静、但实际混入了超线源声的帧（不一定落在达到最短长度的停顿内）。
  const flaggedFrames = [];
  for (let product = 0; product < evidence.outputFrames; product++) {
    if (!isQuietFrame(outputCodes, product, ceiling)) continue;
    const over = (evidence.byFrame.get(product) ?? [])
      .filter((c) => sourceFrameCodes(evidence, c.source).some((code) => Math.abs(code) > ceiling));
    if (over.length) {
      flaggedFrames.push({
        frame: product,
        outputCodes: outputCodes.map((channel) => channel[product]),
        contributions: over.map((c) => ({
          source: c.source,
          grainIndex: c.grainIndex,
          sourceCodes: sourceFrameCodes(evidence, c.source),
        })),
        overLineCount: over.length,
      });
    }
  }

  return {
    rate: result.audio.rate,
    channelCount: result.audio.channels.length,
    sourceFrames: evidence.sourceFrames,
    outputFrames: evidence.outputFrames,
    quietCeiling: ceiling,
    minPauseFrames: minFrames,
    maxSkipFrames: maxSkip,
    sourceCodes,
    outputCodes,
    evidence,
    pauses,
    flaggedFrames,
  };
}
