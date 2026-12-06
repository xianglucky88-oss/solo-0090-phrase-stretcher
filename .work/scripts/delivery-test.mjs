import assert from 'node:assert/strict';
import { writeWaveFromCodes, readWaveCodes, audioToCodes, codesToAudio, PCM_MAX } from '../../domain/int-pcm.js';
import { precheckDelivery, cubicMidpoints, channelViolations } from '../../domain/receiver-check.js';
import { bracketingCodes, planDelivery, normalizePlan, MAX_SEGMENT_FRAMES } from '../../domain/peak-delivery.js';
import { deliverPeakSafe, precheckAudio, precheckWavBuffer } from '../../domain/delivery.js';

let passed=0;
function check(name, fn){ fn(); passed++; console.log('ok -', name); }

// 1. 三次权重基本性质
check('三次插值对常数与线性输入精确', () => {
  assert.deepEqual(cubicMidpoints(5,5,5,5), [5,5,5]);
  assert.deepEqual(cubicMidpoints(0,10,20,30), [13,15,18]); // 线性: 12.5→13 取整, 15, 17.5→18
});

// 2. 边界缺帧重复端点
check('首区间外侧缺帧重复首端点', () => {
  const codes=Int16Array.from([1000,-1000,0,0]);
  const v=channelViolations(codes, 100000); // 不会超限，仅确认不抛错
  assert.equal(v.length, 0);
  // 手算首区间 t=1/2: (-8*1000 + 72*1000 + 72*-1000 + -8*-1000)/128 = (-8000+72000-72000+8000)/128=0
  assert.deepEqual(cubicMidpoints(1000,1000,-1000,0), [
    Math.round((-7*1000+105*1000+35*-1000-5*0)/128),
    Math.round((-8*1000+72*1000+72*-1000-8*0)/128),
    Math.round((-5*1000+35*1000+105*-1000-7*0)/128),
  ]);
});

// 3. 主帧不超限但中间峰超限会被退回
check('主帧合规但波形中间峰超限被检出', () => {
  // 主帧最大 30538（合规），但区间中点三次插值为 -32769，超出 PCM16 上限
  const codes=Int16Array.from([-28974, -30307, -30538, 5679]);
  assert.equal(Math.max(...codes.map(v=>Math.abs(v)))<=PCM_MAX, true);
  const mid=cubicMidpoints(...codes);
  assert(mid.some(v=>Math.abs(v)>PCM_MAX));
  const report=precheckDelivery([codes]);
  assert.equal(report.pass, false);
  assert(report.violations[0].list.some(x=>x.fraction===0.5));
});

// 4. 围住目标值的两个合法整数码
check('bracketingCodes 给出围住目标值的整数', () => {
  assert.deepEqual(bracketingCodes(10.2), [10,11]);
  assert.deepEqual(bracketingCodes(-10.2), [-11,-10]);
  assert.deepEqual(bracketingCodes(10), [10]);
  assert.deepEqual(bracketingCodes(40000), [PCM_MAX]);
  assert.deepEqual(bracketingCodes(-40000), [-32768]);
});

// 5. 空计划时等价原码且可通过已合规文件
check('无待调段保持原码', () => {
  const originals=[Int16Array.from([100,200,-300,0,50])];
  const r=planDelivery(originals, { maxStepDelta:0, segments:[] });
  assert.equal(r.feasible, true);
  assert.deepEqual([...r.codes[0]], [...originals[0]]);
  assert.equal(r.totalCost, 0);
});

// 6. 衰减段使原本超中间峰的文件通过
check('衰减档消除中间峰超限', () => {
  const originals=[Int16Array.from([-28974, -30307, -30538, 5679, 0, 0])];
  assert.equal(precheckDelivery(originals).pass, false);
  const r=planDelivery(originals, { maxStepDelta:2, segments:[{ start:0, end:3, factors:[0.95,0.8] }] });
  assert.equal(r.feasible, true);
  assert.equal(precheckDelivery(r.codes).pass, true);
  // 段外帧保持原码
  assert.equal(r.codes[0][4], 0);
  assert.equal(r.codes[0][5], 0);
  // 至少一帧用了衰减档
  assert([...r.gearByFrame].slice(0,4).some(g=>g>0));
});

// 7. 最大档差约束：接回原电平也要守档差
check('最大档差约束生效', () => {
  const originals=[Int16Array.from([-28974,-30307,-30538,5679,0,0])];
  const r=planDelivery(originals, { maxStepDelta:1, segments:[{ start:0, end:3, factors:[0.95,0.5] }] });
  if (r.feasible) {
    // 若可行，逐帧档差必须 <=1（含与段外档0的边界）
    const gears=[0, ...r.gearByFrame, 0];
    for (let i=1;i<gears.length;i++) assert(Math.abs(gears[i]-gears[i-1])<=1);
  } else {
    // 档差限定本身导致无解也是合法结果
    assert(r.conflictSpans.length>0);
  }
});

