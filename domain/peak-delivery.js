// 保峰交付：在音频师圈定的至多 64 帧待调段内选择衰减档与整数码，
// 使接收端三次中间峰全部达标，并在可行时最小化全段与原码的平方误差之和。
import { PCM_MAX, clampCode } from './int-pcm.js';
import { precheckDelivery, cubicMidpoints } from './receiver-check.js';

export const MAX_SEGMENT_FRAMES=64;

// 围住目标值的两个合法整数码（目标为整数时两者相同）。
export function bracketingCodes(target) {
  const lo=clampCode(Math.floor(target));
  const hi=clampCode(Math.ceil(target));
  return lo===hi ? [lo] : [lo, hi];
}

// 校验并规范化一份交付计划。
export function normalizePlan(frames, plan) {
  const maxStepDelta=plan.maxStepDelta ?? 0;
  if (!Number.isInteger(maxStepDelta) || maxStepDelta<0) throw new Error('最大档差须为非负整数');
  const segments=(plan.segments??[]).map((segment, index) => {
    const { start, end }=segment;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>=frames || start>end) {
      throw new Error(`第 ${index+1} 段帧界无效`);
    }
    if (end-start+1>MAX_SEGMENT_FRAMES) throw new Error(`第 ${index+1} 段超过 ${MAX_SEGMENT_FRAMES} 帧`);
    const raw=segment.factors??[];
    if (raw.length>6) throw new Error(`第 ${index+1} 段衰减档多于六个`);
    // 档 0 恒为原电平；其余按衰减由浅到深排列，便于档差比较。
    const factors=[1, ...raw].map((factor, gear) => {
      if (!Number.isFinite(factor) || factor<=0 || factor>1) throw new Error(`第 ${index+1} 段第 ${gear} 档衰减系数须在 (0,1]`);
      return factor;
    });
    if (new Set(factors).size!==factors.length) throw new Error(`第 ${index+1} 段衰减系数重复`);
    const protectedFrames=new Set((segment.protectedFrames??[]).map(frame => {
      if (!Number.isInteger(frame) || frame<start || frame>end) throw new Error(`第 ${index+1} 段保护帧越界`);
      return frame;
    }));
    return { start, end, factors, protectedFrames };
  });
  for (let i=1;i<segments.length;i++) {
    if (segments[i].start<=segments[i-1].end) throw new Error('待调段不得重叠');
  }
  return { frames, maxStepDelta, segments };
}

function segmentAt(normalized, frame) {
  for (const segment of normalized.segments) {
    if (frame>=segment.start && frame<=segment.end) return segment;
  }
  return null;
}

// 生成某帧的全部候选配置。
function frameCandidates(originals, frame, segment) {
  const channelCount=originals.length;
  if (!segment || segment.protectedFrames.has(frame)) {
    return [{ gear:0, codes:originals.map(channel => channel[frame]), cost:0, fixed:true }];
  }
  const candidates=[];
  segment.factors.forEach((factor, gear) => {
    const options=originals.map(channel => bracketingCodes(channel[frame]*factor));
    const sizes=options.map(option => option.length);
    const total=sizes.reduce((product, size)=>product*size, 1);
    for (let combo=0;combo<total;combo++) {
      let remain=combo;
      const codes=new Array(channelCount);
      let cost=0;
      for (let channel=0;channel<channelCount;channel++) {
        const choice=remain%sizes[channel];
        remain=Math.floor(remain/sizes[channel]);
        codes[channel]=options[channel][choice];
        const delta=codes[channel]-originals[channel][frame];
        cost+=delta*delta;
      }
      candidates.push({ gear, codes, cost, fixed:false });
    }
  });
  return candidates;
}

// 检查区间 (leftFrame, leftFrame+1) 的三个中间点。
// 已知帧码通过 get(frame) 取得；区间外侧（leftFrame-1、leftFrame+2）缺帧时重复最近端点。
function intervalSafe(get, leftFrame, channelCount, limit) {
  const b=get(leftFrame), c=get(leftFrame+1);
  const a=leftFrame-1>=0 ? get(leftFrame-1) : b;
  const d=leftFrame+2<get.total ? get(leftFrame+2) : c;
  for (let channel=0;channel<channelCount;channel++) {
    const mids=cubicMidpoints(a[channel], b[channel], c[channel], d[channel]);
    if (mids.some(value => Math.abs(value)>limit)) return false;
  }
  return true;
}

