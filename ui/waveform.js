import { envelope } from '../domain/envelope.js';
export function drawWave(canvas,audio,color) {
  const ctx=canvas.getContext('2d'), {width,height}=canvas;
  ctx.fillStyle='#122326';
  ctx.fillRect(0,0,width,height);
  if (!audio) return;
  ctx.strokeStyle=color;
  ctx.beginPath();
  const band=height/audio.channels.length;
  audio.channels.forEach((channel,c)=>{
    envelope(channel,width).forEach(([low,high],x)=>{
      const middle=(c+.5)*band;
      ctx.moveTo(x+.5,middle-high*band*.46);
      ctx.lineTo(x+.5,middle-low*band*.46);
    });
  });
  ctx.stroke();
}
