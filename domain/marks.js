/**
 * 录音师在原录上标出的“不得混入成品”的源样帧区间。
 * 区间统一为半开 [start, end)，坐标是原录样帧序号。
 */
export function normalizeMarks(intervals, length) {
  if (!Array.isArray(intervals)) throw new Error('标记区间必须是 [起始帧, 结束帧) 组成的数组');
  const marked = new Uint8Array(length);
  const normalized = [];
  for (const raw of intervals) {
    if (!Array.isArray(raw) || raw.length !== 2) {
      throw new Error(`标记区间格式应为 [起始帧, 结束帧)：${JSON.stringify(raw)}`);
    }
    const start = Number(raw[0]);
    const end = Number(raw[1]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > length || start > end) {
      throw new Error(`标记区间越界或不是整数帧（原录共 ${length} 帧）：[${raw[0]}, ${raw[1]})`);
    }
    if (start === end) continue; // 空区间不产生标记
    for (let frame = start; frame < end; frame++) marked[frame] = 1;
    normalized.push([start, end]);
  }
  normalized.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const intervals_merged = [];
  for (const [start, end] of normalized) {
    const last = intervals_merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else intervals_merged.push([start, end]);
  }
  return { intervals: intervals_merged, marked };
}

export function isMarked(marks, sourceFrame) {
  return sourceFrame >= 0 && sourceFrame < marks.marked.length && marks.marked[sourceFrame] === 1;
}

/** 把逐帧类别数组压缩成连续段。categoryOf 为类别编号函数或数组。 */
export function runsOf(categoryArray, category) {
  const runs = [];
  let start = -1;
  for (let frame = 0; frame <= categoryArray.length; frame++) {
    const hit = frame < categoryArray.length && categoryArray[frame] === category;
    if (hit && start < 0) start = frame;
    if (!hit && start >= 0) {
      runs.push({ start, end: frame, length: frame - start });
      start = -1;
    }
  }
  return runs;
}

export function timecode(frame, rate) {
  const totalSeconds = frame / rate;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${seconds.toFixed(3).padStart(6, '0')}`;
}

/**
 * 解析多种标记写法：
 *   [[1200,1800], ...] / { marks: [...] } / "1200-1800\n2000,2600 # 姓名"
 * 文本每行一个区间，支持 起-止、起,止、[起,止] 等写法，# 后为注释。
 */
export function parseMarksInput(input) {
  if (input == null) return [];
  if (Array.isArray(input)) return input.map(normalizePair);
  if (typeof input === 'object') {
    if (Array.isArray(input.marks)) return parseMarksInput(input.marks);
    throw new Error('标记配置须为区间数组或 { marks: [...] }');
  }
  if (typeof input !== 'string') throw new Error('标记配置格式无法识别');
  const intervals = [];
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const match = line.match(/\[?\s*(-?\d+)\s*[,，\-–~]\s*(-?\d+)\s*\]?/);
    if (!match) throw new Error(`无法解析标记区间：${rawLine}`);
    intervals.push([Number(match[1]), Number(match[2])]);
  }
  return intervals;
}

function normalizePair(pair) {
  if (!Array.isArray(pair) || pair.length !== 2) throw new Error(`标记区间格式应为 [起始帧, 结束帧)：${JSON.stringify(pair)}`);
  return [Number(pair[0]), Number(pair[1])];
}
