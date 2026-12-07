import { ui } from './elements.js';
import { sampleAudio } from '../domain/sample.js';
import { createSession,withResult,withBackup } from './session.js';
import { showMetrics } from './summary.js';
import { updateTimeline,showFrame } from './timeline.js';
import { drawWave } from './waveform.js';
import { updateTransport } from './transport.js';
import { loadAudio } from './file-input.js';
import { downloadResult,downloadAudio } from './download.js';
import { requestStretch } from './run-stretch.js';
import { createCorrector,createBackupDemo,overlaysFor,backupWindowText } from './correction-panel.js';

let session, job=null, revision=0;
const repairState={
  get audio(){ return session.audio; },
  get backup(){ return session.backup; },
  frame: null,
};
const corrector=createCorrector(ui,repairState);

function stop() { job?.cancel(); job=null; }

function paintOutput() {
  showMetrics(ui,session);
  drawWave(ui.outputWave,session.result?.audio,'#ffc280');
  updateTransport(ui.outputAudio,session.result?.audio);
  updateTimeline(ui,session.result);
  ui.download.disabled=!session.result;
  const repaired=session.repair?.audio ?? null;
  drawWave(ui.repairWave,repaired,'#ffc280',session.repair ? overlaysFor(session.repair,repairState.frame) : []);
  updateTransport(ui.repairAudio,repaired);
  ui.repairAudio.disabled=!repaired;
  ui.repairDownload.disabled=!repaired;
  ui.backupRange.textContent=session.repair ? backupWindowText(session.repair) : '';
  if (session.repair) corrector.render(session.repair);
}

function load(name,audio,backup=null) {
  session=createSession(name,audio,backup);
  repairState.frame=null;
  ui.status.textContent='';
  drawWave(ui.sourceWave,audio,'#a5efdb');
  updateTransport(ui.sourceAudio,audio);
  corrector.clear();
  paintOutput();
}

function runRepair() {
  const result=corrector.apply();
  if (!result) { session={...session,repair:null}; paintOutput(); return; }
  session={...session,repair:result};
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
ui.backupFile.onchange=async()=>{
  const file=ui.backupFile.files[0];
  if (!file) return;
  ui.backupFile.value='';
  ui.status.textContent='读取备份…';
  try {
    const backup=await loadAudio(file);
    session=withBackup(session,backup,file.name);
    session={...session,repair:null};
    paintOutput();
    ui.status.textContent=`备份已载入：${file.name} · ${backup.rate} Hz · ${backup.channels.length} 轨`;
  } catch(error) { ui.status.textContent=error.message; }
};
ui.repairSample.onclick=()=>{
  revision++; stop();
  const demo=createBackupDemo();
  ui.markList.value=demo.markerText;
  ui.gapList.value=demo.gapText;
  load('含缺口示例',demo.original,demo.backup);
  ui.status.textContent='已载入含缺口示例：声道 1、2 第 8000–8599 帧有缺口，备份为双路。';
};
ui.repairForm.onsubmit=event=>{ event.preventDefault(); runRepair(); };
ui.repairDownload.onclick=()=>downloadAudio(session.repair?.audio,'phrase-repaired.wav');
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
ui.frame.oninput=()=>{
  showFrame(ui,session.result);
  repairState.frame=Number(ui.frame.value);
  if (session.repair) corrector.render(session.repair);
};
ui.download.onclick=()=>downloadResult(session.result?.audio);
ui.sourceAudio.onplay=()=>{ ui.outputAudio.pause(); ui.repairAudio.pause(); };
ui.outputAudio.onplay=()=>{ ui.sourceAudio.pause(); ui.repairAudio.pause(); };
ui.repairAudio.onplay=()=>{ ui.sourceAudio.pause(); ui.outputAudio.pause(); };
load('内置分句',sampleAudio());
