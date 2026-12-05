import { writeWave } from '../domain/wav-write.js';
export function downloadResult(audio, filename = 'phrase-stretched.wav') {
  const url=URL.createObjectURL(new Blob([writeWave(audio)],{type:'audio/wav'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
