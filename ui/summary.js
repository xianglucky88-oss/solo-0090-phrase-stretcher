import { measure } from '../domain/metrics.js';
export function showMetrics(ui,session) {
  const info=measure(session.audio);
  ui.inputInfo.textContent=`${session.name} · ${info.seconds.toFixed(3)} 秒 · ${session.audio.rate} Hz · ${session.audio.channels.length} 轨`;
  if (!session.result) { ui.outputInfo.textContent='等待生成'; return; }
  const result=measure(session.result.audio);
  ui.outputInfo.textContent=`${result.seconds.toFixed(3)} 秒 · ${result.frames} 帧 · 峰值 ${result.peaks.map(n=>n.toFixed(3)).join(' / ')}`;
}
