// 整数 PCM16 码层面的编解码：接收预检与保峰交付都直接使用将要写入 WAV 的码。
import { readChunks } from './riff.js';
import { readFormat } from './wav-format.js';
import { limits } from './limits.js';

export const PCM_MIN=-32768;
export const PCM_MAX=32767;

export function clampCode(code) {
  return Math.max(PCM_MIN, Math.min(PCM_MAX, code));
}

// 把浮点（相对满幅，-1..1）音频解码为每声道 Int16 整数码数组。
export function audioToCodes(audio) {
  return audio.channels.map(channel => {
    const codes=new Int16Array(channel.length);
    for (let i=0;i<channel.length;i++) codes[i]=clampCode(Math.round(channel[i]*32768));
    return codes;
  });
}

// 把整数码还原为与既有读入流程一致的浮点表示，保证试听的正是这些码。
export function codesToAudio(rate, codes) {
  return { rate, channels: codes.map(channel => Float32Array.from(channel, code => code/32768)) };
}

// 直接从 WAV 字节读取整数码（接收端拿到文件后的视角）。
export function readWaveCodes(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength>limits.maxBytes) throw new Error('WAV 文件超过 3 MB 或格式无效');
  const view=new DataView(buffer);
  const chunks=readChunks(view);
  const format=readFormat(view, chunks.get('fmt '));
  const data=chunks.get('data');
  if (!data || data.size%format.frameBytes) throw new Error('PCM 区域缺少完整采样帧');
  const frames=data.size/format.frameBytes;
  if (frames<Math.ceil(format.rate*limits.minSeconds) || frames>format.rate*limits.maxSeconds) throw new Error('输入须为 0.12–12 秒');
  const channels=Array.from({length:format.channels},()=>new Int16Array(frames));
  for (let frame=0;frame<frames;frame++) {
    for (let channel=0;channel<format.channels;channel++) {
      channels[channel][frame]=view.getInt16(data.start+2*(frame*format.channels+channel), true);
    }
  }
  return { rate:format.rate, channels };
}

// 用整数码写出 PCM16 WAV，保留声道、采样率与帧数。
export function writeWaveFromCodes(rate, codes) {
  const count=codes.length;
  const frames=codes[0].length;
  const bytes=count*frames*2;
  const buffer=new ArrayBuffer(44+bytes);
  const view=new DataView(buffer);
  for (const [offset,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']]) {
    for (let i=0;i<4;i++) view.setUint8(offset+i, text.charCodeAt(i));
  }
  for (const [offset,value] of [[4,36+bytes],[16,16],[24,rate],[28,rate*count*2],[40,bytes]]) view.setUint32(offset,value,true);
  for (const [offset,value] of [[20,1],[22,count],[32,count*2],[34,16]]) view.setUint16(offset,value,true);
  let offset=44;
  for (let frame=0;frame<frames;frame++) {
    for (let channel=0;channel<count;channel++) {
      view.setInt16(offset, codes[channel][frame], true);
      offset+=2;
    }
  }
  return buffer;
}
