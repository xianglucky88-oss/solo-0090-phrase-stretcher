import { writeWaveHeader } from './wav-write.js';
export function createWavAssembler({rate, channels}) {
  if (![1,2].includes(channels)) throw new Error('仅支持单声道或立体声');
  const count=channels;
  const chunks=[];
  let frames=0;
  return {
    get frames(){return frames;},
    get dataBytes(){return frames*count*2;},
    append(pcm) {
      if (!(pcm instanceof Int16Array) || pcm.length%count) throw new Error('PCM 区域缺少完整采样帧');
      const bytes=new Uint8Array(pcm.length*2);
      const view=new DataView(bytes.buffer);
      for (let i=0;i<pcm.length;i++) view.setInt16(i*2,pcm[i],true);
      chunks.push(bytes);
      frames+=pcm.length/count;
    },
    snapshot() {
      const dataBytes=frames*count*2;
      const header=new ArrayBuffer(44);
      writeWaveHeader(new DataView(header),0,rate,count,dataBytes);
      const out=new Uint8Array(44+dataBytes);
      out.set(new Uint8Array(header),0);
      let offset=44;
      for (const chunk of chunks) { out.set(chunk,offset); offset+=chunk.length; }
      return out.buffer;
    },
    finish(){return this.snapshot();},
  };
}
