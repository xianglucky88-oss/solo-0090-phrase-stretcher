import { extendResonance } from '../domain/resonance.js';
import { integerCodes } from '../domain/pcm.js';
self.onmessage=({data})=>{
  try {
    const {audio,params}=data;
    const input={rate:audio.rate,channels:integerCodes(audio.channels)};
    const result=extendResonance(input,params);
    self.postMessage({result},result.audio.channels.map(channel=>channel.buffer));
  } catch (error) {
    self.postMessage({error:{message:error.message,code:error.code||'failed'}});
  }
};
