// 独立暴力交叉验证：枚举档序列与每帧每声道 floor/ceil，
// 独立实现三次预检与档差约束，核对 DP 的可行性与最小 SSE。
import assert from 'node:assert/strict';
import { planDelivery } from '../../domain/peak-delivery.js';
import { PCM_MAX } from '../../domain/int-pcm.js';

const W=[[-7,105,35,-5],[-8,72,72,-8],[-5,35,105,-7]];
function mids(y){ // 独立实现：四点三次，返回 1/4、1/2、3/4
  return W.map(w=>Math.round((w[0]*y[0]+w[1]*y[1]+w[2]*y[2]+w[3]*y[3])/128));
}
function pass(codes, frames){
  for (const ch of codes) {
    for (let i=0;i<frames;i++) if (Math.abs(ch[i])>PCM_MAX) return false;
    for (let i=0;i+1<frames;i++) {
      const y=[i-1<0?ch[0]:ch[i-1], ch[i], ch[i+1], i+2>=frames?ch[frames-1]:ch[i+2]];
      if (mids(y).some(v=>Math.abs(v)>PCM_MAX)) return false;
    }
  }
  return true;
}
function floorCeil(x){ const f=Math.floor(x), c=Math.ceil(x); return f===c?[f]:[f,c]; }

function brute(originals, plan){
  const frames=originals[0].length, C=originals.length;
  const segs=plan.segments.map(s=>({...s, factors:[1,...s.factors], protect:new Set(s.protectedFrames??[])}));
  const segOf=f=>segs.find(s=>f>=s.start&&f<=s.end)??null;
  let best=Infinity, bestFeasible=false;
  const gearAt=new Array(frames).fill(0);
  function codeOptions(f, g){
    const seg=segOf(f);
    if (!seg || seg.protect.has(f)) return [{ codes:originals.map(ch=>ch[f]), gear:0 }];
    const factor=seg.factors[g];
    const perCh=originals.map(ch=>floorCeil(ch[f]*factor));
    const out=[];
    const idx=new Array(C).fill(0);
    const total=perCh.reduce((p,o)=>p*o.length,1);
    for (let combo=0;combo<total;combo++){
      let r=combo; const codes=[];
      for (let c=0;c<C;c++){ codes.push(perCh[c][r%perCh[c].length]); r=Math.floor(r/perCh[c].length); }
      out.push({codes, gear:g});
    }
    return out;
  }
  function rec(f, chosen, sse, gears){
    if (f===frames){
      if (!pass(chosen.map((_,c)=>Int16Array.from(chosen.map(row=>row[c]))), frames)) return;
      bestFeasible=true; best=Math.min(best,sse); return;
    }
    const seg=segOf(f);
    const gearCount=seg?seg.factors.length:1;
    for (let g=0;g<gearCount;g++){
      if (f>0 && Math.abs(g-gears[f-1])>plan.maxStepDelta) continue;
      for (const opt of codeOptions(f,g)){
        let cost=0;
        for (let c=0;c<C;c++) cost+=(opt.codes[c]-originals[c][f])**2;
        chosen.push(opt.codes); gears.push(g);
        rec(f+1, chosen, sse+cost, gears);
        chosen.pop(); gears.pop();
      }
    }
  }
  rec(0,[],0,[]);
  return { bestFeasible, bestSse:best };
}

let cases=0;
function scenario(name, originals, plan){
  const dp=planDelivery(originals, plan);
  const ref=brute(originals, plan);
  assert.equal(dp.feasible, ref.bestFeasible, `${name}: 可行性不一致`);
  if (ref.bestFeasible) assert.equal(dp.totalCost, ref.bestSse, `${name}: SSE 非最优 DP=${dp.totalCost} 暴力=${ref.bestSse}`);
  cases++;
  console.log('ok -', name, ref.bestFeasible?`SSE=${ref.bestSse}`:'不可行');
}

// 单声道多档、保护帧、档差
scenario('单声道含保护帧与档差',
  [Int16Array.from([-32011,-32465,4752,1000,-200,300])],
  { maxStepDelta:1, segments:[{ start:0, end:4, factors:[0.9,0.7], protectedFrames:[3] }] });

// 立体声同档、各自选整
scenario('立体声同档独立选整',
  [Int16Array.from([-28974,-30307,-30538,5679,123]),
   Int16Array.from([20000,-15000,18000,-12000,456])],
  { maxStepDelta:2, segments:[{ start:0, end:3, factors:[0.95,0.8] }] });

// 两个相邻段，跨段边界
scenario('双段跨边界',
  [Int16Array.from([-32011,-32465,4752,1000,-30538,5679,0])],
  { maxStepDelta:2, segments:[
    { start:0, end:2, factors:[0.9,0.7] },
    { start:4, end:5, factors:[0.9,0.7] } ] });

// 不可行：全保护且过冲
scenario('全保护过冲不可行',
  [Int16Array.from([-32011,-32465,4752,1000])],
  { maxStepDelta:0, segments:[{ start:0, end:3, factors:[0.5], protectedFrames:[0,1,2,3] }] });

// 温和素材，原电平即最优
scenario('合规素材原电平零误差最优',
  [Int16Array.from([100,-200,300,-50,80])],
  { maxStepDelta:1, segments:[{ start:0, end:4, factors:[0.9] }] });

// 含零样本与负目标取整
scenario('零样本与负目标取整',
  [Int16Array.from([0,7,-7,101,-101,3])],
  { maxStepDelta:1, segments:[{ start:0, end:5, factors:[0.9,0.5] }] });

console.log(`\n${cases} 个暴力交叉验证场景全部与 DP 一致`);
