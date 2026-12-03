import { settings } from './settings.js';
import { makeSchedule } from './schedule.js';
import { windowWeights, overlapSize } from './windows.js';
import { selectStart } from './search.js';
import { accumulator,addGrain,normalizeBlend } from './blend.js';
import { cloneAudio } from './matrix.js';
import { mapping } from './mapping.js';
export function stretch(audio,ratio) {
  const options=settings(audio,ratio);
  if (options.target===options.length) return {audio:cloneAudio(audio),grains:[mapping(0,0,0,null,options.length)]};
  const {channels}=audio;
  const {target,length,window,radius}=options;
  if (target<window || length<window) throw new Error('素材太短，无法建立完整接缝');
  const buffer=accumulator(channels.length,target);
  const weights=windowWeights(window);
  const grains=[];
  for (const {output,nominal,fixed} of makeSchedule(options)) {
    const previous=grains.at(-1);
    const match=fixed ? {start:nominal,score:null} : selectStart(channels,nominal,previous.start+output-previous.output,
      overlapSize(previous.output,output,window),radius,length-window,previous.start);
    addGrain(buffer,channels,weights,match.start,output);
    grains.push(mapping(output,nominal,match.start,match.score,window));
  }
  return { audio:{rate:audio.rate,channels:normalizeBlend(buffer)},grains };
}
