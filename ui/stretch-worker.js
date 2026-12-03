import { stretch } from '../domain/stretch.js';
self.onmessage=({data:{audio,ratio}})=>{
  try {
    const result=stretch(audio,ratio);
    self.postMessage({result},result.audio.channels.map(channel=>channel.buffer));
  } catch (error) { self.postMessage({error:error.message}); }
};
