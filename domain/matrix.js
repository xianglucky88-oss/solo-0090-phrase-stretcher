export function makeMatrix(count, frames) {
  return Array.from({length:count},()=>new Float32Array(frames));
}
export function cloneAudio(audio) {
  return { rate:audio.rate, channels:audio.channels.map(channel=>channel.slice()) };
}
