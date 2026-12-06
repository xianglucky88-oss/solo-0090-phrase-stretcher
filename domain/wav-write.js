import { encodeInterleaved, encodeInterleavedCodes } from './pcm.js';
export function writeWave(audio) {
  const {rate,channels}=audio;
  const count=channels.length;
  const bytes=count*channels[0].length*2;
  const buffer=new ArrayBuffer(44+bytes);
  const view=new DataView(buffer);
  for (const [offset,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']]) {
    for (let i=0;i<4;i++) view.setUint8(offset+i,text.charCodeAt(i));
  }
  for (const [offset,value] of [[4,36+bytes],[16,16],[24,rate],[28,rate*count*2],[40,bytes]]) view.setUint32(offset,value,true);
  for (const [offset,value] of [[20,1],[22,count],[32,count*2],[34,16]]) view.setUint16(offset,value,true);
  encodeInterleaved(view,44,channels);
  return buffer;
}
export function writeWaveCodes({rate,codes}) {
  const count=codes.length;
  const frames=codes[0].length;
  const bytes=count*frames*2;
  const buffer=new ArrayBuffer(44+bytes);
  const view=new DataView(buffer);
  for (const [offset,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']]) {
    for (let i=0;i<4;i++) view.setUint8(offset+i,text.charCodeAt(i));
  }
  for (const [offset,value] of [[4,36+bytes],[16,16],[24,rate],[28,rate*count*2],[40,bytes]]) view.setUint32(offset,value,true);
  for (const [offset,value] of [[20,1],[22,count],[32,count*2],[34,16]]) view.setUint16(offset,value,true);
  encodeInterleavedCodes(view,44,codes);
  return buffer;
}