// 8. 保护帧保持原 PCM16 码，按原电平(档0)计算相邻档差
check('保护帧原码保留并按档0参与档差', () => {
  const originals=[Int16Array.from([1000,2000,-3000,4000,5000,-6000,7000])];
  const r=planDelivery(originals, { maxStepDelta:1, segments:[{ start:1, end:5, factors:[0.9], protectedFrames:[3] }] });
  assert.equal(r.feasible, true);
  assert.equal(r.codes[0][3], 4000);
  assert.equal(r.gearByFrame[3], 0);
  // 保护帧两侧档与档0差不超过1
  assert(Math.abs(r.gearByFrame[2]-0)<=1);
  assert(Math.abs(r.gearByFrame[4]-0)<=1);
});

// 9. 立体声同帧同档，但各声道可独立选上/下整数
check('立体声同帧同档、码可独立选整', () => {
  const base=[-28974,-30307,-30538,5679];
  const originals=[
    Int16Array.from(base),
    Int16Array.from(base.map(v=>Math.round(v*0.75))),
  ];
  const r=planDelivery(originals, { maxStepDelta:2, segments:[{ start:0, end:3, factors:[0.95,0.8] }] });
  assert.equal(r.feasible, true);
  for (let f=0;f<4;f++) assert.equal(typeof r.gearByFrame[f], 'number');
  assert.equal(precheckDelivery(r.codes).pass, true);
  // 两声道都通过且长度一致
  assert.equal(r.codes.length, 2);
});

// 10. 平方误差最小化：小规模穷举比对（档序列 × 每帧 floor/ceil）
check('动态规划达到全局最小平方误差', () => {
  const originals=[Int16Array.from([1000,-2000,1500,500,-800])];
  const factorList=[1,0.9,0.8];
  const plan={ maxStepDelta:1, segments:[{ start:0, end:4, factors:[0.9,0.8] }] };
  const r=planDelivery(originals, plan);
  assert.equal(r.feasible, true);
  let best=Infinity;
  function enumerate(pos, combo){
    if (pos===5) {
      for (let i=1;i<combo.length;i++) if (Math.abs(combo[i]-combo[i-1])>1) return;
      if (Math.abs(combo[0]-0)>1 || Math.abs(combo.at(-1)-0)>1) return;
      // 对给定档序列，每帧独立选 SSE 最小的合法整数码
      const codes=new Int16Array(5);
      let s=0;
      combo.forEach((g,f)=>{
        const options=bracketingCodes(originals[0][f]*factorList[g]);
        let pick=options[0], local=(pick-originals[0][f])**2;
        for (const code of options.slice(1)) {
          const e=(code-originals[0][f])**2;
          if (e<local) { local=e; pick=code; }
        }
        codes[f]=pick; s+=local;
      });
      if (precheckDelivery([codes]).pass) best=Math.min(best, s);
      return;
    }
    for (let g=0;g<3;g++) enumerate(pos+1, [...combo,g]);
  }
  enumerate(0,[]);
  assert(Number.isFinite(best));
  assert.equal(r.totalCost, best);
});

// 11. 不可行时保留原成品并给冲突帧段
check('不可行时报告冲突帧段且不改原码', () => {
  // 段内全部保护（无法衰减），而该段中间峰本身超限
  const originals=[Int16Array.from([-28974,-30307,-30538,5679])];
  const r=planDelivery(originals, { maxStepDelta:0, segments:[{ start:0, end:3, factors:[0.5], protectedFrames:[0,1,2,3] }] });
  assert.equal(r.feasible, false);
  assert(r.conflictSpans.length>0);
});

// 12. 段长上限与档数校验
check('计划校验拒绝超长段与超量档', () => {
  assert.throws(()=>normalizePlan(100, { segments:[{ start:0, end:MAX_SEGMENT_FRAMES, factors:[] }] }));
  assert.throws(()=>normalizePlan(100, { segments:[{ start:0, end:1, factors:[0.9,0.8,0.7,0.6,0.5,0.4,0.3] }] }));
  assert.throws(()=>normalizePlan(100, { segments:[{ start:5, end:1, factors:[] }] }));
  assert.throws(()=>normalizePlan(100, { segments:[{ start:0, end:1, factors:[1.2] }] }));
});

// 13. WAV 写码-读回-预检一致（用将要试听写入的码验收）
check('交付 WAV 读回码与决策码逐码一致', () => {
  const rate=8000;
  const seq=[-28974,-30307,-30538,5679];
  const originals=[Int16Array.from({length:1200},(_,i)=>i<4?seq[i]:(i%7===0?1234:0))];
  const audio=codesToAudio(rate, originals);
  const out=deliverPeakSafe(audio, { maxStepDelta:2, segments:[{ start:0, end:3, factors:[0.95,0.8] }] });
  assert.equal(out.feasible, true);
  const back=readWaveCodes(out.wav);
  assert.equal(back.rate, rate);
  assert.equal(back.channels[0].length, originals[0].length);
  for (let f=0;f<originals[0].length;f++) assert.equal(back.channels[0][f], out.codes[0][f]);
  assert.equal(out.acceptance.pass, true);
});

