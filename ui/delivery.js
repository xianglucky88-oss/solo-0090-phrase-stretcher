import { requestDelivery } from './run-delivery.js';

export function defaultPlan(frames) {
  const end=Math.min(frames-1, 7);
  return JSON.stringify({
    maxStepDelta:1,
    segments:[{ start:0, end, factors:[0.95,0.85,0.7], protectedFrames:[] }],
  }, null, 2);
}

function readPlan(ui) {
  try { return JSON.parse(ui.planText.value); }
  catch { throw new Error('交付计划不是合法 JSON'); }
}

function spanText(spans) {
  return spans.map(span => span.start===span.end ? `第 ${span.start} 帧区间` : `第 ${span.start}–${span.end} 帧区间`).join('；');
}

export function wireDelivery(ui, session) {
  ui.planText.value=defaultPlan(session.audio.channels[0].length);
  let safeWav=null;
  let deliveryJob=null;

  ui.precheck.onclick=async()=>{
    ui.deliveryStatus.textContent='接收预检中…';
    ui.conflictList.replaceChildren();
    try {
      const job=requestDelivery(session.audio, { action:'precheck' });
      const { precheck }=await job.result;
      if (precheck.pass) {
        ui.deliveryStatus.textContent=`预检通过：${precheck.frames} 帧，各声道主帧与三次中间峰均在 ±${precheck.limit} 内`;
      } else {
        ui.deliveryStatus.textContent=`预检退回：${precheck.violationCount} 处中间峰或主帧超限`;
        for (const entry of precheck.violations) {
          for (const v of entry.list.slice(0,20)) {
            const li=document.createElement('li');
            li.textContent=`声道 ${entry.channel+1} · 第 ${v.frame} 帧${v.fraction?` 的 ${v.fraction} 处`:''}：码值 ${v.value}，超出 ±${v.limit}`;
            ui.conflictList.append(li);
          }
        }
      }
    } catch(error) { ui.deliveryStatus.textContent=error.message; }
  };

  ui.peakDeliver.onclick=async()=>{
    let plan;
    try { plan=readPlan(ui); } catch(error) { ui.deliveryStatus.textContent=error.message; return; }
    ui.deliveryStatus.textContent='保峰交付求解中…';
    ui.conflictList.replaceChildren();
    ui.downloadSafe.disabled=true;
    safeWav=null;
    try {
      deliveryJob?.cancel();
      const job=requestDelivery(session.audio, { action:'deliver', plan });
      deliveryJob=job;
      const { outcome }=await job.result;
      if (!outcome.feasible) {
        ui.deliveryStatus.textContent='现有限定下无法通过，已保留原成品';
        for (const span of outcome.conflictSpans) {
          const li=document.createElement('li');
          li.textContent=`冲突帧段：${spanText([span])}`;
          ui.conflictList.append(li);
        }
        return;
      }
      safeWav=outcome.wav;
      ui.downloadSafe.disabled=false;
      const used=new Set(outcome.gearByFrame);
      ui.deliveryStatus.textContent=`保峰交付通过：平方误差和 ${outcome.totalCost}，使用档位 ${[...used].sort((a,b)=>a-b).join('、')}，验收峰值 ${outcome.acceptance.peakByChannel.map(n=>`±${n}`).join(' / ')}`;
    } catch(error) { ui.deliveryStatus.textContent=error.message; }
  };

  ui.downloadSafe.onclick=()=>{
    if (!safeWav) return;
    const url=URL.createObjectURL(new Blob([safeWav], { type:'audio/wav' }));
    const link=document.createElement('a');
    link.href=url;
    link.download='phrase-peak-safe.wav';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url), 1000);
  };
}
