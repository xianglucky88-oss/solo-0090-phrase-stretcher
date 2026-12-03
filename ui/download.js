import { writeWave } from '../domain/wav-write.js';
export function downloadResult(audio) {
  const url=URL.createObjectURL(new Blob([writeWave(audio)],{type:'audio/wav'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='phrase-stretched.wav';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
