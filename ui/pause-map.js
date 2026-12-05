// 停顿复查时间轴小图：成品安静段、最长见证、超线混入帧、校听选区与已分配见证、点查游标。
export function drawPauseMap(canvas, { review, plan = null, probeFrame = 0 }) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#122326';
  ctx.fillRect(0, 0, W, H);

  const frames = review.outputFrames;
  const pad = 6;
  const xOf = (frame) => pad + (frames <= 1 ? 0 : (frame / (frames - 1)) * (W - pad * 2));
  const spanX = (start, endExclusive) => [xOf(start), xOf(Math.max(start, endExclusive - 1))];

  // 刻度
  ctx.strokeStyle = '#33504f';
  ctx.fillStyle = '#7fa39c';
  ctx.font = '10px system-ui, sans-serif';
  ctx.lineWidth = 1;
  const ticks = 8;
  for (let i = 0; i <= ticks; i++) {
    const frame = Math.round((frames - 1) * (i / ticks));
    const x = xOf(frame);
    ctx.beginPath(); ctx.moveTo(x, H - 18); ctx.lineTo(x, H - 12); ctx.stroke();
    if (i % 2 === 0) ctx.fillText(String(frame), Math.min(W - 26, Math.max(2, x - 12)), H - 4);
  }

  // 第一泳道：成品安静段 + 最长见证 + 超线帧
  const laneTop = 10;
  const laneH = 46;
  ctx.fillStyle = '#1b3330';
  ctx.fillRect(pad, laneTop, W - pad * 2, laneH);
  for (const pause of review.pauses) {
    const [x0, x1] = spanX(pause.start, pause.end);
    ctx.fillStyle = '#2f6b57';
    ctx.fillRect(x0, laneTop + 4, Math.max(2, x1 - x0), laneH - 8);
    if (pause.witness) {
      const w = pause.witness;
      const [wx0, wx1] = spanX(w.productStart, w.productEnd);
      ctx.fillStyle = '#e0a458';
      ctx.fillRect(wx0, laneTop + laneH - 14, Math.max(2, wx1 - wx0), 8);
    }
    for (const frame of pause.contaminatedFrames) {
      const x = xOf(frame);
      ctx.strokeStyle = '#ff6b6b';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, laneTop + 2); ctx.lineTo(x, laneTop + laneH - 2); ctx.stroke();
    }
  }
  ctx.fillStyle = '#9fc4bb';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText('成品停顿（绿）/ 最长见证（橙）/ 超线混入帧（红）', pad + 4, laneTop + 12);

  // 第二泳道：校听选区与实际分配的见证
  const lane2Top = 66;
  const lane2H = 40;
  ctx.fillStyle = '#1b2a38';
  ctx.fillRect(pad, lane2Top, W - pad * 2, lane2H);
  if (plan) {
    for (const item of plan.regions) {
      const [x0, x1] = spanX(item.start, item.end);
      const color = item.status === 'assigned' ? '#4d7fa8' : item.status === 'partial' ? '#8a7a3f' : '#7a4a4a';
      ctx.fillStyle = color;
      ctx.fillRect(x0, lane2Top + 8, Math.max(3, x1 - x0), lane2H - 16);
      if (item.witness) {
        const w = item.witness;
        const [wx0, wx1] = spanX(w.productStart, w.productEnd);
        ctx.fillStyle = '#a5efdb';
        ctx.fillRect(wx0, lane2Top + lane2H / 2 - 4, Math.max(2, wx1 - wx0), 8);
      }
    }
  }
  ctx.fillStyle = '#9fb8c9';
  ctx.fillText('校听选区（蓝/黄/红）与已分配见证（薄荷绿）', pad + 4, lane2Top + 12);

  // 点查游标
  const px = xOf(probeFrame);
  ctx.strokeStyle = '#f7f7ea';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(px, 2); ctx.lineTo(px, H - 20); ctx.stroke();
  ctx.fillStyle = '#f7f7ea';
  ctx.beginPath(); ctx.arc(px, 4, 3, 0, Math.PI * 2); ctx.fill();
}
