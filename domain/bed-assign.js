/**
 * 整卷底音分配：每个替换段必须选择一个接缝可行的底音起点，
 * 各段占用的底音连续区间两两不得重叠（任一底音源帧至多用一次），
 * 目标是所有接缝 PCM16 码值差平方和最小。
 *
 * 段数很少（几处姓名），候选位置已由接缝上限过滤。这里用
 * MRV 动态变量序 + 前向检查 + 可采纳下界的分支限界做精确求解，
 * 并在同代价解中按“成品段顺序的起点向量”取字典序最小，保证结果确定。
 */
function intervalsOverlap(startA, lengthA, startB, lengthB) {
  return startA < startB + lengthB && startB < startA + lengthA;
}

function lexStartsBetter(starts, bestStarts) {
  if (!bestStarts) return true;
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] !== bestStarts[i]) return starts[i] < bestStarts[i];
  }
  return false;
}

function greedyAssignment(segments, lists) {
  const k = segments.length;
  const chosen = new Array(k).fill(null);
  const placed = [];
  for (let guard = 0; guard < k; guard++) {
    let pick = -1;
    let pickFeasible = null;
    for (let i = 0; i < k; i++) {
      if (chosen[i]) continue;
      const feasible = lists[i].filter(candidate =>
        placed.every(p => !intervalsOverlap(candidate.start, segments[i].length, p.start, segments[p.segment].length)));
      if (feasible.length === 0) return null;
      if (pick === -1 || feasible.length < pickFeasible.length) {
        pick = i;
        pickFeasible = feasible;
      }
    }
    const candidate = pickFeasible.slice().sort((a, b) => (a.cost - b.cost) || (a.start - b.start))[0];
    chosen[pick] = candidate;
    placed.push({ segment: pick, start: candidate.start });
  }
  const cost = chosen.reduce((sum, candidate) => sum + candidate.cost, 0);
  return { candidates: chosen, cost };
}

export function assignBedSegments(segments, candidateLists) {
  const k = segments.length;
  if (k === 0) return { assignments: [], totalCost: 0, nodes: 0 };
  for (let i = 0; i < k; i++) {
    if (!Array.isArray(candidateLists[i]) || candidateLists[i].length === 0) return null;
  }

  const incumbent = greedyAssignment(segments, candidateLists);
  let best = incumbent ? incumbent.candidates.slice() : null;
  let bestCost = incumbent ? incumbent.cost : Infinity;
  let bestStarts = incumbent ? incumbent.candidates.map(candidate => candidate.start) : null;

  const chosen = new Array(k).fill(null);
  const placed = [];
  let nodes = 0;

  const compatibleWithPlaced = (segmentIndex, candidate) => {
    const length = segments[segmentIndex].length;
    for (const p of placed) {
      if (intervalsOverlap(candidate.start, length, p.start, segments[p.segment].length)) return false;
    }
    return true;
  };

  const lowerBound = (accCost) => {
    let bound = accCost;
    for (let i = 0; i < k; i++) {
      if (chosen[i]) continue;
      let minCost = Infinity;
      for (const candidate of candidateLists[i]) {
        if (compatibleWithPlaced(i, candidate) && candidate.cost < minCost) minCost = candidate.cost;
      }
      if (!Number.isFinite(minCost)) return Infinity;
      bound += minCost;
    }
    return bound;
  };

  const dfs = (accCost) => {
    nodes++;
    if (accCost > bestCost) return;

    let pick = -1;
    let pickFeasible = null;
    for (let i = 0; i < k; i++) {
      if (chosen[i]) continue;
      const feasible = candidateLists[i].filter(candidate => compatibleWithPlaced(i, candidate));
      if (feasible.length === 0) return; // 前向检查：该段已无兼容位置
      if (pick === -1 || feasible.length < pickFeasible.length) {
        pick = i;
        pickFeasible = feasible;
      }
    }

    if (pick === -1) {
      const starts = chosen.map(candidate => candidate.start);
      if (accCost < bestCost || (accCost === bestCost && lexStartsBetter(starts, bestStarts))) {
        bestCost = accCost;
        best = chosen.slice();
        bestStarts = starts;
      }
      return;
    }

    if (lowerBound(accCost) > bestCost) return;

    const ordered = pickFeasible.slice().sort((a, b) => (a.cost - b.cost) || (a.start - b.start));
    for (const candidate of ordered) {
      chosen[pick] = candidate;
      placed.push({ segment: pick, start: candidate.start });
      dfs(accCost + candidate.cost);
      placed.pop();
      chosen[pick] = null;
    }
  };

  dfs(0);
  if (!best) return null;
  return {
    assignments: best.map((candidate, segmentIndex) => ({ segmentIndex, candidate, start: candidate.start, cost: candidate.cost })),
    totalCost: bestCost,
    nodes,
  };
}

/** 暴力枚举所有候选组合（仅用于测试对照），返回最优分配。 */
export function bruteForceAssign(segments, candidateLists) {
  const k = segments.length;
  if (k === 0) return { assignments: [], totalCost: 0 };
  let best = null;
  const combo = new Array(k);
  const walk = (i, cost) => {
    if (i === k) {
      for (let a = 0; a < k; a++) {
        for (let b = a + 1; b < k; b++) {
          const ca = combo[a];
          const cb = combo[b];
          if (intervalsOverlap(ca.start, segments[a].length, cb.start, segments[b].length)) return;
        }
      }
      const starts = combo.map(c => c.start);
      if (!best || cost < best.totalCost || (cost === best.totalCost && lexStartsBetter(starts, best.starts))) {
        best = { assignments: combo.map((candidate, segmentIndex) => ({ segmentIndex, candidate, start: candidate.start, cost: candidate.cost })), totalCost: cost, starts };
      }
      return;
    }
    for (const candidate of candidateLists[i]) {
      combo[i] = candidate;
      walk(i + 1, cost + candidate.cost);
    }
  };
  walk(0, 0);
  return best;
}
