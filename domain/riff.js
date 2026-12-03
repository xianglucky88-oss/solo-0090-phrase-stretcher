export function fourCC(view,offset) {
  return String.fromCharCode(...[0,1,2,3].map(i => view.getUint8(offset+i)));
}
export function readChunks(view) {
  if (view.byteLength < 12 || fourCC(view,0) !== 'RIFF' || fourCC(view,8) !== 'WAVE') throw new Error('文件不是 RIFF/WAVE');
  const end = view.getUint32(4,true) + 8;
  if (end < 12 || end > view.byteLength) throw new Error('WAV 总长度不完整');
  const chunks = new Map();
  for (let offset=12; offset<end;) {
    if (offset+8>end) throw new Error('WAV 块头不完整');
    const id=fourCC(view,offset);
    const size=view.getUint32(offset+4,true);
    const start=offset+8;
    offset=start+size+(size%2);
    if (offset>end) throw new Error('WAV 块被截断');
    if (chunks.has(id) && ['fmt ','data'].includes(id)) throw new Error('WAV 包含重复格式块或采样块');
    chunks.set(id,{start,size});
  }
  return chunks;
}
