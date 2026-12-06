import { encodeInterleaved } from './pcm.js';
export function writeWaveHeader(view, offset, rate, count, dataBytes) {
  for (const [at,text] of [[offset,'RIFF'],[offset+8,'WAVE'],[offset+12,'fmt '],[offset+36,'data']]) {
    for (let i=0;i<4;i++) view.setUint8(at+i,text.charCodeAt(i));
  }
  for (const [at,value] of [[offset+4,36+dataBytes],[offset+16,16],[offset+24,rate],[offset+28,rate*count*2],[offset+40,dataBytes]]) view.setUint32(at,value,true);
  for (const [at,value] of [[offset+20,1],[offset+22,count],[offset+32,count*2],[offset+34,16]]) view.setUint16(at,value,true);
}
export function writeWave(audio) {
  const {rate,channels}=audio;
  const count=channels.length;
  const bytes=count*channels[0].length*2;
  const buffer=new ArrayBuffer(44+bytes);
  writeWaveHeader(new DataView(buffer),0,rate,count,bytes);
  encodeInterleaved(new DataView(buffer),44,channels);
  return buffer;
}