// 14. 跨段边界中间峰计入
check('相邻段之间的区间同样受约束', () => {
  const originals=[Int16Array.from([-28974,-30307,-30538,5679,-30538,5679,0,0])];
  const r=planDelivery(originals, { maxStepDelta:3, segments:[
    { start:0, end:2, factors:[0.8] },
    { start:4, end:5, factors:[0.8] },
  ]});
  assert.equal(r.feasible, true);
  assert.equal(precheckDelivery(r.codes).pass, true);
});

// 15. 首尾重复端点的边界区间也被检查
check('首尾边界区间按重复端点检查', () => {
  // 首区间 (0,1) 外侧缺帧重复首端点，构造首区间中点过冲
  const codes=[Int16Array.from([-32011,-32465,4752,1000])];
  const report=precheckDelivery(codes);
  assert.equal(report.pass, false);
  const frames=new Set(report.violations[0].list.map(v=>v.frame));
  assert(frames.has(0));
  // 末区间外侧缺帧重复末端点：两点相同的尾部不会报错，确认末区间也被遍历
  const tail=[Int16Array.from([1000,4752,-32465,-32011])];
  const tailReport=precheckDelivery(tail);
  const tailFrames=new Set(tailReport.violations[0].list.map(v=>v.frame));
  assert(tailFrames.has(2));
});

// 16. 缓冲预检入口
check('precheckWavBuffer 与 precheckAudio 可用', () => {
  const rate=8000;
  const codes=[Int16Array.from({length:1200},(_,i)=>[100,-200,300][i%3])];
  const wav=writeWaveFromCodes(rate, codes);
  const r1=precheckWavBuffer(wav);
  assert.equal(r1.pass, true);
  const r2=precheckAudio(codesToAudio(rate, codes));
  assert.equal(r2.pass, true);
});

// 17. 非保护帧 floor/ceil 任选其一都合法且 DP 在需要衰减时取误差更小者
check('两个合法整数码任选，DP 取误差更小者', () => {
  // 单帧段且 maxStepDelta=0：边界两侧都是档0，段内只能停在档0，
  // 故用 maxStepDelta=1 并让原档无法消除过冲、档1 必须被采用。
  const originals=[Int16Array.from([-32011,-32465,4752])]; // 首区间过冲
  const factor=0.9;
  const target=originals[0][1]*factor; // -29218.5 -> -29219 或 -29218
  const r=planDelivery(originals, { maxStepDelta:1, segments:[{ start:0, end:2, factors:[factor] }] });
  assert.equal(r.feasible, true);
  const options=bracketingCodes(target);
  assert(options.includes(r.codes[0][1]));
  // DP 选的码在两个合法码中平方误差最小
  const expected=options.reduce((best,code)=>
    (code-originals[0][1])**2 < (best-originals[0][1])**2 ? code : best, options[0]);
  assert.equal(r.codes[0][1], expected);
});

// 18. 档差限定本身导致无解：需要深档但档差不允许到达
check('档差不可达时判定不可行并保留原码', () => {
  // 首区间过冲，只有深衰减能修复；maxStepDelta=0 锁死原电平
  const originals=[Int16Array.from([-32011,-32465,4752,1000])];
  const r=planDelivery(originals, { maxStepDelta:0, segments:[{ start:0, end:2, factors:[0.5] }] });
  assert.equal(r.feasible, false);
  assert(r.conflictSpans.length>0);
});

// 19. 64 帧上限段 + 多档多声道的性能与可行性
check('64 帧段在多档立体声下可解且保持同档', () => {
  const n=64;
  const ch0=new Int16Array(n), ch1=new Int16Array(n);
  for (let i=0;i<n;i++) {
    ch0[i]=Math.round(20000*Math.sin(i*0.9));
    ch1[i]=Math.round(-15000*Math.cos(i*0.7));
  }
  const t0=Date.now();
  const r=planDelivery([ch0,ch1], { maxStepDelta:2, segments:[{ start:0, end:n-1, factors:[0.95,0.9,0.8,0.7,0.6,0.5] }] });
  const elapsed=Date.now()-t0;
  assert.equal(r.feasible, true);
  assert(elapsed<5000, `DP 耗时 ${elapsed}ms 过长`);
  assert.equal(precheckDelivery(r.codes).pass, true);
  assert.equal(r.gearByFrame.length, n);
  assert.equal(r.codes.length, 2);
});

// 20. 不可行交付走 deliverPeakSafe 时保留原成品
check('deliverPeakSafe 不可行时不含 WAV 且声明保留原成品', () => {
  const originals=[Int16Array.from([-32011,-32465,4752,1000])];
  const audio=codesToAudio(16000, originals);
  const out=deliverPeakSafe(audio, { maxStepDelta:0, segments:[{ start:0, end:2, factors:[0.5] }] });
  assert.equal(out.feasible, false);
  assert.equal(out.keptOriginal, true);
  assert.equal(out.wav, undefined);
  assert(out.conflictSpans.length>0);
});

console.log(`\n全部 ${passed} 项通过`);