function mergeSpans(intervals) {
  const sorted=[...new Set(intervals)].filter(Number.isInteger).sort((a,b)=>a-b);
  const spans=[];
  for (const interval of sorted) {
    const last=spans.at(-1);
    if (last && interval<=last.end+1) last.end=interval;
    else spans.push({ start:interval, end:interval });
  }
  return spans;
}

function violationSpans(report) {
  const intervals=[];
  for (const entry of report.violations) {
    for (const violation of entry.list) {
      intervals.push(violation.frame);
      if (violation.fraction===0 && violation.frame>0) intervals.push(violation.frame-1);
    }
  }
  return mergeSpans(intervals);
}

// 动态规划求解。
export function planDelivery(originals, plan, limit=PCM_MAX) {
  if (!Array.isArray(originals) || originals.length===0 || originals[0].length===0) {
    throw new Error('交付素材不含任何采样帧');
  }
  const normalized=normalizePlan(originals[0].length, plan);
  const frames=normalized.frames;
  const channelCount=originals.length;
  const candidatesByFrame=Array.from({length:frames},(_,frame) =>
    frameCandidates(originals, frame, segmentAt(normalized, frame)));

  // 区间 (i,i+1) 的三次曲线需要帧 i-1..i+2，故选定 frame 后只能完整检查区间 (frame-2,frame-1)。
  // 每帧保留 Map<key,state>，state 记录最近三帧候选 id、累计代价与父状态用于回溯。
  const layers=[];
  const checkInterval=(leftFrame, pick) => {
    // pick(frameIndex) 返回该帧已选码数组；边界外缺帧重复最近端点。
    const get=index => pick(Math.max(0, Math.min(frames-1, index)));
    get.total=frames;
    return intervalSafe(get, leftFrame, channelCount, limit);
  };
  for (let frame=0;frame<frames;frame++) {
    const layer=new Map();
    const prev=layers.at(-1);
    candidatesByFrame[frame].forEach((candidate, id) => {
      const parents=prev ? [...prev.values()] : [null];
      for (const parent of parents) {
        if (parent) {
          const prevCandidate=candidatesByFrame[frame-1][parent.ids[2]];
          if (Math.abs(candidate.gear-prevCandidate.gear)>normalized.maxStepDelta) continue;
        }
        // frame 选定后，区间 (frame-2,frame-1) 的四个支撑帧 frame-3..frame 都已齐备。
        if (frame>=2) {
          const pick=index => {
            if (index===frame) return candidate.codes;
            if (index===frame-1) return candidatesByFrame[frame-1][parent.ids[2]].codes;
            if (index===frame-2) return candidatesByFrame[frame-2][parent.ids[1]].codes;
            if (index===frame-3) return candidatesByFrame[frame-3][parent.ids[0]].codes;
            throw new Error('区间检查越界');
          };
          if (!checkInterval(frame-2, pick)) continue;
        }
        const ids=parent ? [parent.ids[1], parent.ids[2], id] : [null, null, id];
        const key=ids.join('|');
        const cost=(parent?.cost ?? 0)+candidate.cost;
        const existing=layer.get(key);
        if (!existing || cost<existing.cost) layer.set(key, { ids, cost, parent });
      }
    });
    // 该帧无任何可行候选：冲突发生在刚检查的区间（frame<2 时为首区间 0）。
    if (layer.size===0) {
      const dead=frame>=2 ? frame-2 : 0;
      return { feasible:false, frames, conflictSpans:[{ start:dead, end:dead }], normalized };
    }
    layers.push(layer);
  }
  let best=null;
  for (const state of layers.at(-1).values()) if (!best || state.cost<best.cost) best=state;

  const chosenIds=new Array(frames);
  let state=best;
  for (let frame=frames-1;frame>=0;frame--) {
    chosenIds[frame]=state.ids[2];
    if (frame>0) state=state.parent;
  }
  const codes=Array.from({length:channelCount},()=>new Int16Array(frames));
  const gearByFrame=new Int8Array(frames);
  let totalCost=0;
  for (let frame=0;frame<frames;frame++) {
    const candidate=candidatesByFrame[frame][chosenIds[frame]];
    for (let channel=0;channel<channelCount;channel++) codes[channel][frame]=candidate.codes[channel];
    gearByFrame[frame]=candidate.gear;
    totalCost+=candidate.cost;
  }
  // 用确实将要写入 WAV 的码做最终验收（含末两个区间、跨段、保护边界与首尾重复端点）。
  const report=precheckDelivery(codes, limit);
  if (!report.pass) {
    return { feasible:false, frames, conflictSpans:violationSpans(report), normalized };
  }
  return { feasible:true, frames, codes, totalCost, gearByFrame, report, normalized };
}
