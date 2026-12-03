export function frameLevels(audio, frame) {
  return audio.channels.map(channel => 100 * channel[frame]);
}
