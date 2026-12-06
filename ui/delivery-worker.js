import { precheckAudio, deliverPeakSafe } from '../domain/delivery.js';
self.onmessage=({data:{audio, plan, action}})=>{
  try {
    if (action==='precheck') {
      self.postMessage({ precheck:precheckAudio(audio) });
      return;
    }
    const outcome=deliverPeakSafe(audio, plan);
    if (outcome.feasible) {
      // 试听音频与 WAV 字节来自同一份整数码；转移音频缓冲，WAV 副本随消息结构化克隆。
      const buffers=outcome.audio.channels.map(channel=>channel.buffer);
      self.postMessage({ outcome:{
        feasible:true,
        keptOriginal:false,
        frames:outcome.frames,
        totalCost:outcome.totalCost,
        gearByFrame:[...outcome.gearByFrame],
        audio:outcome.audio,
        wav:outcome.wav,
        acceptance:outcome.acceptance,
      }}, buffers);
    } else {
      self.postMessage({ outcome:{
        feasible:false,
        keptOriginal:true,
        frames:outcome.frames,
        conflictSpans:outcome.conflictSpans,
        precheck:outcome.precheck,
      }});
    }
  } catch (error) { self.postMessage({ error:error.message }); }
};
