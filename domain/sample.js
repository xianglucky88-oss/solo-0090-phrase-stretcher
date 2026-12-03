import { makeMatrix } from './matrix.js';
export function sampleAudio(rate=16000) {
  const channels=makeMatrix(2,Math.round(rate*2.4));
  for (let i=0;i<channels[0].length;i++) {
    const time=i/rate;
    const part=Math.floor(time/.4);
    const phrase=(time-part*.4)/.4;
    const envelope=phrase>.8 ? 0 : Math.sin(Math.PI*phrase/.8)**.65;
    const freq=[220,277,330,247,294,220][Math.min(5,part)];
    const v=envelope*(.58*Math.sin(time*freq*Math.PI*2)+.15*Math.sin(time*freq*Math.PI*4));
    channels[0][i]=v;
    channels[1][i]=-.7*v;
  }
  return {rate,channels};
}
