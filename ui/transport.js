import { writeWave } from '../domain/wav-write.js';
export function updateTransport(element,audio) {
  const previous=element.dataset.objectUrl;
  element.pause();
  if (previous) URL.revokeObjectURL(previous);
  if (!audio) { element.removeAttribute('src'); delete element.dataset.objectUrl; element.load(); return; }
  const url=URL.createObjectURL(new Blob([writeWave(audio)],{type:'audio/wav'}));
  element.dataset.objectUrl=url;
  element.src=url;
}
