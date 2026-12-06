import { grainsAt } from '../domain/mapping.js';
import { frameLevels } from '../domain/frame-level.js';
const CATEGORY_LABEL = ['原样保留（正常成品码值）', '按剩余源声重合成', '环境底音替换'];
export function updateTimeline(ui,result) {
  ui.frame.disabled=!result;
  ui.frame.max=result ? result.audio.channels[0].length-1 : 0;
  ui.frame.value=0;
  showFrame(ui,result);
}
export function showFrame(ui,result) {
  if (!result) { ui.position.textContent=''; ui.grains.replaceChildren(); return; }
  const frame=Number(ui.frame.value);
  const levels = frameLevels(result.audio, frame).map((value, index) => `声道 ${index+1} ${value.toFixed(1)}%`);
  ui.position.textContent=`交付第 ${frame} 帧 · ${(frame/result.audio.rate).toFixed(3)} 秒 · ${levels.join(' / ')}`;
  const items=grainsAt(result.grains,frame).map(grain=>{
    const li=document.createElement('li');
    li.textContent=`源第 ${frame-grain.output+grain.start} 帧 · 窗从 ${grain.start} 起（计划 ${grain.nominal}） · ${grain.score===null ? '端点或原样窗' : `相似度 ${grain.score.toFixed(3)}`}`;
    return li;
  });
  if (result.redaction?.categories) {
    const li=document.createElement('li');
    li.className=`category-line category-${result.redaction.categories[frame]}`;
    li.textContent=`消名处置：${CATEGORY_LABEL[result.redaction.categories[frame]] ?? '未知'}`;
    items.unshift(li);
  }
  ui.grains.replaceChildren(...items);
}
