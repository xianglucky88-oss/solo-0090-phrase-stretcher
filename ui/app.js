import { ui } from './elements.js';
import { sampleAudio } from '../domain/sample.js';
import { createSession,withResult } from './session.js';
import { showMetrics } from './summary.js';
import { updateTimeline,showFrame } from './timeline.js';
import { drawWave } from './waveform.js';
import { updateTransport } from './transport.js';
import { loadAudio } from './file-input.js';
import { downloadResult } from './download.js';
import { requestStretch } from './run-stretch.js';
import { initRedaction } from './redact-panel.js';
let session, job=null, revision=0;
function stop() { job?.cancel(); job=null; }
function paintOutput() {
  showMetrics(ui,session);
  drawWave(ui.outputWave,session.result?.audio,'#ffc280');
  updateTransport(ui.outputAudio,session.result?.audio);
  updateTimeline(ui,session.result);
  ui.download.disabled=!session.result;
}
function load(name,audio) {
  session=createSession(name,audio);
  ui.status.textContent='';
  drawWave(ui.sourceWave,audio,'#a5efdb');
  updateTransport(ui.sourceAudio,audio);
  paintOutput();
}
ui.sample.onclick=()=>{ revision++; stop(); load('内置分句',sampleAudio()); };
ui.file.onchange=async()=>{
  const file=ui.file.files[0];
  if (!file) return;
  ui.file.value='';
  const token=++revision;
  stop();
  ui.status.textContent='读取素材…';
  try { const audio=await loadAudio(file); if(token===revision) load(file.name,audio); }
  catch(error) { if(token===revision) ui.status.textContent=error.message; }
};
ui.settings.onsubmit=async event=>{
  event.preventDefault();
  const token=++revision;
  stop();
  ui.status.textContent='计算接缝…';
  try {
    job=requestStretch(session.audio,ui.ratio.valueAsNumber);
    const result=await job.result;
    if(token!==revision) return;
    session=withResult(session,result);
    paintOutput();
    ui.status.textContent=`已生成，${result.grains.length} 个合成窗`;
  } catch(error) { if(token===revision) ui.status.textContent=error.message; }
  finally { if(token===revision) job=null; }
};
ui.frame.oninput=()=>showFrame(ui,session.result);
ui.download.onclick=()=>downloadResult(session.result.audio);
ui.sourceAudio.onplay=()=>ui.outputAudio.pause();
ui.outputAudio.onplay=()=>ui.sourceAudio.pause();
initRedaction(ui, {
  getSource: () => session.audio,
  getRatio: () => ui.ratio.valueAsNumber,
  onProduct: product => {
    session = withResult(session, product);
    paintOutput();
    ui.status.textContent = '消名成品已替换交付预听与下载（同长 PCM16）';
  },
});
load('内置分句',sampleAudio());
