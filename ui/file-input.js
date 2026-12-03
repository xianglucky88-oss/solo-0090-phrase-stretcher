import { readWave } from '../domain/wav-read.js';
import { limits } from '../domain/limits.js';
export async function loadAudio(file) {
  if (!file || file.size>limits.maxBytes) throw new Error('请选择 3 MB 内的 PCM16 WAV');
  return readWave(await file.arrayBuffer());
}
