import { writeWave } from '../domain/wav-write.js';
export function downloadAudio(audio,name) {
  if (!audio) return;
  const url=URL.createObjectURL(new Blob([writeWave(audio)],{type:'audio/wav'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function downloadResult(audio) {
  downloadAudio(audio,'phrase-stretched.wav');
}
