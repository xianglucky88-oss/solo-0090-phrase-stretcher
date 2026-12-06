// 接收端预检：主帧码值本身加上相邻主帧之间 1/4、1/2、3/4 三处的三次插值峰值。
// 三次曲线取穿过两主帧及各自外侧紧邻一帧的四点三次（Lagrange）插值；
// 区间外侧缺帧时重复最近端点。全部用 /128 的整数权重做精确整数运算。
import { PCM_MIN, PCM_MAX } from './int-pcm.js';

// 节点取 (-1, y0) (0, y1) (1, y2) (2, y3)，在 t=1/4,1/2,3/4 处的权重乘 128。
const FRACTIONS=[1/4, 1/2, 3/4];
const WEIGHTS=[
  [-7, 105, 35, -5],   // t=1/4
  [-8, 72, 72, -8],    // t=1/2
  [-5, 35, 105, -7],   // t=3/4
];
const WEIGHT_SCALE=128;

export function cubicMidpoints(yOuterLeft, yLeft, yRight, yOuterRight) {
  return WEIGHTS.map(weights => Math.round((
    weights[0]*yOuterLeft + weights[1]*yLeft + weights[2]*yRight + weights[3]*yOuterRight
  )/WEIGHT_SCALE));
}

function at(codes, index) {
  if (index<0) return codes[0];
  if (index>=codes.length) return codes[codes.length-1];
  return codes[index];
}

// 对单声道整数码做完整接收检查，返回超限位置清单。
export function channelViolations(codes, limit=PCM_MAX) {
  const violations=[];
  for (let frame=0;frame<codes.length;frame++) {
    if (Math.abs(codes[frame])>limit) {
      violations.push({ frame, fraction:0, value:codes[frame], limit });
    }
  }
  for (let frame=0;frame+1<codes.length;frame++) {
    const a=at(codes, frame-1), b=codes[frame], c=codes[frame+1], d=at(codes, frame+2);
    const mids=cubicMidpoints(a, b, c, d);
    mids.forEach((value, k) => {
      if (Math.abs(value)>limit) violations.push({ frame, fraction:FRACTIONS[k], value, limit });
    });
  }
  return violations;
}

// 对整份多声道码流做接收预检。
export function precheckDelivery(codes, limit=PCM_MAX) {
  if (!Array.isArray(codes) || codes.length===0 || codes[0].length===0) {
    throw new Error('接收预检素材不含任何采样帧');
  }
  const channels=codes.map(channel => channelViolations(channel, limit));
  const count=channels.reduce((sum, list)=>sum+list.length, 0);
  const peakByChannel=codes.map(channel => channel.reduce((peak, code)=>Math.max(peak, Math.abs(code)), 0));
  return {
    pass: count===0,
    frames: codes[0].length,
    limit,
    violationCount: count,
    peakByChannel,
    violations: channels.map((list, channel)=>({ channel, list })),
  };
}
