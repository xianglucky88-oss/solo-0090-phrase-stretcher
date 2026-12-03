export function measure(audio) {
  const frames=audio.channels[0].length;
  const peaks=audio.channels.map(channel=>channel.reduce((max,sample)=>Math.max(max,Math.abs(sample)),0));
  return {frames,seconds:frames/audio.rate,peaks};
}
