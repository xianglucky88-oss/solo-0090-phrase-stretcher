import { ui } from './elements.js';
import { requestResonance } from './run-resonance.js';
import { drawWave } from './waveform.js';
import { updateTransport } from './transport.js';
import { writeWave } from '../domain/wav-write.js';

let audio=null, lastResult=null, job=null, token=0;

function setTailLimit(){
  if(!audio) return;
  const frames=audio.channels[0].length;
  ui.resTail.max=Math.max(0,frames-1);
  ui.resTail.placeholder=`0–${frames-1}`;
  if(ui.resTail.value==='' || Number(ui.resTail.value)>frames-1)
    ui.resTail.value=Math.max(0,frames-24);
}
export function setResonanceAudio(next){
  audio=next;
  lastResult=null; // 切换素材后旧成品不再属于当前素材
  token++;
  job?.cancel();
  job=null;
  ui.resStatus.textContent='';
  ui.resInfo.textContent='';
  ui.resLevels.replaceChildren();
  ui.resDownload.disabled=true;
  drawWave(ui.resWave,null,'#9cc8ff');
  updateTransport(ui.resAudio,null);
  setTailLimit();
}
function levelRows(levels,peaks,label){
  return levels.map((level,k)=>{
    const li=document.createElement('li');
    li.textContent=`${label}第 ${k+1} 圈 · 幅度档 ${level} · 峰值 ${peaks[k]}`;
    return li;
  });
}
function render(result){
  ui.resStatus.textContent=`已收声：周期 ${result.period} 帧 · 追加 ${result.appendFrames} 帧（${result.appendedLevels.length} 圈）· 收声圈峰值 ${result.finalPeak}`;
  ui.resInfo.textContent=`${result.totalFrames} 帧 · 尾段第 ${result.tailStart}–${result.tailStart+result.tailLen-1} 帧 · 衰减 ${result.lower}–${result.upper} · 拟合误差 ${result.fitError}`;
  drawWave(ui.resWave,result.audio,'#9cc8ff');
  updateTransport(ui.resAudio,result.audio);
  ui.resLevels.replaceChildren(
    ...levelRows(result.recordedLevels,result.recordedPeaks,'实录'),
    ...levelRows(result.appendedLevels,result.appendedPeaks,'续出'),
  );
  ui.resDownload.disabled=false;
}
function fail(message){
  ui.resStatus.textContent=message;
  if(lastResult) render(lastResult); // 失败时保留上一次成品
}
ui.resForm.onsubmit=async event=>{
  event.preventDefault();
  if(!audio){ ui.resStatus.textContent='请先导入或打开素材'; return; }
  const my=++token;
  job?.cancel();
  ui.resStatus.textContent='拟合余振…';
  const params={
    tailStart:ui.resTail.valueAsNumber,
    fitError:ui.resError.valueAsNumber,
    lowerFraction:ui.resLower.value,
    upperFraction:ui.resUpper.value,
    minAppend:ui.resMinAppend.valueAsNumber,
    maxAppend:ui.resMaxAppend.valueAsNumber,
    stopLimit:ui.resStop.valueAsNumber,
  };
  try {
    job=requestResonance(audio,params);
    const result=await job.result;
    if(my!==token) return;
    lastResult=result;
    render(result);
  } catch(error){ if(my===token && error.name!=='AbortError') fail(error.message); }
  finally { if(my===token) job=null; }
};
ui.resDownload.onclick=()=>{
  if(!lastResult) return;
  const url=URL.createObjectURL(new Blob([writeWave(lastResult.audio)],{type:'audio/wav'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='plucked-resonance.wav';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
