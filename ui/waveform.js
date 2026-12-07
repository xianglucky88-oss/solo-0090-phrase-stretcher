import { envelope } from '../domain/envelope.js';
export function drawWave(canvas,audio,color,overlays=[]) {
  const ctx=canvas.getContext('2d'), {width,height}=canvas;
  ctx.fillStyle='#122326';
  ctx.fillRect(0,0,width,height);
  if (!audio) return;
  const frames=audio.channels[0].length;
  const bands=audio.channels.length;
  const band=height/bands;
  for (const {start,end,color:tint,channel,cursor} of overlays) {
    if (!Number.isFinite(start)||frames<=0) continue;
    if (!Number.isFinite(end)) continue;
    const x0=Math.max(0,Math.min(width,Math.floor(start/frames*width)));
    const x1=Math.max(0,Math.min(width,Math.ceil((end+1)/frames*width)));
    ctx.fillStyle=tint;
    if (cursor) { ctx.fillRect(Math.min(width-1,x0),0,Math.max(1,x1-x0),height); continue; }
    if (Number.isInteger(channel)&&channel>=0&&channel<bands) {
      ctx.fillRect(x0,channel*band,Math.max(1,x1-x0),band);
    } else {
      ctx.fillRect(x0,0,Math.max(1,x1-x0),height);
    }
  }
  ctx.strokeStyle=color;
  ctx.beginPath();
  audio.channels.forEach((channel,c)=>{
    envelope(channel,width).forEach(([low,high],x)=>{
      const middle=(c+.5)*band;
      ctx.moveTo(x+.5,middle-high*band*.46);
      ctx.lineTo(x+.5,middle-low*band*.46);
    });
  });
  ctx.stroke();
}
